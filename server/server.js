'use strict';
/*
 * Veyonix Technologies website server.
 * - Serves the public website from /public
 * - Serves the admin panel at /admin
 * - Provides a small JSON API that the pages and the admin panel use
 *
 * Start with:  npm start
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const store = require('./store');
const defaults = require('./defaults');
const { hashPassword, verifyPassword } = require('./password');
const chatbot = require('./chatbot');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // admin stays signed in for 8 hours
const ADMIN_HEADER = 'veyonix-admin';

/* ---------------------------------------------------------------- content */

const sameTitles = (list, titles) =>
  Array.isArray(list) && list.length === titles.length && list.every((s, i) => s.title === titles[i]);

/* One-time update for sites created with version 1. It only fills in things that
   were never set: saved projects, team members and edited text are not changed. */
function migrateToV2(saved) {
  const s = saved.settings;
  if (!s.email) s.email = 'veyonixtechnologies@gmail.com';
  if (!s.phone) s.phone = '+91 9597693310';
  if (!s.instagram) s.instagram = 'https://www.instagram.com/veyonixtechnologies/';

  if (sameTitles(saved.softwareServices, defaults.V1_SOFTWARE_TITLES)) saved.softwareServices = defaults.softwareServices();
  if (sameTitles(saved.hardwareServices, defaults.V1_HARDWARE_TITLES)) saved.hardwareServices = defaults.hardwareServices();

  const existing = new Set(saved.projects.map((p) => p.title.toLowerCase()));
  for (const p of require('./seed-projects')()) {
    if (!existing.has(p.title.toLowerCase())) saved.projects.push(p);
  }
}

/* Version 3: project names confirmed by the company (SORA, Form LinkX, GHOST),
   problem statements and objectives, the Automatic Curtain System, featured and
   published flags, WhatsApp, and the chatbot. Projects whose text was edited in
   the admin panel keep that text; only the new fields are added to them. */
const V2_SEEDS = {
  'Smart Road Assistant (SARA)': ['smart-road-assistant-sora', 'Smart Road Assistant (SARA) is a roadside'],
  'FormLinkX': ['form-linkx', 'FormLinkX is a digital agricultural'],
  'Mill Management Application': ['mill-management-application', 'An application built for spinning mills'],
  'IoT-Enabled Intelligent Solar Power Monitoring and Load Control System': ['iot-solar-power-monitoring-and-load-control', 'A committed project, currently under development. It aims'],
  'Weather and Sunlight-Based Automatic Curtain System': ['weather-and-sunlight-based-automatic-curtain-system', 'An automatic curtain system that observes'],
  'MeshGhost: Offline Communication Device': ['ghost-offline-communication-device', 'MeshGhost is a hardware-based'],
};

function migrateToV3(saved) {
  const seeds = require('./seed-projects')();
  const bySlug = Object.fromEntries(seeds.map((s) => [s.slug, s]));
  saved.projects = saved.projects.map((p) => {
    const old = V2_SEEDS[p.title];
    if (!old) return p;
    const seed = bySlug[old[0]];
    const keep = { id: p.id, image: p.image || '', link: p.link || '', tags: p.tags || [] };
    if ((p.overview || '').startsWith(old[1])) return { ...seed, ...keep };
    return {
      ...seed, ...p, ...keep,
      title: seed.title, slug: seed.slug, keywords: seed.keywords, featured: seed.featured,
      problem: p.problem || seed.problem,
      objectives: p.objectives && p.objectives.length ? p.objectives : seed.objectives,
    };
  });
  // Add seed projects that are missing (for example the Automatic Curtain System), in their place.
  seeds.forEach((seed, i) => {
    if (!saved.projects.some((p) => p.slug === seed.slug || p.title.toLowerCase() === seed.title.toLowerCase())) {
      saved.projects.splice(Math.min(i, saved.projects.length), 0, seed);
    }
  });
  const order = seeds.map((s) => s.slug);
  if (saved.projects.every((p) => order.includes(p.slug))) {
    saved.projects.sort((a, b) => order.indexOf(a.slug) - order.indexOf(b.slug));
  }
  saved.projects.forEach((p) => { delete p.aiIot; });

  const s = saved.settings;
  if (!s.whatsapp) s.whatsapp = s.phone || '+91 9597693310';
  saved.chatbot = saved.chatbot || defaults.chatbotSettings();
  saved.chatKnowledge = saved.chatKnowledge || defaults.chatKnowledge();
}

