'use strict';
/*
 * Telegram Bot API notification module for Veyonix Technologies.
 * Sends booking and internship alerts to the configured CEO Telegram group.
 * Credentials are read exclusively from environment variables:
 *   - TELEGRAM_BOT_TOKEN
 *   - TELEGRAM_GROUP_ID
 */

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const REQUEST_TIMEOUT_MS = 6000;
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

function formatBookingMessage(msg) {
  const f = (msg && msg.fields) || {};
  const isInternship = msg && msg.type === 'internship';
  const serviceValue = isInternship
    ? (f.area || 'Internship')
    : (f.service || f.category || 'General Service');
  const typeValue = isInternship
    ? 'Internship'
    : (String(f.category || '').toLowerCase() === 'project' ? 'Project' : 'Service');

  const lines = [
    '🚀 NEW BOOKING RECEIVED!',
    '',
    '🏢 VEYONIX TECHNOLOGIES',
    '',
    '👤 CUSTOMER DETAILS',
  ];

  if (msg && msg.name) lines.push(`Name: ${msg.name}`);
  if (msg && msg.email) lines.push(`Email: ${msg.email}`);
  if (msg && msg.phone) lines.push(`Phone: ${msg.phone}`);

  lines.push('', '📋 BOOKING DETAILS');
  lines.push(`Service: ${serviceValue}`);
  lines.push(`Type: ${typeValue}`);

  if (f.date) {
    lines.push(`Date: ${f.date}`);
  } else if (msg && msg.createdAt) {
    const formattedDate = new Date(msg.createdAt).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    lines.push(`Date: ${formattedDate} IST`);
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

  if (msg && msg.id) lines.push('', `🆔 Booking ID: ${msg.id}`);

  lines.push(
    '',
    '📊 Status: NEW BOOKING',
    '',
    'Please check the Admin Panel for complete details.',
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

async function callTelegramApi(method, payload) {
  const token = getBotToken();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not configured');

  const url = `${TELEGRAM_API_BASE}/bot${token}/${method}`;
  let lastError;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const options = {
      method: payload ? 'POST' : 'GET',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    };
    if (payload) {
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

module.exports = {
  isConfigured,
  verifyBot,
  sendMessage,
  formatBookingMessage,
  sendBookingNotification,
};
