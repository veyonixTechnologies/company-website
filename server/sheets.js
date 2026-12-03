'use strict';
/*
 * Google Sheets OAuth 2.0 + Google Sheets API v4 integration for Veyonix Technologies.
 *
 * - Admin-only OAuth 2.0 flow (never shown to form visitors).
 * - Automatically creates "VEYONIX TECHNOLOGIES – FORM RESPONSES" spreadsheet
 *   with "Internship Applications" and "Service Requests" worksheets.
 * - Handles access token refresh, retries transient errors, and prevents
 *   duplicate rows by Submission ID.
 */

const crypto = require('crypto');
const store = require('./store');

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = (process.env.NODE_ENV !== 'production' && process.env.GOOGLE_TOKEN_URL) || 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = (process.env.NODE_ENV !== 'production' && process.env.GOOGLE_USERINFO_URL) || 'https://www.googleapis.com/oauth2/v2/userinfo';
const SHEETS_API_BASE = (process.env.NODE_ENV !== 'production' && process.env.GOOGLE_SHEETS_API_BASE) || 'https://sheets.googleapis.com/v4/spreadsheets';

const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

const SPREADSHEET_TITLE = 'VEYONIX TECHNOLOGIES \u2013 FORM RESPONSES';
const TAB_INTERNSHIP = 'Internship Applications';
const TAB_SERVICE = 'Service Requests';

const HEADERS = {
  internship: [
    'Submission ID',
    'Name',
    'Email',
    'Phone Number',
    'Internship Track',
    'College / Institution',
    'Course / Degree',
    'Year of Study',
    'About Applicant',
    'Uploaded Documents',
    'Submission Date',
    'Submission Time (IST)',
    'Application Status',
  ],
  booking: [
    'Submission ID',
    'Name',
    'Email',
    'Phone Number',
    'Service Type',
    'Service Needed',
    'Organisation',
    'Timeline',
    'Preferred Call Date',
    'Project Details',
    'Uploaded Documents',
    'Submission Date',
    'Submission Time (IST)',
    'Request Status',
  ],
};

const STATUS_LABELS = {
  internship: {
    received: 'Received',
    reviewing: 'Under review',
    shortlisted: 'Shortlisted',
    selected: 'Selected',
    rejected: 'Not selected',
  },
  booking: {
    received: 'Received',
    contacted: 'Contacted',
    'in-progress': 'In progress',
    completed: 'Completed',
    declined: 'Declined',
  },
};

function getClientId() {
  return String(process.env.GOOGLE_SHEETS_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || '').trim();
}

function getClientSecret() {
  return String(process.env.GOOGLE_SHEETS_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || '').trim();
}

function isOAuthConfigured() {
  return Boolean(getClientId() && getClientSecret());
}

function getState() {
  const secret = store.read('secret') || {};
  return secret.googleSheets || null;
}

function saveState(next) {
  const secret = store.read('secret') || {};
  if (next === null) delete secret.googleSheets;
  else secret.googleSheets = next;
  store.write('secret', secret);
}

function getStatus() {
  const gs = getState();
  return {
    oauthConfigured: isOAuthConfigured(),
    connected: Boolean(gs && gs.refreshToken),
    email: (gs && gs.email) || '',
    spreadsheetId: (gs && gs.spreadsheetId) || '',
    spreadsheetUrl: (gs && gs.spreadsheetUrl) || '',
    connectedAt: (gs && gs.connectedAt) || '',
    lastError: (gs && gs.lastError) || '',
    needsReconnect: Boolean(gs && gs.needsReconnect),
  };
}