/* Version 4: the founding team (only when no team members exist yet) and the
   founder and CEO chatbot answers (only if they still say the details were not added). */
function migrateToV4(saved) {
  const seedTeam = require('./seed-team');
  if (!saved.team.length) saved.team = seedTeam();
  for (const k of saved.chatKnowledge || []) {
    if (k.topic === 'Founder' && /have not been added/.test(k.answer)) { k.answer = seedTeam.FOUNDER_ANSWER; k.showContact = false; }
    if (k.topic === 'CEO' && /have not been added/.test(k.answer)) { k.answer = seedTeam.CEO_ANSWER; k.showContact = true; }
  }
}

const PROJECT_DEFAULTS = {
  slug: '', status: 'developed', featured: false, published: true, techCategory: '', summary: '', problem: '',
  objectives: [], overview: '', features: [], preview: '', illustration: '', image: '', screenshots: [], tags: [], link: '', keywords: [],
};

const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70) || 'project';
function uniqueSlug(base, projects, selfId) {
  let slug = slugify(base);
  let n = 2;
  while (projects.some((p) => p.slug === slug && p.id !== selfId)) slug = `${slugify(base)}-${n++}`;
  return slug;
}

function loadContent() {
  const base = defaults();
  const saved = store.read('content');
  if (!saved) {
    base.team = require('./seed-team')();
    store.write('content', base);
    return base;
  }
  const original = JSON.stringify(saved);
  // Add any keys introduced in newer versions without touching saved values.
  for (const key of Object.keys(base)) {
    if (saved[key] === undefined) saved[key] = key === 'version' ? 1 : base[key];
  }
  for (const key of Object.keys(base.settings)) {
    if (saved.settings[key] === undefined) saved.settings[key] = '';
  }
  if (saved.version < 2) {
    migrateToV2(saved);
    saved.version = 2;
  }
  if (saved.version < 3) {
    migrateToV3(saved);
    saved.version = 3;
  }
  if (saved.version < 4) {
    migrateToV4(saved);
    saved.version = 4;
  }
  saved.projects = saved.projects.map((p) => ({ ...PROJECT_DEFAULTS, ...p }));
  saved.team = saved.team.map((m) => ({ linkedin: '', instagram: '', github: '', ...m }));
  saved.projects.forEach((p) => { if (!p.slug) p.slug = uniqueSlug(p.title, saved.projects, p.id); });
  saved.chatbot = { ...defaults.chatbotSettings(), ...(saved.chatbot || {}) };
  // Save only when something was added, so loading never counts as a change.
  if (JSON.stringify(saved) !== original) store.write('content', saved);
  return saved;
}

let content = null; // loaded once storage is ready (see "startup" below)
const saveContent = () => store.write('content', content);

/* ------------------------------------------------------------- validation */

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; this.expose = true; }
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UPLOAD_RE = /^\/uploads\/[a-f0-9]{32}\.(jpg|png|webp)$/;

function cleanUrl(value, label) {
  const s = str(value, 500);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
  } catch (_) { /* fall through */ }
  throw new HttpError(400, `${label} must be a full web address starting with https://`);
}

