'use strict';
/*
 * Notification & alert plugin for new internship applications, service bookings,
 * and contact messages.
 *
 * Supports:
 *   1. Email alerts (via server/mailer.js when SMTP or Resend is configured)
 *   2. Instant push / webhook alerts (ntfy.sh, Discord, Slack, or custom JSON webhook)
 */
const mailer = require('./mailer');

const LABELS = {
  internship: 'Internship Application',
  booking: 'Service Booking',
  contact: 'Contact Message',
};

function formatAlertText(msg, siteUrl) {
  const kind = LABELS[msg.type] || 'Submission';
  const lines = [
    `New ${kind}`,
    `Name: ${msg.name}`,
    `Email: ${msg.email}`,
    msg.phone ? `Phone: ${msg.phone}` : '',
  ];
  for (const [k, v] of Object.entries(msg.fields || {})) {
    if (v) lines.push(`${k}: ${v}`);
  }
  if (msg.attachments && msg.attachments.length) {
    lines.push(`Attachments: ${msg.attachments.map((a) => a.name).join(', ')}`);
  }
  if (msg.message) lines.push(`Details: ${String(msg.message).slice(0, 400)}`);
  if (siteUrl) lines.push(`Admin: ${siteUrl.replace(/\/$/, '')}/admin/#messages`);
  return lines.filter(Boolean).join('\n');
}

async function sendWebhook(url, msg, siteUrl) {
  const kind = LABELS[msg.type] || 'Submission';
  const title = `Veyonix: New ${kind} from ${msg.name}`;
  const text = formatAlertText(msg, siteUrl);
  const host = (() => { try { return new URL(url).hostname.toLowerCase(); } catch (_) { return ''; } })();

  let headers = { 'Content-Type': 'application/json' };
  let body;

  if (host === 'ntfy.sh' || host.endsWith('.ntfy.sh')) {
    headers = { 'Content-Type': 'text/plain; charset=utf-8', Title: title, Priority: msg.type === 'contact' ? 'default' : 'high' };
    body = text;
  } else if (host.includes('discord.com') || host.includes('discordapp.com')) {
    body = JSON.stringify({ content: `**${title}**\n${text}` });
  } else if (host.includes('hooks.slack.com')) {
    body = JSON.stringify({ text: `*${title}*\n${text}` });
  } else {
    body = JSON.stringify({ event: 'new_' + msg.type, title, text, submission: msg });
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) throw new Error('Webhook HTTP ' + res.status);
}

async function send(msg, settings, siteUrl) {
  const s = settings || {};
  const to = (process.env.NOTIFY_EMAIL || s.notifyEmail || s.email || '').trim();
  const webhook = (process.env.NOTIFY_WEBHOOK_URL || s.notifyWebhookUrl || '').trim();
  const out = { email: 'off', webhook: 'off' };

  if (to && mailer.enabled()) {
    try {
      await mailer.sendNotification(to, msg, siteUrl);
      out.email = 'sent';
    } catch (err) {
      out.email = 'failed';
      console.error('Admin email alert failed:', err && err.message ? err.message : err);
    }
  }

  if (webhook) {
    try {
      await sendWebhook(webhook, msg, siteUrl);
      out.webhook = 'sent';
    } catch (err) {
      out.webhook = 'failed';
      console.error('Admin webhook alert failed:', err && err.message ? err.message : err);
    }
  }

  return out;
}

module.exports = { send };
