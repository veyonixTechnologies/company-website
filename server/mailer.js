'use strict';
/*
 * Sends account emails (verification codes and password reset codes).
 *
 * Configure ONE of these on the server (see README):
 *
 *   Gmail or any SMTP server
 *     SMTP_HOST   for example smtp.gmail.com
 *     SMTP_PORT   465 (default) or 587
 *     SMTP_USER   the full email address, for example veyonixtechnologies@gmail.com
 *     SMTP_PASS   for Gmail, a 16-character App Password (not your normal password)
 *
 *   Resend (https://resend.com), after verifying your domain there
 *     RESEND_API_KEY
 *
 *   MAIL_FROM     optional sender, for example "Veyonix Technologies <no-reply@veyonixtechnologies.in>"
 *
 * When nothing is configured, email verification is switched off and accounts
 * work without it. MAIL_DEV=1 (only outside production) prints the emails to the
 * server log instead of sending them, for local testing.
 */

const SMTP_HOST = process.env.SMTP_HOST || '';
const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS = process.env.SMTP_PASS || '';
const SMTP_PORT = Number(process.env.SMTP_PORT) || 465;
const RESEND_KEY = process.env.RESEND_API_KEY || '';
const DEV = process.env.MAIL_DEV === '1' && process.env.NODE_ENV !== 'production';

const MODE = RESEND_KEY ? 'resend' : SMTP_HOST && SMTP_USER && SMTP_PASS ? 'smtp' : DEV ? 'dev' : 'off';
const FROM = process.env.MAIL_FROM || (SMTP_USER ? `Veyonix Technologies <${SMTP_USER}>` : 'Veyonix Technologies <no-reply@veyonixtechnologies.in>');

let transport = null;
function smtp() {
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }
  return transport;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* A simple, widely compatible HTML email with the code in large type. */
function codeEmail({ name, heading, intro, code, minutes, footnote }) {
  const text = [
    `Hello ${name},`,
    '',
    intro,
    '',
    `Your code: ${code}`,
    '',
    `This code expires in ${minutes} minutes.`,
    footnote,
    '',
    'Veyonix Technologies',
    'https://veyonixtechnologies.in',
  ].join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0b0b0c">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden">
<tr><td style="background:#000000;padding:20px 28px;color:#ffffff;font-size:18px;font-weight:600;letter-spacing:.02em">Veyonix Technologies</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 12px;font-size:20px">${esc(heading)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46">Hello ${esc(name)},<br>${esc(intro)}</p>
<div style="font-size:32px;font-weight:700;letter-spacing:8px;text-align:center;padding:16px;border:1px solid #e4e4e7;border-radius:10px;background:#fafafa;font-family:Consolas,Menlo,monospace">${esc(code)}</div>
<p style="margin:20px 0 0;font-size:13px;line-height:1.6;color:#6b6b75">This code expires in ${minutes} minutes. ${esc(footnote)}</p>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #e4e4e7;font-size:12px;color:#85858f">Veyonix Technologies &middot; veyonixtechnologies.in</td></tr>
</table></td></tr></table></body></html>`;
  return { text, html };
}

async function send(to, subject, { text, html }) {
  if (MODE === 'off') throw new Error('Email is not configured.');
  if (MODE === 'dev') {
    console.log(`[MAIL_DEV] To: ${to} | Subject: ${subject}\n${text}\n[/MAIL_DEV]`);
    return;
  }
  if (MODE === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error('Resend HTTP ' + res.status + ': ' + (await res.text()).slice(0, 200));
    return;
  }
  await smtp().sendMail({ from: FROM, to, subject, text, html });
}

module.exports = {
  MODE,
  enabled: () => MODE !== 'off',
  sendVerification: (user, code, minutes) => send(user.email, `${code} is your Veyonix verification code`, codeEmail({
    name: user.name, heading: 'Verify your email address', minutes, code,
    intro: 'Use this code to verify your email address and finish setting up your Veyonix Technologies account.',
    footnote: 'If you did not create an account, you can ignore this email.',
  })),
  sendReset: (user, code, minutes) => send(user.email, `${code} is your Veyonix password reset code`, codeEmail({
    name: user.name, heading: 'Reset your password', minutes, code,
    intro: 'Someone asked to reset the password for your Veyonix Technologies account. Use this code to choose a new password.',
    footnote: 'If you did not ask for this, you can ignore this email; your password stays the same.',
  })),
  sendNotification: (to, msg, siteUrl) => {
    const labels = { internship: 'Internship Application', booking: 'Service Booking', contact: 'Contact Message' };
    const kind = labels[msg.type] || 'Website Submission';
    const detail = msg.type === 'internship'
      ? (msg.fields && msg.fields.area) || ''
      : (msg.fields && (msg.fields.service || msg.fields.category)) || '';
    const subject = `[Veyonix] New ${kind}: ${msg.name}${detail ? ' (' + detail + ')' : ''}`;
    const rows = [
      ['Type', kind],
      ['Name', msg.name],
      ['Email', msg.email],
      ['Phone', msg.phone || '-'],
      ...Object.entries(msg.fields || {}).map(([k, v]) => [k.charAt(0).toUpperCase() + k.slice(1), v]),
      ['Attachments', (msg.attachments && msg.attachments.length) ? msg.attachments.map((a) => a.name).join(', ') : 'None'],
    ];
    const adminLink = (siteUrl || 'https://veyonixtechnologies.in').replace(/\/$/, '') + '/admin/#messages';
    const text = [
      `New ${kind} received on Veyonix Technologies:`,
      '',
      ...rows.map(([k, v]) => `${k}: ${v}`),
      '',
      'Message:',
      msg.message || '',
      '',
      `View in admin panel: ${adminLink}`,
    ].join('\n');
    const htmlRows = rows.map(([k, v]) =>
      `<tr><td style="padding:8px 12px;border-bottom:1px solid #e4e4e7;font-weight:600;color:#3f3f46;width:140px">${esc(k)}</td><td style="padding:8px 12px;border-bottom:1px solid #e4e4e7;color:#0b0b0c">${esc(v)}</td></tr>`
    ).join('');
    const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0b0b0c">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden">
<tr><td style="background:#000000;padding:18px 24px;color:#ffffff;font-size:17px;font-weight:600">Veyonix Technologies &middot; New ${esc(kind)}</td></tr>
<tr><td style="padding:24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px">${htmlRows}</table>
<div style="margin-top:18px;padding:14px;background:#fafafa;border:1px solid #e4e4e7;border-radius:8px;font-size:14px;line-height:1.6;white-space:pre-wrap">${esc(msg.message || '')}</div>
<p style="margin:20px 0 0"><a href="${esc(adminLink)}" style="display:inline-block;background:#000000;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:600">Open Admin Panel</a></p>
</td></tr>
</table></td></tr></table></body></html>`;
    return send(to, subject, { text, html });
  },
};