const SCHEMAS = {
  projects: {
    title: { label: 'Project name', max: 120, required: true },
    category: { label: 'Category', type: 'enum', values: ['software', 'hardware', 'both'], required: true },
    slug: { label: 'Page address', max: 70 },
    status: { label: 'Status', type: 'enum', values: ['developed', 'in-development', 'prototype'], required: true },
    featured: { label: 'Featured', type: 'bool' },
    published: { label: 'Published', type: 'bool' },
    techCategory: { label: 'Technology category', max: 200 },
    summary: { label: 'Short introduction', max: 400 },
    problem: { label: 'Problem statement', max: 2000 },
    objectives: { label: 'Objectives', type: 'list', maxItems: 20, itemMax: 200 },
    overview: { label: 'Project description', max: 4000 },
    features: { label: 'Features', type: 'list', maxItems: 30, itemMax: 200 },
    preview: { label: 'Preview caption', max: 300 },
    illustration: { label: 'Illustration', type: 'enum', values: ['', 'roadside', 'agri', 'mill', 'solar', 'curtain', 'curtain-basic', 'mesh', 'software', 'hardware'] },
    image: { label: 'Cover image', type: 'image' },
    screenshots: { label: 'Screenshots', type: 'gallery', maxItems: 12 },
    tags: { label: 'Technologies used', type: 'tags' },
    link: { label: 'Demo or project link', type: 'url' },
    keywords: { label: 'Chatbot keywords', type: 'tags', maxItems: 20, itemMax: 60 },
  },
  chatKnowledge: {
    topic: { label: 'Topic', max: 120, required: true },
    keywords: { label: 'Keywords', type: 'tags', maxItems: 25, itemMax: 60, required: true },
    answer: { label: 'Answer', max: 1500, required: true },
    showContact: { label: 'Show contact buttons', type: 'bool' },
    link: { label: 'Link', type: 'pathOrUrl' },
  },
  team: {
    name: { label: 'Name', max: 100, required: true },
    role: { label: 'Role', max: 100 },
    bio: { label: 'Short bio', max: 600 },
    photo: { label: 'Photo', type: 'image' },
    linkedin: { label: 'LinkedIn link', type: 'url' },
    instagram: { label: 'Instagram link', type: 'url' },
    github: { label: 'GitHub link', type: 'url' },
  },
  softwareServices: {
    title: { label: 'Service name', max: 100, required: true },
    description: { label: 'Description', max: 400 },
  },
  hardwareServices: {
    title: { label: 'Service name', max: 100, required: true },
    description: { label: 'Description', max: 400 },
  },
  faqs: {
    question: { label: 'Question', max: 200, required: true },
    answer: { label: 'Answer', max: 1000, required: true },
  },
};