function cleanCell(v) {
  const s = v == null ? '' : String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function formatISTDateTime(iso) {
  const d = new Date(iso || Date.now());
  const date = d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const time = d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  return { date, time };
}

function buildRow(msg, siteUrl) {
  const f = (msg && msg.fields) || {};
  const { date, time } = formatISTDateTime(msg.createdAt);
  const docs = (msg.attachments || [])
    .map((a) => (siteUrl ? `${a.name} (${siteUrl}/api/admin/attachments/${a.id})` : a.name))
    .join('; ');
  const statusKey = msg.status || 'received';
  const statusLabel = (STATUS_LABELS[msg.type] && STATUS_LABELS[msg.type][statusKey]) || statusKey;

  if (msg.type === 'internship') {
    return [
      msg.id,
      msg.name || '',
      msg.email || '',
      msg.phone || '',
      f.area || '',
      f.college || '',
      f.course || '',
      f.year || '',
      msg.message || '',
      docs,
      date,
      time,
      statusLabel,
    ].map(cleanCell);
  }

  return [
    msg.id,
    msg.name || '',
    msg.email || '',
    msg.phone || '',
    f.category || '',
    f.service || '',
    f.organisation || '',
    f.timeline || '',
    f.date || '',
    msg.message || '',
    docs,
    date,
    time,
    statusLabel,
  ].map(cleanCell);
}

function buildAuthUrl(redirectUri, stateToken) {
  const params = new URLSearchParams({
    client_id: getClientId(),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state: stateToken,
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

async function exchangeCode(code, redirectUri) {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: getClientId(),
      client_secret: getClientSecret(),
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `Token exchange failed (HTTP ${res.status})`);
  }
  return data;
}

async function fetchUserEmail(accessToken) {
  try {
    const res = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return '';
    const data = await res.json().catch(() => ({}));
    return String(data.email || '');
  } catch {
    return '';
  }
}

async function getValidAccessToken() {
  const gs = getState();
  if (!gs || !gs.refreshToken) {
    throw new Error('Google account is not connected.');
  }
  if (gs.accessToken && gs.expiresAt && Date.now() < gs.expiresAt - 60_000) {
    return gs.accessToken;
  }
  if (!isOAuthConfigured()) {
    throw new Error('Google OAuth credentials are not configured on the server.');
  }

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: getClientId(),
      client_secret: getClientSecret(),
      refresh_token: gs.refreshToken,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const errMsg = data.error_description || data.error || `HTTP ${res.status}`;
    const revoked = data.error === 'invalid_grant';
    saveState({
      ...gs,
      accessToken: '',
      expiresAt: 0,
      needsReconnect: revoked,
      lastError: `Token refresh failed: ${errMsg}`,
    });
    await store.flush();
    throw new Error(`Google token refresh failed: ${errMsg}`);
  }

  saveState({
    ...gs,
    accessToken: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    needsReconnect: false,
    lastError: '',
  });
  await store.flush();
  return data.access_token;
}

async function sheetsFetch(urlPath, options = {}) {
  let token = await getValidAccessToken();
  const url = urlPath.startsWith('http') ? urlPath : `${SHEETS_API_BASE}${urlPath}`;
  const attempt = async (accessToken) => fetch(url, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(12000),
  });

  let res = await attempt(token);
  if (res.status === 401) {
    // Force refresh once on 401
    const gs = getState();
    if (gs) {
      saveState({ ...gs, accessToken: '', expiresAt: 0 });
      token = await getValidAccessToken();
      res = await attempt(token);
    }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data && data.error && data.error.message) || `Google Sheets API HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function ensureSpreadsheet() {
  const gs = getState();
  if (!gs || !gs.refreshToken) throw new Error('Google account is not connected.');

  // Verify existing spreadsheet if we have one
  if (gs.spreadsheetId) {
    try {
      const meta = await sheetsFetch(`/${encodeURIComponent(gs.spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,sheets.properties`);
      const existingTabs = (meta.sheets || []).map((s) => s.properties && s.properties.title);
      const missing = [TAB_INTERNSHIP, TAB_SERVICE].filter((t) => !existingTabs.includes(t));
      if (missing.length) {
        await sheetsFetch(`/${encodeURIComponent(gs.spreadsheetId)}:batchUpdate`, {
          method: 'POST',
          body: {
            requests: missing.map((title) => ({
              addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } },
            })),
          },
        });
        await writeMissingHeaders(gs.spreadsheetId, missing);
      }
      return { spreadsheetId: meta.spreadsheetId, spreadsheetUrl: meta.spreadsheetUrl || gs.spreadsheetUrl };
    } catch (err) {
      if (err.status !== 404) throw err;
      // Spreadsheet was deleted in Drive; recreate below
    }
  }

  const created = await sheetsFetch('', {
    method: 'POST',
    body: {
      properties: { title: SPREADSHEET_TITLE, locale: 'en_IN', timeZone: 'Asia/Kolkata' },
      sheets: [
        { properties: { title: TAB_INTERNSHIP, gridProperties: { frozenRowCount: 1 } } },
        { properties: { title: TAB_SERVICE, gridProperties: { frozenRowCount: 1 } } },
      ],
    },
  });

  const spreadsheetId = created.spreadsheetId;
  const spreadsheetUrl = created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;

  await writeMissingHeaders(spreadsheetId, [TAB_INTERNSHIP, TAB_SERVICE], created.sheets || []);

  saveState({
    ...getState(),
    spreadsheetId,
    spreadsheetUrl,
    lastError: '',
  });
  await store.flush();

  return { spreadsheetId, spreadsheetUrl };
}

async function writeMissingHeaders(spreadsheetId, tabNames, sheetsMeta = null) {
  const valueRanges = [];
  if (tabNames.includes(TAB_INTERNSHIP)) {
    valueRanges.push({ range: `'${TAB_INTERNSHIP}'!A1`, values: [HEADERS.internship] });
  }
  if (tabNames.includes(TAB_SERVICE)) {
    valueRanges.push({ range: `'${TAB_SERVICE}'!A1`, values: [HEADERS.booking] });
  }
  if (valueRanges.length) {
    await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
      method: 'POST',
      body: { valueInputOption: 'USER_ENTERED', data: valueRanges },
    });
  }

  if (sheetsMeta && sheetsMeta.length) {
    const requests = sheetsMeta
      .filter((s) => s.properties && tabNames.includes(s.properties.title))
      .map((s) => ({
        repeatCell: {
          range: { sheetId: s.properties.sheetId, startRowIndex: 0, endRowIndex: 1 },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.08, green: 0.11, blue: 0.18 },
              textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat)',
        },
      }));
    if (requests.length) {
      await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
        method: 'POST',
        body: { requests },
      }).catch(() => {});
    }
  }
}

async function rowAlreadyExists(spreadsheetId, tabName, submissionId) {
  try {
    const res = await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${tabName}'!A:A`)}`);
    const values = (res.values || []).flat();
    return values.includes(submissionId);
  } catch {
    return false;
  }
}

function isRetryable(err) {
  if (!err) return false;
  if (err.status === 429 || (err.status >= 500 && err.status <= 599)) return true;
  const msg = String(err.message || '');
  return /ETIMEDOUT|ECONNRESET|ENOTFOUND|fetch failed|TimeoutError/i.test(msg);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function syncSubmission(msg, siteUrl) {
  if (!msg || (msg.type !== 'internship' && msg.type !== 'booking')) {
    return { status: 'off', error: '' };
  }
  const gs = getState();
  if (!gs || !gs.refreshToken) {
    return { status: 'disconnected', error: 'Google account is not connected.' };
  }

  const tabName = msg.type === 'internship' ? TAB_INTERNSHIP : TAB_SERVICE;
  let lastErr = null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const { spreadsheetId } = await ensureSpreadsheet();
      if (await rowAlreadyExists(spreadsheetId, tabName, msg.id)) {
        return { status: 'sent', error: '', duplicate: true };
      }
      const row = buildRow(msg, siteUrl);
      const result = await sheetsFetch(
        `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${tabName}'!A1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
        {
          method: 'POST',
          body: { values: [row] },
        }
      );
      const updatedRows = Number(result && result.updates && result.updates.updatedRows) || 0;
      if (updatedRows < 1) {
        throw new Error('Google Sheets did not confirm row insertion.');
      }
      const current = getState();
      if (current && current.lastError) {
        saveState({ ...current, lastError: '' });
      }
      return { status: 'sent', error: '' };
    } catch (err) {
      lastErr = err;
      if (attempt < 2 && isRetryable(err)) {
        await sleep(400 * (attempt + 1));
        continue;
      }
      break;
    }
  }

  const errMsg = lastErr ? String(lastErr.message || lastErr) : 'Unknown Google Sheets error';
  const current = getState();
  if (current) {
    saveState({ ...current, lastError: errMsg });
  }
  return { status: 'failed', error: errMsg };
}

