'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');

// Isolated temp data directory so tests never touch production/local data/
const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veyonix-tg-test-'));
process.env.DATA_DIR = tempDataDir;
process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_BOT_TOKEN_SECRET_VALUE';
process.env.TELEGRAM_GROUP_ID = '-5423097313';
process.env.NODE_ENV = 'test';

const telegram = require('../server/telegram');
const { app, ready } = require('../server/server');
const store = require('../server/store');

let server;
let baseUrl;
let telegramRequests = [];
let telegramBehavior = 'ok'; // 'ok' | 'http_error' | 'network_error'

const originalFetch = global.fetch;

global.fetch = async (url, options = {}) => {
  const urlStr = String(url);
  if (urlStr.startsWith('https://api.telegram.org/')) {
    const body = options.body ? JSON.parse(options.body) : null;
    telegramRequests.push({ url: urlStr, method: options.method || 'GET', body });

    if (telegramBehavior === 'network_error') {
      throw new Error(`connect ETIMEDOUT https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`);
    }
    if (telegramBehavior === 'http_error') {
      return new Response(JSON.stringify({ ok: false, error_code: 503, description: 'Service Unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.endsWith('/getMe')) {
      return new Response(JSON.stringify({
        ok: true,
        result: { id: 999999, is_bot: true, first_name: 'VeyonixBookingAlertBot', username: 'VeyonixBookingAlertBot' },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      ok: true,
      result: { message_id: telegramRequests.length, chat: { id: Number(process.env.TELEGRAM_GROUP_ID) } },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return originalFetch(url, options);
};

test.before(async () => {
  await ready;
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  global.fetch = originalFetch;
  fs.rmSync(tempDataDir, { recursive: true, force: true });
});

test.beforeEach(() => {
  telegramRequests = [];
  telegramBehavior = 'ok';
});

test('1. Telegram bot authentication (getMe)', async () => {
  assert.equal(telegram.isConfigured(), true);
  const bot = await telegram.verifyBot();
  assert.equal(bot.is_bot, true);
  assert.equal(bot.username, 'VeyonixBookingAlertBot');
  assert.equal(telegramRequests.length, 1);
  assert.ok(telegramRequests[0].url.includes('/getMe'));
});

test('2. Telegram group notification delivery & message formatting', async () => {
  const sample = {
    id: 'booking-fmt-1',
    type: 'booking',
    createdAt: '2026-12-02T10:00:00.000Z',
    name: 'Aarav Kumar',
    email: 'aarav@example.com',
    phone: '+91 9876543210',
    fields: {
      category: 'software',
      service: 'Website Development',
      date: '2026-12-10',
    },
    message: 'Need a corporate website with booking portal.',
  };

  const status = await telegram.sendBookingNotification(sample);
  assert.equal(status, 'sent');
  assert.equal(telegramRequests.length, 1);
  assert.equal(telegramRequests[0].body.chat_id, '-5423097313');

  const text = telegramRequests[0].body.text;
  assert.ok(text.includes('🚀 NEW BOOKING RECEIVED!'));
  assert.ok(text.includes('🏢 VEYONIX TECHNOLOGIES'));
  assert.ok(text.includes('👤 CUSTOMER DETAILS'));
  assert.ok(text.includes('Name: Aarav Kumar'));
  assert.ok(text.includes('Email: aarav@example.com'));
  assert.ok(text.includes('Phone: +91 9876543210'));
  assert.ok(text.includes('📋 BOOKING DETAILS'));
  assert.ok(text.includes('Service: Website Development'));
  assert.ok(text.includes('Type: Service'));
  assert.ok(text.includes('Date: 2026-12-10'));
  assert.ok(text.includes('Message: Need a corporate website with booking portal.'));
  assert.ok(text.includes('🆔 Booking ID: booking-fmt-1'));
  assert.ok(text.includes('📊 Status: NEW BOOKING'));
  assert.ok(text.includes('— VEYONIX AUTOMATED NOTIFICATION SYSTEM'));
});

test('3. Successful customer booking via POST /api/messages triggers Telegram after DB save', async () => {
  const res = await originalFetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'veyonix',
    },
    body: JSON.stringify({
      type: 'booking',
      name: 'Priya Sharma',
      email: 'priya@example.com',
      phone: '+91 9123456789',
      category: 'hardware',
      service: 'IoT-Based Solutions',
      date: '2026-12-15',
      message: 'Smart agriculture sensor prototype.',
    }),
  });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.ok(data.id);

  // Verify saved in database
  await store.ensure('messages');
  const saved = store.read('messages', []).find((m) => m.id === data.id);
  assert.ok(saved, 'Booking must be saved in database');
  assert.equal(saved.notified.telegram, 'sent');

  // Verify Telegram notification sent with exact details
  assert.equal(telegramRequests.length, 1);
  assert.equal(telegramRequests[0].body.chat_id, '-5423097313');
  assert.ok(telegramRequests[0].body.text.includes('Priya Sharma'));
  assert.ok(telegramRequests[0].body.text.includes('IoT-Based Solutions'));
  assert.ok(telegramRequests[0].body.text.includes(data.id));
});

test('4. Multiple consecutive bookings each send their own notification', async () => {
  const payloads = [
    {
      type: 'booking',
      name: 'Customer One',
      email: 'one@example.com',
      phone: '+91 9000000001',
      category: 'software',
      service: 'Custom Software Development',
      message: 'First consecutive booking.',
    },
    {
      type: 'internship',
      name: 'Intern Two',
      email: 'two@example.com',
      phone: '+91 9000000002',
      area: 'Artificial Intelligence',
      college: 'Anna University',
      message: 'AI internship application.',
    },
  ];

  for (const p of payloads) {
    const res = await originalFetch(`${baseUrl}/api/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'veyonix',
      },
      body: JSON.stringify(p),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
  }

  assert.equal(telegramRequests.length, 2);
  assert.ok(telegramRequests[0].body.text.includes('Customer One'));
  assert.ok(telegramRequests[1].body.text.includes('Intern Two'));
  assert.ok(telegramRequests[1].body.text.includes('Service: Artificial Intelligence'));
  assert.ok(telegramRequests[1].body.text.includes('Type: Internship'));
});

test('5. Telegram API failure does not break booking & redacts token in logs', async () => {
  telegramBehavior = 'network_error';

  const logs = [];
  const origErr = console.error;
  console.error = (...args) => logs.push(args.map(String).join(' '));

  let res;
  try {
    res = await originalFetch(`${baseUrl}/api/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'veyonix',
      },
      body: JSON.stringify({
        type: 'booking',
        name: 'Resilient Customer',
        email: 'resilient@example.com',
        phone: '+91 9888877777',
        category: 'both',
        service: 'Hardware and Software Integration',
        message: 'Must succeed even if Telegram is down.',
      }),
    });
  } finally {
    console.error = origErr;
  }

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.ok(data.id);

  await store.ensure('messages');
  const saved = store.read('messages', []).find((m) => m.id === data.id);
  assert.ok(saved, 'Booking must remain saved when Telegram fails');
  assert.equal(saved.notified.telegram, 'failed');

  // Verify token and customer PII are not exposed in error logs
  const joinedLogs = logs.join('\n');
  assert.ok(!joinedLogs.includes(process.env.TELEGRAM_BOT_TOKEN), 'Bot token must be redacted from logs');
  assert.ok(!joinedLogs.includes('Resilient Customer'), 'Customer name must not appear in logs');
  assert.ok(!joinedLogs.includes('resilient@example.com'), 'Customer email must not appear in logs');
});

test('6. Duplicate notification prevention for the same booking ID', async () => {
  const booking = {
    id: 'dup-booking-123',
    type: 'booking',
    createdAt: new Date().toISOString(),
    name: 'Dup Test',
    email: 'dup@example.com',
    message: 'Testing duplicate guard.',
  };

  const first = await telegram.sendBookingNotification(booking);
  const second = await telegram.sendBookingNotification(booking);
  assert.equal(first, 'sent');
  assert.equal(second, 'duplicate');
  assert.equal(telegramRequests.length, 1);
});

test('7. Admin test endpoint requires authentication and never exposes bot token', async () => {
  const res = await originalFetch(`${baseUrl}/api/admin/notify/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(res.status, 401);
  const text = await res.text();
  assert.ok(!text.includes(process.env.TELEGRAM_BOT_TOKEN));
});

test('8. Retries transient 503 errors and succeeds without duplicating', async () => {
  let calls = 0;
  const prevFetch = global.fetch;
  global.fetch = async (url, options = {}) => {
    const urlStr = String(url);
    if (urlStr.startsWith('https://api.telegram.org/')) {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ ok: false, error_code: 503, description: 'Service Unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({
        ok: true,
        result: { message_id: 99, chat: { id: Number(process.env.TELEGRAM_GROUP_ID) } },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return prevFetch(url, options);
  };
  try {
    const status = await telegram.sendBookingNotification({
      id: 'retry-ok-1',
      type: 'booking',
      createdAt: new Date().toISOString(),
      name: 'Retry User',
      email: 'retry@example.com',
      message: 'Retry test.',
    });
    assert.equal(status, 'sent');
    assert.equal(calls, 2);
  } finally {
    global.fetch = prevFetch;
  }
});

test('9. Simultaneous bookings are each delivered independently', async () => {
  const bookings = [1, 2, 3].map((i) => ({
    id: `concurrent-${i}`,
    type: 'booking',
    createdAt: new Date().toISOString(),
    name: `Concurrent ${i}`,
    email: `c${i}@example.com`,
    message: `Concurrent request ${i}`,
  }));
  const results = await Promise.all(bookings.map((b) => telegram.sendBookingNotification(b)));
  assert.deepEqual(results, ['sent', 'sent', 'sent']);
  assert.equal(telegramRequests.length, 3);
});