function clean(schema, body) {
  const out = {};
  for (const [key, f] of Object.entries(schema)) {
    const raw = body ? body[key] : undefined;
    let v;
    switch (f.type) {
      case 'enum':
        v = f.values.includes(raw) ? raw : '';
        break;
      case 'tags': {
        const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
        v = list.map((t) => str(t, f.itemMax || 40)).filter(Boolean).slice(0, f.maxItems || 12);
        break;
      }
      case 'gallery': {
        const list = Array.isArray(raw) ? raw : [];
        v = list.map((t) => str(t, 200)).filter(Boolean).slice(0, f.maxItems || 12);
        if (v.some((x) => !UPLOAD_RE.test(x))) throw new HttpError(400, `${f.label} contains an invalid image.`);
        break;
      }
      case 'list': {
        const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split('\n') : [];
        v = list.map((t) => str(t, f.itemMax || 200)).filter(Boolean).slice(0, f.maxItems || 30);
        break;
      }
      case 'bool':
        v = raw === true;
        break;
      case 'url':
        v = cleanUrl(raw, f.label);
        break;
      case 'pathOrUrl':
        v = str(raw, 300);
        if (v && !/^\/[A-Za-z0-9._~/?#=&%-]*$/.test(v)) v = cleanUrl(v, f.label);
        break;
      case 'image':
        v = str(raw, 200);
        if (v && !UPLOAD_RE.test(v)) throw new HttpError(400, `${f.label} is not a valid uploaded image.`);
        break;
      default:
        v = str(raw, f.max || 500);
    }
    if (f.required && (!v || (Array.isArray(v) && !v.length))) throw new HttpError(400, `${f.label} is required.`);
    out[key] = v;
  }
  return out;
}

/* ------------------------------------------------------------- utilities */

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

/* Returns an async check: true while key is under max hits per windowMs.
   Counts are kept in Redis when it is connected, so they apply across all server instances. */
function rateLimiter(name, max, windowMs) {
  return async (key) => (await store.hit(name + ':' + key, windowMs)) <= max;
}

const loginLimiter = rateLimiter('login', 10, 15 * 60 * 1000);
const messageLimiter = rateLimiter('msg', 6, 10 * 60 * 1000);

/* --------------------------------------------------------------- sessions */

/* Sessions are signed tokens kept only in the admin's cookie, so they work on
   serverless hosts with many instances. The signing key is stored with the site
   data; it is replaced when the password changes, which signs out every session. */
function sessionSecret() {
  let secret = store.read('secret');
  if (!secret || !secret.key) {
    secret = { key: crypto.randomBytes(32).toString('hex') };
    store.write('secret', secret);
  }
  return secret.key;
}

function rotateSessionSecret() {
  store.write('secret', { key: crypto.randomBytes(32).toString('hex') });
}

const sign = (data) => crypto.createHmac('sha256', sessionSecret()).update(data).digest('base64url');

function createSession(username) {
  const data = Buffer.from(JSON.stringify({ u: username, e: Date.now() + SESSION_TTL_MS })).toString('base64url');
  return data + '.' + sign(data);
}

function getSession(req) {
  const token = parseCookies(req).vx_session;
  if (!token || token.length > 1000) return null;
  const [data, mac] = token.split('.');
  if (!data || !mac) return null;
  const expected = Buffer.from(sign(data));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  let s;
  try { s = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); } catch (_) { return null; }
  if (!s || typeof s.e !== 'number' || s.e < Date.now()) return null;
  const admin = store.read('admin');
  if (!admin || admin.username !== s.u) return null;
  return { token, username: s.u, expires: s.e };
}

function sessionCookie(req, token, maxAgeSec) {
  const secure = IS_PROD || req.secure ? '; Secure' : '';
  return `vx_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${secure}`;
}

/* Every admin request must carry the session cookie, and every change must
   also carry a custom header. Browsers do not let other websites add custom
   headers, so this blocks cross-site request forgery. */
function requireAdmin(req, res, next) {
  const s = getSession(req);
  if (!s) return res.status(401).json({ error: 'Please sign in.' });
  if (req.method !== 'GET' && req.get('X-Requested-With') !== ADMIN_HEADER) {
    return res.status(403).json({ error: 'Request blocked.' });
  }
  if (req.method !== 'GET' && !store.persistent) {
    return res.status(503).json({ error: STORAGE_MISSING });
  }
  req.adminSession = s;
  next();
}

const STORAGE_MISSING = 'Changes cannot be saved because no storage is connected. In Vercel, open your project > Storage, add Upstash for Redis, connect it to this project and redeploy.';

function requireHeader(req, res, next) {
  if (req.get('X-Requested-With') !== ADMIN_HEADER) return res.status(403).json({ error: 'Request blocked.' });
  next();
}

/* ------------------------------------------------------------------- app */

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY || process.env.VERCEL) app.set('trust proxy', 1);

/* ---------- startup ---------- */

/* When no admin account is saved yet, create it from the ADMIN_USERNAME and
   ADMIN_PASSWORD environment variables (set them in Vercel > Settings >
   Environment Variables). No password is kept in the code. */
async function ensureAdmin() {
  if (store.read('admin')) return;
  const username = (process.env.ADMIN_USERNAME || '').trim();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!username || !password) return;
  const passwordHash = await hashPassword(password);
  store.write('admin', { username, passwordHash, updatedAt: new Date().toISOString() });
  console.log(`Admin account "${username}" created.`);
}

const ready = (async () => {
  await store.init();
  content = loadContent();
  await ensureAdmin();
  sessionSecret();
  await store.flush();
})();
ready.catch((err) => console.error('Could not load site data:', err));

/* Before each request: wait for startup, pick up changes saved by other server
   instances, and make sure every save has finished before the response is sent. */
app.use(async (req, res, next) => {
  try {
    await ready;
    if (await store.refresh()) content = loadContent();
  } catch (err) {
    return next(err);
  }
  for (const method of ['json', 'send', 'sendStatus', 'redirect']) {
    const original = res[method].bind(res);
    res[method] = (...args) => {
      store.flush().then(() => original(...args), (err) => {
        console.error('Save failed:', err.message);
        if (!res.headersSent) res.status(500).json({ error: 'Your change could not be saved. Please try again.' });
      });
      return res;
    };
  }
  next();
});

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      "font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; " +
      "frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  next();
});

const smallJson = express.json({ limit: '50kb' });

/* ---------- public API ---------- */

