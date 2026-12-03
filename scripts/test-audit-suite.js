'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const ExcelJS = require('exceljs');

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veyonix-audit-test-'));
process.env.DATA_DIR = tempDataDir;
process.env.NODE_ENV = 'test';
process.env.ADMIN_USERNAME = 'admin_test';
process.env.ADMIN_PASSWORD = 'TestPassword123!';
process.env.TELEGRAM_BOT_TOKEN = '987654:TEST_BOT_TOKEN_AUDIT';
process.env.TELEGRAM_GROUP_ID = '-100999888777';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';

const sheets = require('../server/sheets');
const store = require('../server/store');
const { app, ready, runDailyReport } = require('../server/server');

let server;
let baseUrl;
let adminCookie = '';
let telegramCalls = [];
let sheetsState = {
  spreadsheetId: 'sheet-test-123',
  tabs: {
    'Internship Applications': [],
    'Service Requests': [],
  },
  failNextAppend: false,
  tokenRefreshCount: 0,
};

const originalFetch = global.fetch;

global.fetch = async (url, options = {}) => {
  const urlStr = String(url);

  // Mock Telegram Bot API
  if (urlStr.startsWith('https://api.telegram.org/')) {
    const method = urlStr.split('/').pop();
    const isFormData = options.body && typeof options.body.get === 'function';
    telegramCalls.push({
      method,
      isFormData,
      body: isFormData ? { chat_id: options.body.get('chat_id'), caption: options.body.get('caption') } : (options.body ? JSON.parse(options.body) : null),
    });
    return new Response(JSON.stringify({ ok: true, result: { message_id: telegramCalls.length } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Mock Google OAuth Token endpoint
  if (urlStr.startsWith('https://oauth2.googleapis.com/token')) {
    const params = new URLSearchParams(String(options.body || ''));
    if (params.get('grant_type') === 'refresh_token') {
      sheetsState.tokenRefreshCount += 1;
      return new Response(JSON.stringify({ access_token: 'refreshed-access-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({
      access_token: 'initial-access-token',
      refresh_token: 'test-refresh-token-123',
      expires_in: 3600,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  // Mock Google UserInfo endpoint
  if (urlStr.startsWith('https://www.googleapis.com/oauth2/v2/userinfo')) {
    return new Response(JSON.stringify({ email: 'admin@veyonixtechnologies.in' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Mock Google Sheets API v4
  if (urlStr.startsWith('https://sheets.googleapis.com/v4/spreadsheets')) {
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : null;

    // Create spreadsheet
    if (method === 'POST' && urlStr.endsWith('/spreadsheets')) {
      return new Response(JSON.stringify({
        spreadsheetId: sheetsState.spreadsheetId,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetsState.spreadsheetId}`,
        sheets: [
          { properties: { sheetId: 1, title: 'Internship Applications' } },
          { properties: { sheetId: 2, title: 'Service Requests' } },
        ],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    // Get spreadsheet metadata
    if (method === 'GET' && urlStr.includes('fields=spreadsheetId')) {
      return new Response(JSON.stringify({
        spreadsheetId: sheetsState.spreadsheetId,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetsState.spreadsheetId}`,
        sheets: Object.keys(sheetsState.tabs).map((title, i) => ({ properties: { sheetId: i + 1, title } })),
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    // Read column A for duplicate check
    if (method === 'GET' && urlStr.includes('/values/')) {
      const tab = decodeURIComponent(urlStr.split('/values/')[1].split('!')[0]).replace(/^'|'$/g, '');
      const rows = sheetsState.tabs[tab] || [];
      return new Response(JSON.stringify({ values: rows.map((r) => [r[0]]) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Append row
    if (method === 'POST' && urlStr.includes(':append')) {
      if (sheetsState.failNextAppend) {
        return new Response(JSON.stringify({ error: { message: 'Temporary Sheets outage' } }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const tab = decodeURIComponent(urlStr.split('/values/')[1].split('!')[0]).replace(/^'|'$/g, '');
      const rows = sheetsState.tabs[tab] || (sheetsState.tabs[tab] = []);
      (body.values || []).forEach((r) => rows.push(r));
      return new Response(JSON.stringify({ updates: { updatedRows: (body.values || []).length } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // batchUpdate / values:batchUpdate
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  return originalFetch(url, options);
};

test.before(async () => {
  await ready;
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });

  // Sign in as admin
  const loginRes = await originalFetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'veyonix-admin' },
    body: JSON.stringify({ username: 'admin_test', password: 'TestPassword123!' }),
  });
  assert.equal(loginRes.status, 200);
  const setCookie = loginRes.headers.get('set-cookie') || '';
  adminCookie = setCookie.split(';')[0];
  assert.ok(adminCookie.startsWith('vx_session='));
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  global.fetch = originalFetch;
  fs.rmSync(tempDataDir, { recursive: true, force: true });
});

test.beforeEach(() => {
  telegramCalls = [];
});

test('1. Internship page has no manual resume URL input and keeps dropzone', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'internship.html'), 'utf8');
  assert.equal(html.includes('id="i-resume"'), false, 'Manual resume link input must be removed');
  assert.equal(html.includes('data-dropzone'), true, 'Dropzone must be present');
});

test('2. Admin Google OAuth connection creates spreadsheet & handles token refresh', async () => {
  // Simulate full /api/admin/google/start -> /api/admin/google/callback flow without vx_session on callback (SameSite=Strict)
  const startRes = await originalFetch(`${baseUrl}/api/admin/google/start`, {
    headers: { Cookie: adminCookie },
    redirect: 'manual',
  });
  assert.equal(startRes.status, 302);
  const authLoc = new URL(startRes.headers.get('location'));
  const stateParam = authLoc.searchParams.get('state');
  const gstateCookie = (startRes.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(gstateCookie.startsWith('vx_admin_gstate='));

  const cbRes = await originalFetch(`${baseUrl}/api/admin/google/callback?code=mock-auth-code&state=${encodeURIComponent(stateParam)}`, {
    headers: { Cookie: gstateCookie },
    redirect: 'manual',
  });
  assert.equal(cbRes.status, 302);
  assert.equal(cbRes.headers.get('location'), '/admin/#exports?google=connected');

  // Force expired token and verify refresh works
  const sec = store.read('secret');
  sec.googleSheets.expiresAt = Date.now() - 10000;
  store.write('secret', sec);

  const statusRes = await originalFetch(`${baseUrl}/api/admin/google/status`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json();
  assert.equal(statusJson.connected, true);
});

test('3. Internship application with PDF upload -> DB, Google Sheets, Admin Documents, Telegram', async () => {
  // Upload PDF resume
  const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
  const upRes = await originalFetch(`${baseUrl}/api/attachments`, {
    method: 'POST',
    headers: {
      'X-Requested-With': 'veyonix',
      'X-File-Name': 'test-resume.pdf',
      'Content-Type': 'application/octet-stream',
    },
    body: pdfBuf,
  });
  assert.equal(upRes.status, 201);
  const att = await upRes.json();
  assert.ok(att.id);

  // Submit internship application
  const res = await originalFetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'veyonix' },
    body: JSON.stringify({
      type: 'internship',
      area: 'Artificial Intelligence',
      college: 'Anna University',
      course: 'B.E. CSE',
      year: '3rd year',
      message: 'Passionate about AI and LLMs.',
      name: 'Karthik Rajan',
      phone: '+91 9876543210',
      email: 'karthik@example.com',
      attachments: [att.id],
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);

  // Verify Google Sheets row
  assert.equal(sheetsState.tabs['Internship Applications'].length, 1);
  assert.equal(sheetsState.tabs['Internship Applications'][0][0], data.id);
  assert.equal(sheetsState.tabs['Internship Applications'][0][1], 'Karthik Rajan');

  // Verify Telegram instant alert
  assert.equal(telegramCalls.length, 1);
  assert.ok(telegramCalls[0].body.text.includes('NEW INTERNSHIP APPLICATION'));
  assert.ok(telegramCalls[0].body.text.includes('Google Sheets: Synced'));
  assert.ok(telegramCalls[0].body.text.includes('test-resume.pdf'));

  // Verify Admin Document Management & security
  const unauthDoc = await originalFetch(`${baseUrl}/api/admin/attachments/${att.id}`);
  assert.equal(unauthDoc.status, 401);

  const listDocs = await originalFetch(`${baseUrl}/api/admin/attachments`, { headers: { Cookie: adminCookie } });
  assert.equal(listDocs.status, 200);
  const docsJson = await listDocs.json();
  assert.equal(docsJson.documents.length, 1);
  assert.equal(docsJson.documents[0].applicantName, 'Karthik Rajan');

  const dlDoc = await originalFetch(`${baseUrl}/api/admin/attachments/${att.id}`, { headers: { Cookie: adminCookie } });
  assert.equal(dlDoc.status, 200);
  const dlBuf = Buffer.from(await dlDoc.arrayBuffer());
  assert.equal(dlBuf.equals(pdfBuf), true);
});

test('4. Service request -> DB, Google Sheets Service Requests tab, and Telegram', async () => {
  const res = await originalFetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'veyonix' },
    body: JSON.stringify({
      type: 'booking',
      category: 'software',
      service: 'Web Application Development',
      organisation: 'Acme Corp',
      timeline: '1 to 2 months',
      date: '2026-12-20',
      message: 'Need a custom customer portal.',
      name: 'Meera Nair',
      phone: '+91 9888777666',
      email: 'meera@acme.example',
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(sheetsState.tabs['Service Requests'].length, 1);
  assert.equal(sheetsState.tabs['Service Requests'][0][0], data.id);
  assert.equal(sheetsState.tabs['Service Requests'][0][1], 'Meera Nair');
});

test('5. Real .xlsx Excel downloads (Internships, Services, All)', async () => {
  const internRes = await originalFetch(`${baseUrl}/api/admin/export/internships.xlsx`, { headers: { Cookie: adminCookie } });
  assert.equal(internRes.status, 200);
  const internWb = new ExcelJS.Workbook();
  await internWb.xlsx.load(Buffer.from(await internRes.arrayBuffer()));
  const internWs = internWb.getWorksheet('Internship Applications');
  assert.ok(internWs);
  assert.equal(internWs.getRow(2).getCell(2).value, 'Karthik Rajan');

  const svcRes = await originalFetch(`${baseUrl}/api/admin/export/services.xlsx`, { headers: { Cookie: adminCookie } });
  assert.equal(svcRes.status, 200);
  const svcWb = new ExcelJS.Workbook();
  await svcWb.xlsx.load(Buffer.from(await svcRes.arrayBuffer()));
  const svcWs = svcWb.getWorksheet('Service Requests');
  assert.ok(svcWs);
  assert.equal(svcWs.getRow(2).getCell(2).value, 'Meera Nair');

  const allRes = await originalFetch(`${baseUrl}/api/admin/export/all.xlsx`, { headers: { Cookie: adminCookie } });
  assert.equal(allRes.status, 200);
  const allWb = new ExcelJS.Workbook();
  await allWb.xlsx.load(Buffer.from(await allRes.arrayBuffer()));
  assert.ok(allWb.getWorksheet('Internship Applications'));
  assert.ok(allWb.getWorksheet('Service Requests'));
});

test('6. 24-hour Telegram report dry-run, live delivery & duplicate prevention', async () => {
  const dryRes = await originalFetch(`${baseUrl}/api/admin/telegram/daily-report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'veyonix-admin', Cookie: adminCookie },
    body: JSON.stringify({ dryRun: true }),
  });
  assert.equal(dryRes.status, 200);
  const dryJson = await dryRes.json();
  assert.equal(dryJson.dryRun, true);
  assert.equal(dryJson.attachments.length, 2);
  assert.equal(telegramCalls.length, 0);

  // Scheduled run sends 1 message + 2 Excel documents
  const live1 = await runDailyReport(baseUrl, { force: false });
  assert.equal(live1.ok, true);
  assert.equal(telegramCalls.length, 3);
  assert.equal(telegramCalls[0].method, 'sendMessage');
  assert.equal(telegramCalls[1].method, 'sendDocument');
  assert.equal(telegramCalls[2].method, 'sendDocument');

  // Second non-forced run on same IST day is skipped
  const live2 = await runDailyReport(baseUrl, { force: false });
  assert.equal(live2.skipped, 'already_sent_today');
  assert.equal(telegramCalls.length, 3);
});

test('7. Failed Google Sheets sync preserves DB record and retry succeeds without duplicates', async () => {
  sheetsState.failNextAppend = true;
  const res = await originalFetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'veyonix' },
    body: JSON.stringify({
      type: 'internship',
      area: 'Python Development',
      college: 'PSG Tech',
      course: 'B.Tech IT',
      year: 'Final year',
      message: 'Python automation enthusiast.',
      name: 'Divya S',
      phone: '+91 9777666555',
      email: 'divya@example.com',
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();

  await store.ensure('messages');
  const saved = store.read('messages', []).find((m) => m.id === data.id);
  assert.equal(saved.sheets, 'failed');

  sheetsState.failNextAppend = false;
  // Retry via admin API
  const retryRes = await originalFetch(`${baseUrl}/api/admin/sheets/retry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'veyonix-admin', Cookie: adminCookie },
    body: JSON.stringify({ id: data.id }),
  });
  assert.equal(retryRes.status, 200);
  const retryJson = await retryRes.json();
  assert.equal(retryJson.synced, 1);

  // Verify row now exists once
  const matches = sheetsState.tabs['Internship Applications'].filter((r) => r[0] === data.id);
  assert.equal(matches.length, 1);
});

test('8. Google account disconnect & reconnect preserves app functionality', async () => {
  const discRes = await originalFetch(`${baseUrl}/api/admin/google/disconnect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'veyonix-admin', Cookie: adminCookie },
  });
  assert.equal(discRes.status, 200);
  const discJson = await discRes.json();
  assert.equal(discJson.status.connected, false);

  // Submitting form while disconnected still succeeds and saves to DB
  const res = await originalFetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'veyonix' },
    body: JSON.stringify({
      type: 'booking',
      category: 'hardware',
      service: 'IoT-Based Solutions',
      message: 'Smart greenhouse controller.',
      name: 'Vikram M',
      phone: '+91 9666555444',
      email: 'vikram@example.com',
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  await store.ensure('messages');
  const saved = store.read('messages', []).find((m) => m.id === data.id);
  assert.equal(saved.sheets, 'disconnected');

  // Reconnect and sync queued record
  await sheets.completeOAuthCallback('mock-auth-code-2', `${baseUrl}/api/admin/google/callback`);
  const retryRes = await originalFetch(`${baseUrl}/api/admin/sheets/retry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'veyonix-admin', Cookie: adminCookie },
    body: JSON.stringify({}),
  });
  assert.equal(retryRes.status, 200);
  const retryJson = await retryRes.json();
  assert.equal(retryJson.synced, 1);
});
