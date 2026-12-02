'use strict';
/*
 * Telegram Bot API notification module for Veyonix Technologies.
 * Sends booking and internship alerts to the configured CEO Telegram group.
 * Credentials are read exclusively from environment variables:
 *   - TELEGRAM_BOT_TOKEN
 *   - TELEGRAM_GROUP_ID
 */

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const REQUEST_TIMEOUT_MS = 8000;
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
  const lines = [
    '🚀 NEW BOOKING RECEIVED!',
    '',
    '🏢 Company: VEYONIX TECHNOLOGIES',
    '',
    '👤 Customer Details:',
  ];

  if (msg.name) lines.push(`- Name: ${msg.name}`);
  if (msg.email) lines.push(`- Email: ${msg.email}`);
  if (msg.phone) lines.push(`- Phone: ${msg.phone}`);

  lines.push('', '📋 Booking Details:');

  if (msg.type === 'internship') {
    lines.push('- Service: Internship');
    if (f.area) lines.push(`- Project/Internship: ${f.area}`);
    if (f.college) lines.push(`- College: ${f.college}`);
    if (f.mode) lines.push(`- Mode: ${f.mode}`);
  } else {
    if (f.service) lines.push(`- Service: ${f.service}`);
    if (f.category) lines.push(`- Project/Internship: ${f.category}`);
    if (f.organisation) lines.push(`- Organisation: ${f.organisation}`);
    if (f.timeline) lines.push(`- Timeline: ${f.timeline}`);
  }

  if (f.date) {
    lines.push(`- Date: ${f.date}`);
  } else if (msg.createdAt) {
    const formattedDate = new Date(msg.createdAt).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    lines.push(`- Date: ${formattedDate} IST`);
  }

  if (msg.message) lines.push(`- Message: ${String(msg.message).slice(0, 1000)}`);

  if (msg.id) lines.push('', `📌 Booking ID: ${msg.id}`);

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

async function callTelegramApi(method, payload) {
  const token = getBotToken();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not configured');

  const url = `${TELEGRAM_API_BASE}/bot${token}/${method}`;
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
    throw new Error(redactToken(err && err.message ? err.message : err, token));
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(`Telegram API HTTP ${res.status} (invalid JSON response)`);
  }

  if (!res.ok || !data || data.ok !== true) {
    const desc = data && data.description ? redactToken(data.description, token) : `HTTP ${res.status}`;
    throw new Error(`Telegram API error: ${desc}`);
  }

  return data.result;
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