/* What visitors may see: unpublished projects and the chatbot's knowledge base stay private. */
function publicContent() {
  const { chatKnowledge, chatbot, ...rest } = content;
  return {
    ...rest,
    projects: content.projects.filter((p) => p.published !== false),
    chatbot: { name: chatbot.name, welcome: chatbot.welcome, suggestions: chatbot.suggestions, enabled: chatbot.enabled },
  };
}

app.get('/api/site', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.json(publicContent());
});

/* ---------- chatbot ---------- */

const chatLimiter = rateLimiter('chat', 30, 5 * 60 * 1000);

app.post('/api/chat', smallJson, async (req, res, next) => {
  try {
    if (!content.chatbot.enabled) return res.status(503).json({ error: 'The assistant is not available right now.' });
    if (!(await chatLimiter(req.ip))) return res.status(429).json({ error: 'Too many messages. Please wait a few minutes and try again.' });
    const message = str(req.body && req.body.message, 500);
    if (!message) return res.status(400).json({ error: 'Please type a question.' });
    const history = Array.isArray(req.body.history) ? req.body.history.slice(-6) : [];
    res.json(await chatbot.answer(publicContent(), content.chatKnowledge, message, history));
  } catch (err) { next(err); }
});

const MESSAGE_FIELDS = {
  contact: ['topic', 'subject'],
  booking: ['category', 'service', 'organisation', 'budget', 'timeline', 'date'],
  internship: ['area', 'college', 'course', 'year', 'mode', 'resume'],
};
const INTERNSHIP_AREAS = ['Web Development', 'Artificial Intelligence', 'Machine Learning', 'Python Development'];

/*
 * Optional Google Sheets copy of internship applications.
 * Set SHEETS_WEBHOOK_URL to the URL of a Google Apps Script web app (see README).
 * The request is made by the server, so the URL is never shown to visitors.
 */
async function sendToSheets(msg) {
  const url = process.env.SHEETS_WEBHOOK_URL;
  if (!url) return null;
  const payload = {
    submittedAt: msg.createdAt,
    name: msg.name,
    email: msg.email,
    phone: msg.phone,
    ...msg.fields,
    message: msg.message,
    secret: process.env.SHEETS_WEBHOOK_SECRET || '',
  };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return 'sent';
  } catch (err) {
    console.error('Could not copy internship application to Google Sheets:', err.message);
    return 'failed';
  }
}

app.post('/api/messages', smallJson, async (req, res, next) => {
  try {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true }); // hidden field that only bots fill in
  if (!store.persistent) return res.status(503).json({ error: 'Messages cannot be sent right now. Please email or WhatsApp us instead.' });
  if (!(await messageLimiter(req.ip))) {
    return res.status(429).json({ error: 'Too many messages sent. Please try again in a few minutes.' });
  }
  const type = Object.prototype.hasOwnProperty.call(MESSAGE_FIELDS, b.type) ? b.type : 'contact';
  const msg = {
    id: crypto.randomUUID(),
    type,
    createdAt: new Date().toISOString(),
    read: false,
    name: str(b.name, 120),
    email: str(b.email, 200),
    phone: str(b.phone, 40),
    message: str(b.message, 5000),
    fields: {},
  };
  for (const key of MESSAGE_FIELDS[type]) {
    const v = str(b[key], 200);
    if (v) msg.fields[key] = v;
  }
  if (!msg.name) return res.status(400).json({ error: 'Please enter your name.' });
  if (!EMAIL_RE.test(msg.email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (!msg.message) return res.status(400).json({ error: 'Please write a message.' });
  if (type === 'internship') {
    if (!msg.phone) return res.status(400).json({ error: 'Please enter your phone number.' });
    if (!INTERNSHIP_AREAS.includes(msg.fields.area)) return res.status(400).json({ error: 'Please choose an internship area.' });
    if (!msg.fields.college) return res.status(400).json({ error: 'Please enter your college or institution.' });
    if (msg.fields.resume) msg.fields.resume = cleanUrl(msg.fields.resume, 'Resume link');
  }

  const messages = store.read('messages', []);
  messages.unshift(msg);
  store.write('messages', messages.slice(0, 2000));
  res.json({ ok: true });

  // Copy internship applications to Google Sheets after replying, so the applicant never waits on it.
  if (type === 'internship' && process.env.SHEETS_WEBHOOK_URL) {
    const result = await sendToSheets(msg);
    const all = store.read('messages', []);
    const saved = all.find((m) => m.id === msg.id);
    if (saved) { saved.sheets = result; store.write('messages', all); }
  }
  } catch (err) { next(err); }
});