async function completeOAuthCallback(code, redirectUri) {
  const tokenData = await exchangeCode(code, redirectUri);
  const prev = getState() || {};
  const refreshToken = tokenData.refresh_token || prev.refreshToken || '';
  if (!refreshToken) {
    throw new Error('Google did not return a refresh token. Please remove app access in your Google Account and reconnect.');
  }
  const email = (await fetchUserEmail(tokenData.access_token)) || prev.email || '';
  saveState({
    ...prev,
    email,
    accessToken: tokenData.access_token,
    refreshToken,
    expiresAt: Date.now() + (Number(tokenData.expires_in) || 3600) * 1000,
    connectedAt: new Date().toISOString(),
    needsReconnect: false,
    lastError: '',
  });
  await store.flush();
  const sheet = await ensureSpreadsheet();
  return { ...getStatus(), ...sheet };
}

function disconnect() {
  const prev = getState();
  if (!prev) return;
  // Keep spreadsheetId & spreadsheetUrl so reconnecting reuses the same spreadsheet
  saveState({
    spreadsheetId: prev.spreadsheetId || '',
    spreadsheetUrl: prev.spreadsheetUrl || '',
  });
}

function createOAuthState() {
  return crypto.randomBytes(24).toString('hex');
}

module.exports = {
  SPREADSHEET_TITLE,
  TAB_INTERNSHIP,
  TAB_SERVICE,
  HEADERS,
  isOAuthConfigured,
  getStatus,
  buildAuthUrl,
  createOAuthState,
  completeOAuthCallback,
  disconnect,
  ensureSpreadsheet,
  syncSubmission,
  buildRow,
};
