'use strict';
/*
 * Telegram Bot API notification module for Veyonix Technologies.
 * Sends instant booking/internship alerts and automated 24-hour IST reports
 * with .xlsx Excel attachments to the configured Telegram group.
 * Credentials are read exclusively from environment variables:
 *   - TELEGRAM_BOT_TOKEN
 *   - TELEGRAM_GROUP_ID
 */

const excel = require('./excel');

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const REQUEST_TIMEOUT_MS = 10000;
const MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 400;
const MAX_TRACKED_IDS = 2000;

const sentBookingIds = new Set();
const inFlightBookingIds = new Set();

function getBotToken() {
  return String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function getGroupId() {
  return String(process.env.TELEGRAM_GROUP_ID || '').trim();
}

function isConfigured() {
  return Boolean(getBotToken() && getGroupId());
}

function redactToken(text, token) {
  const s = String(text || '');
  return token ? s.split(token).join('[REDACTED]') : s;
}

function trackSentId(id) {
  if (!id || id === 'test') return;
  sentBookingIds.add(id);
  if (sentBookingIds.size > MAX_TRACKED_IDS) {
    const oldest = sentBookingIds.values().next().value;
    if (oldest) sentBookingIds.delete(oldest);
  }
}

function formatSheetsStatus(msg) {
  if (!msg || !msg.sheets) return 'Pending / Not connected';
  if (msg.sheets === 'sent') return 'Synced';
  if (msg.sheets === 'failed') return 'Failed (retry available in Admin)';
  if (msg.sheets === 'disconnected') return 'Not connected';
  return String(msg.sheets);
}

function formatDocsSummary(msg) {
  const atts = (msg && Array.isArray(msg.attachments)) ? msg.attachments : [];
  if (!atts.length) return 'None';
  const names = atts.map((a) => a.name).filter(Boolean).slice(0, 5).join(', ');
  return `${atts.length} file${atts.length === 1 ? '' : 's'} (${names})`;
}

function formatBookingMessage(msg) {
  const f = (msg && msg.fields) || {};
  const isInternship = msg && msg.type === 'internship';
  const serviceValue = isInternship
    ? (f.area || 'Internship')
    : (f.service || f.category || 'General Service');
  const typeValue = isInternship
    ? 'Internship'
    : (String(f.category || '').toLowerCase() === 'project' ? 'Project' : 'Service');

  const submittedIST = new Date((msg && msg.createdAt) || Date.now()).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const lines = isInternship
    ? [
      '🎓 NEW INTERNSHIP APPLICATION RECEIVED!',
      '',
      '🏢 VEYONIX TECHNOLOGIES',
      '',
      '👤 APPLICANT DETAILS',
    ]
    : [
      '🚀 NEW BOOKING RECEIVED!',
      '',
      '🏢 VEYONIX TECHNOLOGIES',
      '',
      '👤 CUSTOMER DETAILS',
    ];

  if (msg && msg.name) lines.push(`Name: ${msg.name}`);
  if (msg && msg.email) lines.push(`Email: ${msg.email}`);
  if (msg && msg.phone) lines.push(`Phone: ${msg.phone}`);

  lines.push('', isInternship ? '📋 APPLICATION DETAILS' : '📋 BOOKING DETAILS');
  lines.push(`Service: ${serviceValue}`);
  lines.push(`Type: ${typeValue}`);
  lines.push(`Submitted (IST): ${submittedIST} IST`);

  if (f.date) {
    lines.push(`Date: ${f.date}`);
  } else {
    lines.push(`Date: ${submittedIST} IST`);
  }

  if (!isInternship) {
    if (f.category && String(f.category).toLowerCase() !== 'project') lines.push(`Category: ${f.category}`);
    if (f.organisation) lines.push(`Organisation: ${f.organisation}`);
    if (f.timeline) lines.push(`Timeline: ${f.timeline}`);
  } else {
    if (f.college) lines.push(`College: ${f.college}`);
    if (f.course) lines.push(`Course: ${f.course}`);
    if (f.year) lines.push(`Year: ${f.year}`);
    if (f.mode) lines.push(`Mode: ${f.mode}`);
  }

  if (msg && msg.message) lines.push(`Message: ${String(msg.message).slice(0, 1000)}`);

  lines.push(`📄 Documents: ${formatDocsSummary(msg)}`);
  lines.push(`📊 Google Sheets: ${formatSheetsStatus(msg)}`);

  if (msg && msg.id) {
    lines.push('', `🆔 Booking ID: ${msg.id}`);
  }

  lines.push(
    '',
    isInternship ? '📊 Status: NEW APPLICATION' : '📊 Status: NEW BOOKING',
    '',
    'Please check the Admin Panel for complete details and document downloads.',
    '',
    '— VEYONIX AUTOMATED NOTIFICATION SYSTEM'
  );

  return lines.join('\n');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

async function callTelegramApi(method, payload, formData = null) {
  const token = getBotToken();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not configured');

  const url = `${TELEGRAM_API_BASE}/bot${token}/${method}`;
  let lastError;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const options = {
      method: formData || payload ? 'POST' : 'GET',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    };
    if (formData) {
      options.body = formData;
    } else if (payload) {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(payload);
    }

    let res;
    try {
      res = await fetch(url, options);
    } catch (err) {
      lastError = new Error(redactToken(err && err.message ? err.message : err, token));
      if (attempt < MAX_RETRIES) {
        await sleep(RETRY_BASE_DELAY_MS * (attempt + 1));
        continue;
      }
      throw lastError;
    }

    let data;
    try {
      data = await res.json();
    } catch {
      lastError = new Error(`Telegram API HTTP ${res.status} (invalid JSON response)`);
      if (attempt < MAX_RETRIES && isRetryableStatus(res.status)) {
        await sleep(RETRY_BASE_DELAY_MS * (attempt + 1));
        continue;
      }
      throw lastError;
    }

    if (!res.ok || !data || data.ok !== true) {
      const desc = data && data.description ? redactToken(data.description, token) : `HTTP ${res.status}`;
      lastError = new Error(`Telegram API error: ${desc}`);
      if (attempt < MAX_RETRIES && isRetryableStatus(res.status)) {
        const retryAfterSec = Number(data && data.parameters && data.parameters.retry_after) || 0;
        const delayMs = retryAfterSec > 0
          ? Math.min(retryAfterSec * 1000, 3000)
          : RETRY_BASE_DELAY_MS * (attempt + 1);
        await sleep(delayMs);
        continue;
      }
      throw lastError;
    }

    return data.result;
  }

  throw lastError || new Error('Telegram API request failed');
}

async function verifyBot() {
  return callTelegramApi('getMe');
}

async function sendMessage(text) {
  const chatId = getGroupId();
  if (!chatId) throw new Error('TELEGRAM_GROUP_ID is not configured');
  return callTelegramApi('sendMessage', {
    chat_id: chatId,
    text: String(text || '').slice(0, 4096),
    disable_web_page_preview: true,
  });
}

async function sendDocument(filename, buffer, caption = '') {
  const chatId = getGroupId();
  if (!chatId) throw new Error('TELEGRAM_GROUP_ID is not configured');
  const form = new FormData();
  form.append('chat_id', chatId);
  if (caption) form.append('caption', String(caption).slice(0, 1024));
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  form.append('document', blob, filename);
  return callTelegramApi('sendDocument', null, form);
}

async function sendBookingNotification(msg) {
  if (!msg || (msg.type !== 'booking' && msg.type !== 'internship')) {
    return 'off';
  }
  if (!isConfigured()) {
    return 'off';
  }

  const bookingId = msg.id;
  const isTest = bookingId === 'test';

  if (!isTest && bookingId) {
    if (
      (msg.notified && msg.notified.telegram === 'sent') ||
      sentBookingIds.has(bookingId) ||
      inFlightBookingIds.has(bookingId)
    ) {
      console.info(`Telegram notification skipped (duplicate prevented) for id=${bookingId}`);
      return 'duplicate';
    }
    inFlightBookingIds.add(bookingId);
  }

  try {
    const text = formatBookingMessage(msg);
    await sendMessage(text);
    trackSentId(bookingId);
    console.info(`Telegram notification sent (id=${bookingId || 'unknown'}, type=${msg.type})`);
    return 'sent';
  } catch (err) {
    const token = getBotToken();
    const safeError = redactToken(err && err.message ? err.message : err, token);
    console.error(`Telegram notification failed (id=${bookingId || 'unknown'}, type=${msg.type}): ${safeError}`);
    return 'failed';
  } finally {
    if (!isTest && bookingId) {
      inFlightBookingIds.delete(bookingId);
    }
  }
}

function buildDailyReportSummary(messages) {
  const now = Date.now();
  const dayAgo = now - 24 * 60 * 60 * 1000;
  const relevant = (messages || []).filter((m) => m.type === 'internship' || m.type === 'booking');
  const internships = relevant.filter((m) => m.type === 'internship');
  const services = relevant.filter((m) => m.type === 'booking');
  const newLast24h = relevant.filter((m) => Date.parse(m.createdAt) >= dayAgo);
  const newInternships24h = newLast24h.filter((m) => m.type === 'internship').length;
  const newServices24h = newLast24h.filter((m) => m.type === 'booking').length;
  const pending = relevant.filter((m) => (m.status || 'received') === 'received').length;
  const synced = relevant.filter((m) => m.sheets === 'sent').length;
  const failedSync = relevant.filter((m) => m.sheets === 'failed').length;

  const istNow = new Date(now).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const istDate = new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  const text = [
    '📊 VEYONIX TECHNOLOGIES – 24-HOUR REPORT',
    `🕒 Generated: ${istNow} IST`,
    '',
    `🎓 Total Internship Applications: ${internships.length} (+${newInternships24h} in last 24h)`,
    `🚀 Total Service Requests: ${services.length} (+${newServices24h} in last 24h)`,
    `🆕 New Submissions (24h): ${newLast24h.length}`,
    `⏳ Pending Review: ${pending}`,
    `✅ Google Sheets Synced: ${synced}`,
    `❌ Google Sheets Failed: ${failedSync}`,
    '',
    '📎 Attached: Latest Internship Applications (.xlsx) and Service Requests (.xlsx).',
    '— VEYONIX AUTOMATED REPORTING SYSTEM',
  ].join('\n');

  return {
    text,
    istDate,
    stats: {
      totalInternships: internships.length,
      totalServices: services.length,
      newLast24h: newLast24h.length,
      newInternships24h,
      newServices24h,
      pending,
      synced,
      failedSync,
    },
  };
}

async function sendDailyReport(messages, siteUrl, { dryRun = false } = {}) {
  const { text, istDate, stats } = buildDailyReportSummary(messages);
  const internBuf = await excel.generateInternshipWorkbook(messages, siteUrl);
  const serviceBuf = await excel.generateServiceWorkbook(messages, siteUrl);
  const internFile = `Veyonix-Internship-Applications-${istDate}.xlsx`;
  const serviceFile = `Veyonix-Service-Requests-${istDate}.xlsx`;

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      istDate,
      stats,
      summary: text,
      attachments: [
        { filename: internFile, bytes: internBuf.length },
        { filename: serviceFile, bytes: serviceBuf.length },
      ],
    };
  }

  if (!isConfigured()) {
    throw new Error('Telegram bot is not configured (missing TELEGRAM_BOT_TOKEN or TELEGRAM_GROUP_ID).');
  }

  await sendMessage(text);
  await sendDocument(internFile, internBuf, `Internship Applications (${istDate} IST)`);
  await sendDocument(serviceFile, serviceBuf, `Service Requests (${istDate} IST)`);

  return {
    ok: true,
    dryRun: false,
    istDate,
    stats,
    attachments: [
      { filename: internFile, bytes: internBuf.length },
      { filename: serviceFile, bytes: serviceBuf.length },
    ],
  };
}

module.exports = {
  isConfigured,
  verifyBot,
  sendMessage,
  sendDocument,
  formatBookingMessage,
  sendBookingNotification,
  buildDailyReportSummary,
  sendDailyReport,
};