/* ---------- authentication ---------- */

app.post('/api/auth/login', smallJson, requireHeader, async (req, res, next) => {
  try {
    if (!(await loginLimiter(req.ip))) {
      return res.status(429).json({ error: 'Too many sign-in attempts. Please wait 15 minutes and try again.' });
    }
    const admin = store.read('admin');
    if (!admin) {
      return res.status(503).json({ error: 'No admin account exists yet. Set ADMIN_USERNAME and ADMIN_PASSWORD in the hosting settings and redeploy, or run "npm run create-admin".' });
    }
    const username = str(req.body && req.body.username, 100);
    const password = typeof (req.body && req.body.password) === 'string' ? req.body.password : '';
    const passwordOk = await verifyPassword(password, admin.passwordHash);
    if (!passwordOk || username !== admin.username) {
      return res.status(401).json({ error: 'Incorrect username or password.' });
    }
    const token = createSession(admin.username);
    res.setHeader('Set-Cookie', sessionCookie(req, token, SESSION_TTL_MS / 1000));
    res.json({ ok: true, username: admin.username });
  } catch (err) { next(err); }
});

app.post('/api/auth/logout', requireHeader, (req, res) => {
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const s = getSession(req);
  if (!s) return res.status(401).json({ error: 'Please sign in.' });
  res.json({ username: s.username, storage: store.MODE, warning: store.persistent ? '' : STORAGE_MISSING });
});

app.post('/api/auth/password', requireAdmin, smallJson, async (req, res, next) => {
  try {
    const admin = store.read('admin');
    const current = String((req.body && req.body.current) || '');
    const next_ = String((req.body && req.body.next) || '');
    if (!admin || !(await verifyPassword(current, admin.passwordHash))) {
      return res.status(400).json({ error: 'Your current password is not correct.' });
    }
    if (next_.length < 8) return res.status(400).json({ error: 'The new password must be at least 8 characters.' });
    admin.passwordHash = await hashPassword(next_);
    admin.updatedAt = new Date().toISOString();
    store.write('admin', admin);
    // Sign out every other session, and keep this one signed in.
    rotateSessionSecret();
    res.setHeader('Set-Cookie', sessionCookie(req, createSession(admin.username), SESSION_TTL_MS / 1000));
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/* ---------- admin: content ---------- */

app.put('/api/admin/settings', requireAdmin, smallJson, (req, res) => {
  const b = req.body || {};
  const email = str(b.email, 200);
  if (email && !EMAIL_RE.test(email)) throw new HttpError(400, 'Email address is not valid.');
  content.settings = {
    email,
    phone: str(b.phone, 40),
    address: str(b.address, 300),
    hours: str(b.hours, 120),
    linkedin: cleanUrl(b.linkedin, 'LinkedIn link'),
    github: cleanUrl(b.github, 'GitHub link'),
    instagram: cleanUrl(b.instagram, 'Instagram link'),
    whatsapp: str(b.whatsapp, 40),
    logo: str(b.logo, 200),
    heroImage: str(b.heroImage, 200),
  };
  for (const key of ['logo', 'heroImage']) {
    if (content.settings[key] && !UPLOAD_RE.test(content.settings[key])) throw new HttpError(400, 'Invalid uploaded image.');
  }
  if (content.settings.whatsapp && content.settings.whatsapp.replace(/\D/g, '').length < 8) throw new HttpError(400, 'WhatsApp number must include the country code, for example +91 9597693310.');
  saveContent();
  cleanupUploads();
  res.json(content.settings);
});

app.put('/api/admin/text', requireAdmin, smallJson, (req, res) => {
  const input = (req.body && req.body.text) || {};
  if (typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'Invalid text data.');
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (!/^[a-z0-9.-]{1,80}$/i.test(key)) continue;
    const v = str(value, 3000);
    if (v) out[key] = v;
  }
  content.text = out;
  saveContent();
  res.json(content.text);
});

app.put('/api/admin/lists', requireAdmin, smallJson, (req, res) => {
  const b = req.body || {};
  const toList = (v) => (Array.isArray(v) ? v : []).map((s) => str(s, 40)).filter(Boolean).slice(0, 40);
  content.softwareTech = toList(b.softwareTech);
  content.hardwareTech = toList(b.hardwareTech);
  saveContent();
  res.json({ softwareTech: content.softwareTech, hardwareTech: content.hardwareTech });
});

app.get('/api/admin/content', requireAdmin, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ...content, aiEnabled: chatbot.aiEnabled() });
});

app.put('/api/admin/chatbot', requireAdmin, smallJson, (req, res) => {
  const b = req.body || {};
  const welcome = str(b.welcome, 600);
  if (!welcome) throw new HttpError(400, 'The welcome message cannot be empty.');
  content.chatbot = {
    name: str(b.name, 60) || 'VEYONIX AI ASSISTANT',
    welcome,
    suggestions: (Array.isArray(b.suggestions) ? b.suggestions : []).map((x) => str(x, 80)).filter(Boolean).slice(0, 6),
    enabled: b.enabled !== false,
  };
  saveContent();
  res.json(content.chatbot);
});

function collection(req) {
  const name = req.params.col;
  if (!Object.prototype.hasOwnProperty.call(SCHEMAS, name)) throw new HttpError(404, 'Unknown section.');
  return name;
}

app.post('/api/admin/c/:col', requireAdmin, smallJson, (req, res) => {
  const col = collection(req);
  const item = { id: crypto.randomUUID(), ...clean(SCHEMAS[col], req.body) };
  if (col === 'projects') item.slug = uniqueSlug(item.slug || item.title, content.projects, item.id);
  if (col === 'projects') content[col].unshift(item); // newest project first
  else content[col].push(item);
  saveContent();
  res.status(201).json(item);
});

app.put('/api/admin/c/:col/order', requireAdmin, smallJson, (req, res) => {
  const col = collection(req);
  const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids : [];
  const current = content[col];
  if (ids.length !== current.length || !current.every((i) => ids.includes(i.id))) {
    throw new HttpError(400, 'The order could not be saved. Reload the page and try again.');
  }
  content[col] = ids.map((id) => current.find((i) => i.id === id));
  saveContent();
  res.json(content[col]);
});

app.put('/api/admin/c/:col/:id', requireAdmin, smallJson, (req, res) => {
  const col = collection(req);
  const idx = content[col].findIndex((i) => i.id === req.params.id);
  if (idx === -1) throw new HttpError(404, 'This item no longer exists. Reload the page.');
  const updated = { id: req.params.id, ...clean(SCHEMAS[col], req.body) };
  if (col === 'projects') updated.slug = uniqueSlug(updated.slug || content[col][idx].slug || updated.title, content.projects, updated.id);
  content[col][idx] = updated;
  saveContent();
  cleanupUploads();
  res.json(content[col][idx]);
});

app.delete('/api/admin/c/:col/:id', requireAdmin, (req, res) => {
  const col = collection(req);
  const before = content[col].length;
  content[col] = content[col].filter((i) => i.id !== req.params.id);
  if (content[col].length === before) throw new HttpError(404, 'This item no longer exists. Reload the page.');
  saveContent();
  cleanupUploads();
  res.json({ ok: true });
});

/* ---------- admin: image upload ---------- */

// Vercel accepts request bodies up to 4.5 MB, and the image is sent as base64 (about 4/3 larger).
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

function imageType(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

app.post('/api/admin/upload', requireAdmin, express.json({ limit: '5mb' }), (req, res) => {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec((req.body && req.body.dataUrl) || '');
  if (!match) throw new HttpError(400, 'Please upload a JPG, PNG or WebP image.');
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > MAX_IMAGE_BYTES) throw new HttpError(400, 'Image is larger than 3 MB. Please choose a smaller image.');
  const ext = imageType(buf);
  if (!ext) throw new HttpError(400, 'This file is not a valid JPG, PNG or WebP image.');
  const name = crypto.randomBytes(16).toString('hex') + '.' + ext;
  store.writeUpload(name, buf);
  res.status(201).json({ url: '/uploads/' + name });
});

/* Remove uploaded images that are no longer used anywhere.
   Files newer than one hour are kept, in case a form is still being filled in. */
async function cleanupUploads() {
  try {
    const used = JSON.stringify(content);
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const { name, mtimeMs } of await store.listUploads()) {
      if (used.includes('/uploads/' + name)) continue;
      if (mtimeMs < cutoff) await store.deleteUpload(name);
    }
  } catch (err) {
    console.error('Upload cleanup failed:', err.message);
  }
}

/* ---------- admin: messages ---------- */

app.get('/api/admin/messages', requireAdmin, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(store.read('messages', []));
});

app.patch('/api/admin/messages/:id', requireAdmin, smallJson, (req, res) => {
  const messages = store.read('messages', []);
  const msg = messages.find((m) => m.id === req.params.id);
  if (!msg) throw new HttpError(404, 'Message not found.');
  msg.read = Boolean(req.body && req.body.read);
  store.write('messages', messages);
  res.json(msg);
});

app.delete('/api/admin/messages/:id', requireAdmin, (req, res) => {
  const messages = store.read('messages', []);
  const rest = messages.filter((m) => m.id !== req.params.id);
  if (rest.length === messages.length) throw new HttpError(404, 'Message not found.');
  store.write('messages', rest);
  res.json({ ok: true });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

/* ---------- static files ---------- */

// The Software and Hardware pages were combined into one Services page.
app.get(['/software', '/software.html'], (req, res) => res.redirect(301, '/services.html#software'));
app.get(['/hardware', '/hardware.html'], (req, res) => res.redirect(301, '/services.html#hardware'));

const SITE_URL = (process.env.SITE_URL || 'https://veyonixtechnologies.in').replace(/\/$/, '');
app.get('/sitemap.xml', (req, res) => {
  const pages = ['/', '/about.html', '/projects.html', '/services.html', '/internship.html', '/contact.html', '/book.html', '/privacy.html', '/terms.html'];
  const projects = content.projects.filter((p) => p.published !== false).map((p) => '/project.html?p=' + encodeURIComponent(p.slug));
  const esc = (u) => u.replace(/&/g, '&amp;');
  const urls = pages.concat(projects).map((u) => '  <url><loc>' + esc(SITE_URL + u) + '</loc></url>');
  res.type('application/xml').send(
    ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n')
  );
});

if (store.MODE === 'file') {
  app.use('/uploads', express.static(store.UPLOAD_DIR, { maxAge: '30d', immutable: true, fallthrough: false }));
} else {
  const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
  app.get('/uploads/:name', async (req, res, next) => {
    try {
      const m = /^[a-f0-9]{32}\.(jpg|png|webp)$/.exec(req.params.name);
      const buf = m && (await store.readUpload(req.params.name));
      if (!buf) return res.status(404).json({ error: 'Not found.' });
      res.setHeader('Content-Type', TYPES[m[1]]);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(buf);
    } catch (err) { next(err); }
  });
}

app.use('/admin', (req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

app.use((req, res) => res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html')));

/* ---------- errors ---------- */

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  const message = status === 413
    ? 'That upload is too large.'
    : status < 500 && err.expose ? err.message : 'Something went wrong on the server. Please try again.';
  if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return res.status(status).json({ error: message });
  res.status(status).send(message);
});

module.exports = { app, ready };

// On Vercel the app is loaded by api/index.js; elsewhere it starts its own web server.
if (require.main !== module) return;

const server = app.listen(PORT, () => {
  console.log(`Veyonix website running at http://localhost:${PORT}`);
  console.log(`Admin panel: http://localhost:${PORT}/admin`);
  ready.then(() => {
    if (!store.read('admin')) console.log('No admin account yet. Set ADMIN_USERNAME and ADMIN_PASSWORD, or run "npm run create-admin".');
  }, () => {});
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. The website may already be running in another window.`);
    console.error('Close that window, or start on another port, for example in PowerShell:  $env:PORT=3001; npm start');
  } else {
    console.error('Could not start the server:', err.message);
  }
  process.exit(1);
});
