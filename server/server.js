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
const mailer = require('./mailer');
const notify = require('./notify');
const telegram = require('./telegram');
const sheets = require('./sheets');
const excel = require('./excel');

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

/* Version 5: visitor accounts. The internship answer now explains that applicants
   sign in first (only if it still has the original wording), and a "Booking a
   service" answer is added if there is none. */
const V4_INTERNSHIP_ANSWER = 'Yes, we offer internships in Web Development, Artificial Intelligence, Machine Learning and Python Development. You can apply on our Internship page, and our team will review your application and contact you.';
function migrateToV5(saved) {
  const fresh = defaults.chatKnowledge();
  const list = saved.chatKnowledge || (saved.chatKnowledge = []);
  const intern = list.find((k) => k.topic === 'Internships');
  const freshIntern = fresh.find((k) => k.topic === 'Internships');
  if (intern && intern.answer === V4_INTERNSHIP_ANSWER) intern.answer = freshIntern.answer;
  if (!list.some((k) => k.topic === 'Booking a service')) list.push(fresh.find((k) => k.topic === 'Booking a service'));
}

/* Version 6: the photos of Dhatcina Navaneeth and Boobesh were the wrong way
   round, so they are swapped once. */
function migrateToV6(saved) {
  const find = (re) => (saved.team || []).find((m) => re.test(m.name || ''));
  const a = find(/dhatcina/i);
  const b = find(/boobesh/i);
  if (a && b) [a.photo, b.photo] = [b.photo, a.photo];
}

/* Version 7: open internship and booking forms without visitor sign-in. */
function migrateToV7(saved) {
  const fresh = defaults.chatKnowledge();
  const list = saved.chatKnowledge || (saved.chatKnowledge = []);
  for (const topic of ['Internships', 'Booking a service']) {
    const item = list.find((k) => k.topic === topic);
    const next = fresh.find((k) => k.topic === topic);
    if (item && next && /account|sign in/i.test(item.answer || '')) item.answer = next.answer;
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
  if (saved.version < 5) {
    migrateToV5(saved);
    saved.version = 5;
  }
  if (saved.version < 6) {
    migrateToV6(saved);
    saved.version = 6;
  }
  if (saved.version < 7) {
    migrateToV7(saved);
    saved.version = 7;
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
function secrets() {
  let secret = store.read('secret') || {};
  let changed = false;
  if (!secret.key) { secret.key = crypto.randomBytes(32).toString('hex'); changed = true; }
  // Visitor accounts use their own key, so changing the admin password never signs visitors out.
  if (!secret.userKey) { secret.userKey = crypto.randomBytes(32).toString('hex'); changed = true; }
  if (changed) store.write('secret', secret);
  return secret;
}
const sessionSecret = () => secrets().key;

function rotateSessionSecret() {
  store.write('secret', { ...secrets(), key: crypto.randomBytes(32).toString('hex') });
}

const sign = (data) => crypto.createHmac('sha256', sessionSecret()).update(data).digest('base64url');
const signUser = (data) => crypto.createHmac('sha256', secrets().userKey).update(data).digest('base64url');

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

/* ---------- visitor accounts ---------- */

/* Visitors sign in to apply for an internship or book a service. Like admin
   sessions, visitor sessions are signed tokens kept in a cookie. Each account has
   a tokenVersion: changing or resetting the password increases it, which signs
   out every other device. */
const USER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // stay signed in for 30 days
const USER_HEADER = 'veyonix';

function createUserSession(user) {
  const data = Buffer.from(JSON.stringify({ i: user.id, v: user.tokenVersion || 0, e: Date.now() + USER_SESSION_TTL_MS })).toString('base64url');
  return data + '.' + signUser(data);
}

function userCookie(req, token, maxAgeSec) {
  const secure = IS_PROD || req.secure ? '; Secure' : '';
  return `vx_user=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${secure}`;
}

/* Returns the signed-in visitor's account, or null. Loads the accounts list when needed. */
async function getUser(req) {
  const token = parseCookies(req).vx_user;
  if (!token || token.length > 1000) return null;
  const [data, mac] = token.split('.');
  if (!data || !mac) return null;
  const expected = Buffer.from(signUser(data));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  let s;
  try { s = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); } catch (_) { return null; }
  if (!s || typeof s.e !== 'number' || s.e < Date.now()) return null;
  await store.ensure('users');
  const user = store.read('users', []).find((u) => u.id === s.i);
  if (!user || (user.tokenVersion || 0) !== s.v) return null;
  return user;
}

/* Every visitor change must carry a custom header (blocks cross-site requests). */
function requireUserHeader(req, res, next) {
  if (req.get('X-Requested-With') !== USER_HEADER) return res.status(403).json({ error: 'Request blocked. Please refresh the page and try again.' });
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
  const username = (process.env.ADMIN_USERNAME || 'admin@1').trim();
  const password = process.env.ADMIN_PASSWORD || 'admin@1234';
  if (!username || !password) return;
  const passwordHash = await hashPassword(password);
  store.write('admin', { username, passwordHash, updatedAt: new Date().toISOString() });
  console.log(`Admin account "${username}" created.`);
}

async function initSite() {
  await store.init();
  content = loadContent();
  await ensureAdmin();
  secrets();
  await store.flush();
}

let readyPromise = null;
function ensureReady() {
  if (!readyPromise) {
    readyPromise = initSite().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

const ready = ensureReady();
ready.catch((err) => console.error('Could not load site data:', err));

/* Before each request: wait for startup, pick up changes saved by other server
   instances, and make sure every save has finished before the response is sent. */
app.use(async (req, res, next) => {
  try {
    await ensureReady();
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
  const { chatKnowledge, chatbot, settings, ...rest } = content;
  const { notifyEmail, notifyWebhookUrl, notifyWhatsappRecipients, ...publicSettings } = settings || {};
  return {
    ...rest,
    settings: publicSettings,
    projects: content.projects.filter((p) => p.published !== false),
    chatbot: { name: chatbot.name, welcome: chatbot.welcome, suggestions: chatbot.suggestions, enabled: chatbot.enabled },
  };
}

app.get('/api/site', (req, res) => {
  /* Served from the hosting edge cache for up to 15 seconds, then refreshed in the
     background, so pages load instantly and admin changes appear within seconds. */
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=15, stale-while-revalidate=300');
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
  booking: ['category', 'service', 'organisation', 'timeline', 'date'],
  internship: ['area', 'college', 'course', 'year', 'mode', 'resume'],
};
const INTERNSHIP_AREAS = ['Web Development', 'Artificial Intelligence', 'Machine Learning', 'Python Development'];

/*
 * Optional Google Sheets copy of every internship application, booking and
 * contact message. Set SHEETS_WEBHOOK_URL to the URL of the Google Apps Script
 * web app in scripts/google-sheets.gs (see README). The request is made by the
 * server, so the URL is never shown to visitors.
 * Each form type goes to its own tab, and each row is sent as [column, value]
 * pairs, so the sheet script adds any new column by itself.
 */
const SHEET_TABS = { internship: 'Internship applications', booking: 'Service bookings', contact: 'Contact messages' };
const SHEET_COLUMNS = {
  internship: [['area', 'Internship area'], ['college', 'College'], ['course', 'Course'], ['year', 'Year of study'], ['mode', 'Preferred mode'], ['resume', 'Portfolio link']],
  booking: [['category', 'Category'], ['service', 'Service'], ['organisation', 'Organisation'], ['timeline', 'Timeline'], ['date', 'Preferred date']],
  contact: [['topic', 'Topic'], ['subject', 'Subject']],
};
const MESSAGE_LABEL = { internship: 'About the applicant', booking: 'Project details', contact: 'Message' };

function redactSecret(text, secret) {
  const s = String(text || '');
  return secret ? s.split(secret).join('[REDACTED]') : s;
}

async function sendToSheets(msg, siteUrl) {
  const url = (process.env.SHEETS_WEBHOOK_URL || '').trim();
  if (!url) return null;
  const secret = (process.env.SHEETS_WEBHOOK_SECRET || '').trim();
  if (!secret) {
    console.warn('SHEETS_WEBHOOK_SECRET is not set; Google Sheets webhook may reject the request.');
  }
  const f = msg.fields || {};
  const files = (msg.attachments || []).map((a) => `${a.name} (${siteUrl}/api/admin/attachments/${a.id})`).join('\n');
  const row = [
    ['Submitted (IST)', new Date(msg.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })],
    ['Reference', msg.id],
    ['Name', msg.name],
    ['Email', msg.email],
    ['Phone', msg.phone],
    ...SHEET_COLUMNS[msg.type].map(([k, label]) => [label, f[k] || '']),
    [MESSAGE_LABEL[msg.type], msg.message],
  ];
  if (msg.type !== 'contact') row.push(['Attached files (open after signing in to the admin panel)', files]);
  const payload = {
    secret,
    applicationId: msg.id,
    type: msg.type,
    sheet: SHEET_TABS[msg.type],
    row,
  };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    if (!res.ok) {
      const preview = redactSecret(text.replace(/\s+/g, ' ').trim().slice(0, 160), secret);
      throw new Error(`HTTP ${res.status}${preview ? ': ' + preview : ''}`);
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      const preview = redactSecret(text.replace(/\s+/g, ' ').trim().slice(0, 160), secret);
      throw new Error(`Expected JSON response (HTTP ${res.status}), got: ${preview || '(empty body)'}`);
    }
    if (!data || data.ok !== true) {
      const detail = data && (data.error || data.message)
        ? redactSecret(String(data.error || data.message), secret)
        : 'response JSON did not contain ok: true';
      throw new Error(`Google Sheets webhook rejected request: ${detail}`);
    }
    return 'sent';
  } catch (err) {
    console.error('Could not copy the ' + msg.type + ' form to Google Sheets:', redactSecret(err && err.message ? err.message : err, secret));
    return 'failed';
  }
}

/* Statuses the team can set in the admin panel. Applicants see them in their account. */
const STATUSES = {
  internship: { received: 'Received', reviewing: 'Under review', shortlisted: 'Shortlisted', selected: 'Selected', rejected: 'Not selected' },
  booking: { received: 'Received', contacted: 'Contacted', 'in-progress': 'In progress', completed: 'Completed', declined: 'Declined' },
};
const OPEN_BOOKING_LIMIT = 5;
const phoneDigits = (s) => String(s || '').replace(/\D/g, '').slice(-10);
const validPhone = (s) => { const d = String(s || '').replace(/\D/g, ''); return d.length >= 10 && d.length <= 15 && /^[0-9+()\- ]+$/.test(String(s)); };

app.post('/api/messages', smallJson, async (req, res, next) => {
  try {
    const b = req.body || {};
    if (b.website) return res.json({ ok: true }); // hidden field that only bots fill in
    if (!store.persistent) return res.status(503).json({ error: 'Messages cannot be sent right now. Please email or WhatsApp us instead.' });
    const type = Object.prototype.hasOwnProperty.call(MESSAGE_FIELDS, b.type) ? b.type : 'contact';

    if (type !== 'contact' && req.get('X-Requested-With') !== USER_HEADER) {
      return res.status(403).json({ error: 'Request blocked. Please refresh the page and try again.' });
    }
    if (!(await messageLimiter(req.ip))) {
      return res.status(429).json({ error: 'Too many messages sent. Please try again in a few minutes.' });
    }

    const msg = {
      id: crypto.randomUUID(),
      type,
      createdAt: new Date().toISOString(),
      read: false,
      name: str(b.name, 120),
      email: str(b.email, 200).toLowerCase(),
      phone: str(b.phone, 40),
      message: str(b.message, 5000),
      fields: {},
    };
    if (type !== 'contact') msg.status = 'received';
    for (const key of MESSAGE_FIELDS[type]) {
      const v = str(b[key], 200);
      if (v) msg.fields[key] = v;
    }
    if (!msg.name) return res.status(400).json({ error: 'Please enter your name.' });
    if (!EMAIL_RE.test(msg.email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (msg.phone && !validPhone(msg.phone)) return res.status(400).json({ error: 'Please enter a valid phone number with at least 10 digits.' });
    if (!msg.message) return res.status(400).json({ error: 'Please write a message.' });

    await store.ensure('messages');
    const messages = store.read('messages', []);

    if (type === 'internship') {
      if (!msg.phone) return res.status(400).json({ error: 'Please enter your phone number.' });
      if (!INTERNSHIP_AREAS.includes(msg.fields.area)) return res.status(400).json({ error: 'Please choose an internship area.' });
      if (!msg.fields.college) return res.status(400).json({ error: 'Please enter your college or institution.' });
      if (msg.fields.resume) msg.fields.resume = cleanUrl(msg.fields.resume, 'Resume link');
      const digits = phoneDigits(msg.phone);
      const earlier = messages.find((m) => m.type === 'internship' &&
        (String(m.email).toLowerCase() === msg.email || (digits.length === 10 && phoneDigits(m.phone) === digits)));
      if (earlier) {
        return res.status(409).json({ error: 'An internship application with this email or phone number has already been submitted. If you need to update anything, please reach out through our contact page.', duplicate: true });
      }
    }
    if (type === 'booking') {
      const mine = messages.filter((m) => m.type === 'booking' && String(m.email).toLowerCase() === msg.email);
      const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
      if (mine.some((m) => m.message === msg.message && Date.parse(m.createdAt) > dayAgo)) {
        return res.status(409).json({ error: 'You have already sent this request recently. Our team will get back to you soon.', duplicate: true });
      }
      if (mine.filter((m) => (m.status || 'received') === 'received').length >= OPEN_BOOKING_LIMIT) {
        return res.status(429).json({ error: `You already have ${OPEN_BOOKING_LIMIT} requests waiting for a reply. Our team will contact you soon, or you can reach us by email or WhatsApp.` });
      }
    }

    // Link the files this visitor uploaded for this form.
    const attachIds = Array.isArray(b.attachments) ? [...new Set(b.attachments.filter((x) => typeof x === 'string'))] : [];
    if (attachIds.length) {
      if (type === 'contact') return res.status(400).json({ error: 'Files can only be attached to applications and bookings.' });
      if (attachIds.length > ATTACH_LIMITS[type]) return res.status(400).json({ error: `You can attach up to ${ATTACH_LIMITS[type]} files.` });
      await store.ensure('attachments');
      const all = store.read('attachments', []);
      const mine = attachIds.map((id) => all.find((a) => a.id === id && !a.messageId));
      if (mine.some((a) => !a)) return res.status(400).json({ error: 'One of your files is no longer available. Please remove it and upload it again.' });
      mine.forEach((a) => { a.messageId = msg.id; });
      msg.attachments = mine.map((a) => ({ id: a.id, name: a.name, size: a.size }));
      store.write('attachments', all);
    }

    messages.unshift(msg);
    store.write('messages', messages.slice(0, 2000));
    await store.flush();

    const siteUrl = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

    // Sync to Google Sheets first (if OAuth connected or legacy webhook configured)
    // so instant notifications report accurate sync status.
    if (type === 'internship' || type === 'booking') {
      const gsStatus = sheets.getStatus();
      if (gsStatus.connected) {
        try {
          const syncRes = await sheets.syncSubmission(msg, siteUrl);
          msg.sheets = syncRes.status;
          if (syncRes.error) msg.sheetsError = syncRes.error;
          if (syncRes.status === 'sent') msg.sheetsSyncedAt = new Date().toISOString();
        } catch (sheetsErr) {
          msg.sheets = 'failed';
          msg.sheetsError = sheetsErr && sheetsErr.message ? sheetsErr.message : String(sheetsErr);
        }
      } else if ((process.env.SHEETS_WEBHOOK_URL || '').trim()) {
        try {
          const result = await sendToSheets(msg, siteUrl);
          if (result) msg.sheets = result;
        } catch (sheetsErr) {
          msg.sheets = 'failed';
          console.error('Google Sheets sync error:', sheetsErr && sheetsErr.message ? sheetsErr.message : sheetsErr);
        }
      } else {
        msg.sheets = 'disconnected';
      }
      const allMsgs = store.read('messages', []);
      const savedMsg = allMsgs.find((m) => m.id === msg.id);
      if (savedMsg) {
        savedMsg.sheets = msg.sheets;
        if (msg.sheetsError) savedMsg.sheetsError = msg.sheetsError;
        if (msg.sheetsSyncedAt) savedMsg.sheetsSyncedAt = msg.sheetsSyncedAt;
        store.write('messages', allMsgs);
      }
    } else if ((process.env.SHEETS_WEBHOOK_URL || '').trim()) {
      try {
        const result = await sendToSheets(msg, siteUrl);
        if (result) {
          const allMsgs = store.read('messages', []);
          const savedMsg = allMsgs.find((m) => m.id === msg.id);
          if (savedMsg) { savedMsg.sheets = result; store.write('messages', allMsgs); }
        }
      } catch (sheetsErr) {
        console.error('Google Sheets sync error:', sheetsErr && sheetsErr.message ? sheetsErr.message : sheetsErr);
      }
    }

    // Notify the admin via email, alert webhook, WhatsApp, and/or CEO Telegram group.
    try {
      const alertResult = await notify.send(msg, content.settings, siteUrl);
      if (alertResult.email !== 'off' || alertResult.webhook !== 'off' || alertResult.whatsapp !== 'off' || alertResult.telegram !== 'off') {
        const all = store.read('messages', []);
        const saved = all.find((m) => m.id === msg.id);
        if (saved) { saved.notified = alertResult; store.write('messages', all); }
      }
    } catch (notifyErr) {
      console.error('Notification error:', notifyErr && notifyErr.message ? notifyErr.message : notifyErr);
    }

    res.json({ ok: true, id: msg.id });
  } catch (err) { next(err); }
});

/* ---------- visitor accounts ---------- */

/* Students often apply together from one college network, which shares a single
   IP address, so the per-network limits are generous and the strict limits are
   per account (sign-in) or per code (5 attempts, see checkCode). */
const signupLimiter = rateLimiter('signup', 20, 60 * 60 * 1000);
const userLoginLimiter = rateLimiter('ulogin', 60, 15 * 60 * 1000);
const accountLoginLimiter = rateLimiter('uloginacct', 10, 15 * 60 * 1000);
const codeLimiter = rateLimiter('code', 40, 15 * 60 * 1000);
// Used so that a sign-in with an unknown email takes as long as one with a known email.
const DUMMY_HASH = 'scrypt$00000000000000000000000000000000$' + '0'.repeat(128);

const publicUser = (u) => ({
  name: u.name, email: u.email, phone: u.phone, createdAt: u.createdAt,
  emailVerified: !!u.emailVerified, google: !!u.googleId, hasPassword: !!u.passwordHash,
});

/* ---------- email codes (verification and password reset) ---------- */

/* Email verification is required only when an email service is configured
   (see server/mailer.js). Codes are 6 digits, stored only as a keyed hash,
   expire after 15 minutes and allow 5 attempts. */
const CODE_TTL_MIN = 15;
const CODE_MAX_TRIES = 5;
const CODE_RESEND_MS = 60 * 1000;
const mailLimiter = rateLimiter('mail', 30, 60 * 60 * 1000);
const needsVerification = (u) => mailer.enabled() && !u.emailVerified;
const codeHash = (u, purpose, code) => signUser(purpose + ':' + u.id + ':' + code);

/* Creates a new code on the user record (the caller saves the users list) and returns it. */
function newCode(u, purpose) {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  u[purpose] = { hash: codeHash(u, purpose, code), exp: Date.now() + CODE_TTL_MIN * 60 * 1000, tries: 0, sentAt: Date.now() };
  return code;
}

/* Checks a code on the user record. Returns '' when correct, otherwise an error message. Counts failed attempts. */
function checkCode(u, purpose, code) {
  const c = u[purpose];
  if (!c) return 'Please ask for a new code.';
  if (c.exp < Date.now()) { delete u[purpose]; return 'This code has expired. Please ask for a new one.'; }
  if (c.tries >= CODE_MAX_TRIES) { delete u[purpose]; return 'Too many wrong attempts. Please ask for a new code.'; }
  const given = Buffer.from(codeHash(u, purpose, String(code || '').replace(/\s/g, '')));
  const expected = Buffer.from(c.hash);
  if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) { delete u[purpose]; return ''; }
  c.tries += 1;
  return c.tries >= CODE_MAX_TRIES ? 'Too many wrong attempts. Please ask for a new code.' : 'That code is not correct. Please check the email and try again.';
}

async function sendCode(u, purpose, code) {
  try {
    if (purpose === 'verify') await mailer.sendVerification(u, code, CODE_TTL_MIN);
    else await mailer.sendReset(u, code, CODE_TTL_MIN);
    return true;
  } catch (err) {
    console.error('Could not send ' + purpose + ' email:', err.message);
    return false;
  }
}

function submissionsFor(user) {
  return store.read('messages', [])
    .filter((m) => m.userId === user.id && (m.type === 'internship' || m.type === 'booking'))
    .map((m) => ({
      id: m.id,
      type: m.type,
      createdAt: m.createdAt,
      status: m.status || 'received',
      statusLabel: (STATUSES[m.type] || {})[m.status || 'received'] || 'Received',
      files: (m.attachments || []).map((a) => a.name),
      title: m.type === 'internship' ? 'Internship: ' + (m.fields.area || 'Application') : (m.fields.service || ({ software: 'Software', hardware: 'Hardware', both: 'Software and hardware' })[m.fields.category] || 'Service') + ' request',
    }));
}

async function accountResponse(user, extra) {
  await store.ensure('messages');
  return { user: publicUser(user), verifyRequired: needsVerification(user), google: googleEnabled(), submissions: submissionsFor(user), ...(extra || {}) };
}

/* ---------- Google sign-in ---------- */

/* "Continue with Google" uses the standard OAuth 2.0 authorization code flow,
   handled entirely by this server: no Google script is loaded on the website.
   Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (see README) to turn it on.
   Google confirms the email address, so these accounts need no email code. */
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
// The token address can be replaced only outside production, for automated tests.
const GOOGLE_TOKEN_URL = (!IS_PROD && process.env.GOOGLE_TOKEN_URL) || 'https://oauth2.googleapis.com/token';
const GOOGLE_STATE_TTL_MS = 10 * 60 * 1000;
const googleEnabled = () => Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET);

/* The address Google sends visitors back to. It must be listed exactly in the
   Google Cloud console. Set GOOGLE_REDIRECT_URI to fix it, otherwise it follows the site address. */
function googleRedirectUri(req) {
  const base = process.env.GOOGLE_REDIRECT_URI || `${req.protocol}://${req.get('host')}`;
  return base.replace(/\/api\/account\/google\/callback$/, '').replace(/\/$/, '') + '/api/account/google/callback';
}

/* Same-site paths only, so the sign-in can never send someone to another website. */
const safeNextPath = (n) => (typeof n === 'string' && /^\/(?!\/)[A-Za-z0-9._~\/?#=&%-]*$/.test(n) && !n.startsWith('/api/') ? n : '');

function googleStateCookie(req, value, maxAgeSec) {
  const secure = IS_PROD || req.secure ? '; Secure' : '';
  return `vx_gstate=${value}; HttpOnly; SameSite=Lax; Path=/api/account/google; Max-Age=${maxAgeSec}${secure}`;
}

function googleFail(req, res, code) {
  res.setHeader('Set-Cookie', googleStateCookie(req, '', 0));
  return res.redirect(302, '/account.html?error=' + code);
}

app.get('/api/account/google/start', (req, res) => {
  if (!googleEnabled()) return res.redirect(302, '/account.html?error=google_off');
  const state = crypto.randomBytes(24).toString('base64url');
  const data = Buffer.from(JSON.stringify({ s: state, n: safeNextPath(req.query.next), e: Date.now() + GOOGLE_STATE_TTL_MS })).toString('base64url');
  res.setHeader('Set-Cookie', googleStateCookie(req, data + '.' + signUser('gstate:' + data), GOOGLE_STATE_TTL_MS / 1000));
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: googleRedirectUri(req),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  res.redirect(302, GOOGLE_AUTH_URL + '?' + params);
});

app.get('/api/account/google/callback', async (req, res) => {
  try {
    if (!googleEnabled()) return googleFail(req, res, 'google_off');
    if (req.query.error) return googleFail(req, res, 'google_denied');

    // Check the state against the signed cookie set by /start (blocks forged sign-ins).
    const raw = parseCookies(req).vx_gstate || '';
    const [data, mac] = raw.split('.');
    const expected = data ? Buffer.from(signUser('gstate:' + data)) : Buffer.alloc(0);
    const given = Buffer.from(mac || '');
    if (!data || expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return googleFail(req, res, 'google_state');
    let st;
    try { st = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); } catch (_) { return googleFail(req, res, 'google_state'); }
    if (!st || st.e < Date.now() || typeof req.query.state !== 'string' || req.query.state !== st.s) return googleFail(req, res, 'google_state');
    if (typeof req.query.code !== 'string' || !req.query.code) return googleFail(req, res, 'google_failed');
    if (!store.persistent) return googleFail(req, res, 'google_failed');

    // Exchange the code for Google's ID token, directly with Google over HTTPS.
    const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: req.query.code, client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: googleRedirectUri(req), grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(10000),
    });
    const tokens = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokens.id_token) {
      console.error('Google sign-in: token exchange failed', tokenRes.status, tokens.error || '');
      return googleFail(req, res, 'google_failed');
    }
    /* The ID token came straight from Google's token endpoint over TLS, so its
       contents can be read without checking the signature (Google's guidance);
       the audience, issuer, expiry and email checks below still apply. */
    let claims;
    try { claims = JSON.parse(Buffer.from(String(tokens.id_token).split('.')[1], 'base64url').toString('utf8')); } catch (_) { return googleFail(req, res, 'google_failed'); }
    const issOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
    const emailOk = claims.email_verified === true || claims.email_verified === 'true';
    if (!issOk || claims.aud !== GOOGLE_CLIENT_ID || !claims.sub || Number(claims.exp) * 1000 < Date.now()) return googleFail(req, res, 'google_failed');
    if (!claims.email || !emailOk) return googleFail(req, res, 'google_email');

    const email = String(claims.email).toLowerCase().slice(0, 200);
    const name = String(claims.name || claims.given_name || email.split('@')[0]).trim().slice(0, 120);
    await store.ensure('users');
    const users = store.read('users', []);
    let user = users.find((u) => u.googleId === claims.sub) || users.find((u) => u.email === email);
    if (user) {
      /* Link Google to an existing account with the same email: Google has confirmed
         the address. If that account was never verified, someone else may have created
         it with this email, so its password is removed and its sessions are ended. */
      if (!user.emailVerified && user.googleId !== claims.sub) {
        user.passwordHash = '';
        user.tokenVersion = (user.tokenVersion || 0) + 1;
      }
      user.googleId = claims.sub;
      user.emailVerified = true;
      delete user.verify;
      user.lastLoginAt = new Date().toISOString();
    } else {
      user = {
        id: crypto.randomUUID(), name, email, phone: '', passwordHash: '', googleId: claims.sub,
        tokenVersion: 0, emailVerified: true, createdAt: new Date().toISOString(), lastLoginAt: new Date().toISOString(),
      };
      users.push(user);
    }
    store.write('users', users);
    res.setHeader('Set-Cookie', [
      googleStateCookie(req, '', 0),
      userCookie(req, createUserSession(user), USER_SESSION_TTL_MS / 1000),
    ]);
    res.redirect(302, st.n || '/account.html');
  } catch (err) {
    console.error('Google sign-in error:', err.message);
    return googleFail(req, res, 'google_failed');
  }
});

app.get('/api/account/me', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const user = await getUser(req);
    if (!user) return res.json({ user: null, google: googleEnabled() });
    res.json(await accountResponse(user));
  } catch (err) { next(err); }
});

app.post('/api/account/signup', smallJson, requireUserHeader, async (req, res, next) => {
  try {
    if (!store.persistent) return res.status(503).json({ error: 'Accounts cannot be created right now. Please email or WhatsApp us instead.' });
    if (!(await signupLimiter(req.ip))) return res.status(429).json({ error: 'Too many accounts created from this network. Please try again later.' });
    const b = req.body || {};
    const name = str(b.name, 120);
    const email = str(b.email, 200).toLowerCase();
    const phone = str(b.phone, 40);
    const password = typeof b.password === 'string' ? b.password : '';
    if (!name) throw new HttpError(400, 'Please enter your full name.');
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Please enter a valid email address.');
    if (!validPhone(phone)) throw new HttpError(400, 'Please enter a valid phone number with at least 10 digits.');
    if (password.length < 8) throw new HttpError(400, 'Your password must be at least 8 characters.');
    if (password.length > 200) throw new HttpError(400, 'Your password is too long.');
    const passwordHash = await hashPassword(password);
    await Promise.all([store.ensure('users'), store.ensure('messages')]);
    let users = store.read('users', []);
    const existing = users.find((u) => u.email === email);
    if (existing) {
      /* Someone may have registered this email without owning it. An account that was
         never verified, is older than 30 minutes and never sent anything is replaced,
         so the real owner can still sign up. */
      const stale = mailer.enabled() && !existing.emailVerified &&
        Date.now() - Date.parse(existing.createdAt) > 30 * 60 * 1000 &&
        !store.read('messages', []).some((m) => m.userId === existing.id);
      if (!stale) throw new HttpError(409, 'An account with this email already exists. Please sign in instead.');
      users = users.filter((u) => u.id !== existing.id);
    }
    const user = { id: crypto.randomUUID(), name, email, phone, passwordHash, tokenVersion: 0, emailVerified: false, createdAt: new Date().toISOString(), lastLoginAt: new Date().toISOString() };
    let mailSent = null;
    if (mailer.enabled()) {
      const code = newCode(user, 'verify');
      mailSent = await sendCode(user, 'verify', code);
    }
    users.push(user);
    store.write('users', users);
    res.setHeader('Set-Cookie', userCookie(req, createUserSession(user), USER_SESSION_TTL_MS / 1000));
    res.status(201).json(await accountResponse(user, mailSent === false ? { mailError: 'Your account was created, but we could not send the verification email. Please use "Send a new code".' } : {}));
  } catch (err) { next(err); }
});

app.post('/api/account/login', smallJson, requireUserHeader, async (req, res, next) => {
  try {
    if (!(await userLoginLimiter(req.ip))) return res.status(429).json({ error: 'Too many sign-in attempts. Please wait 15 minutes and try again.' });
    const b = req.body || {};
    const email = str(b.email, 200).toLowerCase();
    const password = typeof b.password === 'string' ? b.password.slice(0, 200) : '';
    if (!(await accountLoginLimiter(email))) return res.status(429).json({ error: 'Too many sign-in attempts for this account. Please wait 15 minutes, or reset your password.' });
    await store.ensure('users');
    const users = store.read('users', []);
    const user = users.find((u) => u.email === email);
    if (user && !user.passwordHash && user.googleId) {
      throw new HttpError(400, 'This account signs in with Google. Use "Continue with Google", or reset your password to add one.');
    }
    const ok = await verifyPassword(password, user ? user.passwordHash : DUMMY_HASH);
    if (!user || !ok) throw new HttpError(401, 'Incorrect email or password.');
    user.lastLoginAt = new Date().toISOString();
    store.write('users', users);
    res.setHeader('Set-Cookie', userCookie(req, createUserSession(user), USER_SESSION_TTL_MS / 1000));
    res.json(await accountResponse(user));
  } catch (err) { next(err); }
});

app.post('/api/account/logout', requireUserHeader, (req, res) => {
  res.setHeader('Set-Cookie', userCookie(req, '', 0));
  res.json({ ok: true });
});

/* Confirm the email address with the 6-digit code. */
app.post('/api/account/verify', smallJson, requireUserHeader, async (req, res, next) => {
  try {
    const user = await getUser(req);
    if (!user) throw new HttpError(401, 'Please sign in again.');
    if (user.emailVerified) return res.json(await accountResponse(user));
    if (!(await codeLimiter(req.ip))) throw new HttpError(429, 'Too many attempts. Please wait 15 minutes and try again.');
    const users = store.read('users', []);
    const u = users.find((x) => x.id === user.id);
    const problem = checkCode(u, 'verify', req.body && req.body.code);
    if (!problem) u.emailVerified = true;
    store.write('users', users);
    if (problem) throw new HttpError(400, problem);
    res.json(await accountResponse(u));
  } catch (err) { next(err); }
});

/* Send a new verification code (at most one a minute). */
app.post('/api/account/verify/resend', requireUserHeader, async (req, res, next) => {
  try {
    const user = await getUser(req);
    if (!user) throw new HttpError(401, 'Please sign in again.');
    if (!needsVerification(user)) return res.json(await accountResponse(user));
    if (user.verify && Date.now() - user.verify.sentAt < CODE_RESEND_MS) {
      throw new HttpError(429, 'Please wait a minute before asking for another code.');
    }
    if (!(await mailLimiter(req.ip))) throw new HttpError(429, 'Too many emails requested. Please try again later.');
    const users = store.read('users', []);
    const u = users.find((x) => x.id === user.id);
    const code = newCode(u, 'verify');
    if (!(await sendCode(u, 'verify', code))) throw new HttpError(502, 'We could not send the email right now. Please try again in a few minutes.');
    store.write('users', users);
    res.json(await accountResponse(u, { sent: true }));
  } catch (err) { next(err); }
});

/* Forgotten password: email a reset code. Always answers the same way, so it
   never reveals whether an email address has an account. */
app.post('/api/account/forgot', smallJson, requireUserHeader, async (req, res, next) => {
  try {
    if (!mailer.enabled()) throw new HttpError(503, 'Password reset by email is not available yet. Please contact us and we will reset it for you.');
    if (!(await mailLimiter(req.ip))) throw new HttpError(429, 'Too many emails requested. Please try again later.');
    const email = str(req.body && req.body.email, 200).toLowerCase();
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Please enter a valid email address.');
    await store.ensure('users');
    const users = store.read('users', []);
    const u = users.find((x) => x.email === email);
    if (u && !(u.reset && Date.now() - u.reset.sentAt < CODE_RESEND_MS)) {
      const code = newCode(u, 'reset');
      if (await sendCode(u, 'reset', code)) store.write('users', users);
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/* Set a new password with the emailed code. This also proves the email address. */
app.post('/api/account/reset', smallJson, requireUserHeader, async (req, res, next) => {
  try {
    if (!(await codeLimiter(req.ip))) throw new HttpError(429, 'Too many attempts. Please wait 15 minutes and try again.');
    const b = req.body || {};
    const email = str(b.email, 200).toLowerCase();
    const password = typeof b.password === 'string' ? b.password : '';
    if (password.length < 8) throw new HttpError(400, 'Your new password must be at least 8 characters.');
    if (password.length > 200) throw new HttpError(400, 'Your new password is too long.');
    await store.ensure('users');
    const users = store.read('users', []);
    const u = users.find((x) => x.email === email);
    if (!u) throw new HttpError(400, 'That code is not correct. Please check the email and try again.');
    const problem = checkCode(u, 'reset', b.code);
    if (problem) { store.write('users', users); throw new HttpError(400, problem); }
    u.passwordHash = await hashPassword(password);
    u.tokenVersion = (u.tokenVersion || 0) + 1; // sign out every other device
    u.emailVerified = true;
    delete u.verify;
    u.lastLoginAt = new Date().toISOString();
    store.write('users', users);
    res.setHeader('Set-Cookie', userCookie(req, createUserSession(u), USER_SESSION_TTL_MS / 1000));
    res.json(await accountResponse(u));
  } catch (err) { next(err); }
});

/* ---------- attached documents ---------- */

/* Signed-in visitors attach files to an internship application (resume, CV,
   certificates) or a booking (project brief, drawings, spreadsheets). Each file
   is uploaded on its own as soon as it is chosen, then linked to the
   application when the form is sent. Only the admin panel can download them. */
const ATTACH_MAX_BYTES = 4 * 1024 * 1024; // Vercel accepts request bodies up to 4.5 MB
const ATTACH_LIMITS = { internship: 3, booking: 5 };
const ATTACH_PENDING_TTL_MS = 24 * 60 * 60 * 1000;
const attachLimiter = rateLimiter('att', 40, 60 * 60 * 1000);

/* Allowed file types, checked against the file's first bytes (not just its name). */
const ZIP_SIG = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const OLE_SIG = (b) => b.length > 8 && b.readUInt32BE(0) === 0xd0cf11e0 && b.readUInt32BE(4) === 0xa1b11ae1;
const isText = (b) => !b.subarray(0, 8192).includes(0);
const FILE_TYPES = {
  pdf: { mime: 'application/pdf', ok: (b) => b.toString('latin1', 0, 5) === '%PDF-' },
  doc: { mime: 'application/msword', ok: OLE_SIG },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ok: ZIP_SIG },
  odt: { mime: 'application/vnd.oasis.opendocument.text', ok: ZIP_SIG },
  rtf: { mime: 'application/rtf', ok: (b) => b.toString('latin1', 0, 5) === '{\\rtf' },
  txt: { mime: 'text/plain', ok: isText },
  ppt: { mime: 'application/vnd.ms-powerpoint', ok: OLE_SIG },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ok: ZIP_SIG },
  xls: { mime: 'application/vnd.ms-excel', ok: OLE_SIG },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ok: ZIP_SIG },
  csv: { mime: 'text/csv', ok: isText },
  png: { mime: 'image/png', ok: (b) => b.length > 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG' },
  jpg: { mime: 'image/jpeg', ok: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  jpeg: { mime: 'image/jpeg', ok: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  webp: { mime: 'image/webp', ok: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  zip: { mime: 'application/zip', ok: ZIP_SIG },
};

/* A file name that is safe to store and show: no folders, no control characters. */
function cleanFileName(raw) {
  let name = '';
  try { name = decodeURIComponent(String(raw || '')); } catch (_) { name = String(raw || ''); }
  name = name.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').replace(/\s+/g, ' ').trim();
  return name.slice(-120) || 'file';
}

/* Removes this visitor's uploads that were never sent with a form (after 24 hours). */
async function prunePendingAttachments(userId) {
  const all = store.read('attachments', []);
  const cutoff = Date.now() - ATTACH_PENDING_TTL_MS;
  const stale = all.filter((a) => a.userId === userId && !a.messageId && Date.parse(a.createdAt) < cutoff);
  if (!stale.length) return all;
  const rest = all.filter((a) => !stale.includes(a));
  store.write('attachments', rest);
  await store.deleteAttachments(stale.map((a) => a.id));
  return rest;
}

/* Open attachment upload for internship applications and service bookings. */
app.post('/api/attachments', requireUserHeader, express.raw({ type: () => true, limit: '4600kb' }), async (req, res, next) => {
  try {
    if (!store.persistent) throw new HttpError(503, 'Files cannot be uploaded right now. Please email them to us instead.');
    if (!(await attachLimiter(req.ip))) throw new HttpError(429, 'Too many files uploaded. Please try again later.');
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!buf.length) throw new HttpError(400, 'The file is empty.');
    if (buf.length > ATTACH_MAX_BYTES) throw new HttpError(413, 'Each file can be up to 4 MB.');
    const name = cleanFileName(req.get('X-File-Name'));
    const ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1];
    const type = ext && FILE_TYPES[ext.toLowerCase()];
    if (!type) throw new HttpError(400, 'This file type is not supported. Please upload a PDF, Word, PowerPoint, Excel, text, image or ZIP file.');
    if (!type.ok(buf)) throw new HttpError(400, `"${name}" does not look like a real .${ext.toLowerCase()} file. Please check the file and try again.`);
    await store.ensure('attachments');
    const all = await prunePendingAttachments('guest:' + req.ip);
    const att = { id: crypto.randomBytes(16).toString('hex'), userId: 'guest:' + req.ip, name, size: buf.length, mime: type.mime, createdAt: new Date().toISOString(), messageId: '' };
    store.writeAttachment(att.id, buf);
    all.push(att);
    store.write('attachments', all);
    res.status(201).json({ id: att.id, name: att.name, size: att.size });
  } catch (err) { next(err); }
});

app.delete('/api/attachments/:id', requireUserHeader, async (req, res, next) => {
  try {
    await store.ensure('attachments');
    const all = store.read('attachments', []);
    const att = all.find((a) => a.id === req.params.id && !a.messageId);
    if (!att) throw new HttpError(404, 'File not found.');
    store.write('attachments', all.filter((a) => a !== att));
    await store.deleteAttachments([att.id]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/account/attachments', requireUserHeader, express.raw({ type: () => true, limit: '4600kb' }), async (req, res, next) => {
  try {
    if (!store.persistent) throw new HttpError(503, 'Files cannot be uploaded right now. Please email them to us instead.');
    const user = await getUser(req);
    if (!user) throw new HttpError(401, 'Please sign in again.');
    if (needsVerification(user)) throw new HttpError(403, 'Please verify your email address first.');
    if (!(await attachLimiter('u:' + user.id))) throw new HttpError(429, 'Too many files uploaded. Please try again later.');
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!buf.length) throw new HttpError(400, 'The file is empty.');
    if (buf.length > ATTACH_MAX_BYTES) throw new HttpError(413, 'Each file can be up to 4 MB.');
    const name = cleanFileName(req.get('X-File-Name'));
    const ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1];
    const type = ext && FILE_TYPES[ext.toLowerCase()];
    if (!type) throw new HttpError(400, 'This file type is not supported. Please upload a PDF, Word, PowerPoint, Excel, text, image or ZIP file.');
    if (!type.ok(buf)) throw new HttpError(400, `"${name}" does not look like a real .${ext.toLowerCase()} file. Please check the file and try again.`);
    await store.ensure('attachments');
    const all = await prunePendingAttachments(user.id);
    if (all.filter((a) => a.userId === user.id && !a.messageId).length >= 10) {
      throw new HttpError(429, 'You have too many files waiting to be sent. Remove some, or send your form first.');
    }
    const att = { id: crypto.randomBytes(16).toString('hex'), userId: user.id, name, size: buf.length, mime: type.mime, createdAt: new Date().toISOString(), messageId: '' };
    store.writeAttachment(att.id, buf);
    all.push(att);
    store.write('attachments', all);
    res.status(201).json({ id: att.id, name: att.name, size: att.size });
  } catch (err) { next(err); }
});

/* Remove a file the visitor chose by mistake (only before the form is sent). */
app.delete('/api/account/attachments/:id', requireUserHeader, async (req, res, next) => {
  try {
    const user = await getUser(req);
    if (!user) throw new HttpError(401, 'Please sign in again.');
    await store.ensure('attachments');
    const all = store.read('attachments', []);
    const att = all.find((a) => a.id === req.params.id && a.userId === user.id && !a.messageId);
    if (!att) throw new HttpError(404, 'File not found.');
    store.write('attachments', all.filter((a) => a !== att));
    await store.deleteAttachments([att.id]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.put('/api/account/profile', smallJson, requireUserHeader, async (req, res, next) => {
  try {
    const user = await getUser(req);
    if (!user) throw new HttpError(401, 'Please sign in again.');
    const name = str(req.body && req.body.name, 120);
    const phone = str(req.body && req.body.phone, 40);
    if (!name) throw new HttpError(400, 'Please enter your full name.');
    if (!validPhone(phone)) throw new HttpError(400, 'Please enter a valid phone number with at least 10 digits.');
    const users = store.read('users', []);
    const u = users.find((x) => x.id === user.id);
    u.name = name;
    u.phone = phone;
    store.write('users', users);
    res.json(await accountResponse(u));
  } catch (err) { next(err); }
});

app.post('/api/account/password', smallJson, requireUserHeader, async (req, res, next) => {
  try {
    const user = await getUser(req);
    if (!user) throw new HttpError(401, 'Please sign in again.');
    const current = String((req.body && req.body.current) || '');
    const next_ = String((req.body && req.body.next) || '');
    // Accounts created with Google have no password yet and can set one without the current password.
    if (user.passwordHash && !(await verifyPassword(current, user.passwordHash))) throw new HttpError(400, 'Your current password is not correct.');
    if (next_.length < 8) throw new HttpError(400, 'Your new password must be at least 8 characters.');
    if (next_.length > 200) throw new HttpError(400, 'Your new password is too long.');
    const passwordHash = await hashPassword(next_);
    const users = store.read('users', []);
    const u = users.find((x) => x.id === user.id);
    u.passwordHash = passwordHash;
    u.tokenVersion = (u.tokenVersion || 0) + 1; // sign out other devices
    store.write('users', users);
    res.setHeader('Set-Cookie', userCookie(req, createUserSession(u), USER_SESSION_TTL_MS / 1000));
    res.json({ ok: true });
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
  const sec = store.read('secret') || {};
  res.json({
    username: s.username,
    storage: store.MODE,
    storagePersistent: store.persistent,
    warning: store.persistent ? '' : STORAGE_MISSING,
    mailMode: mailer.MODE,
    telegramConfigured: telegram.isConfigured(),
    sheets: sheets.getStatus(),
    dailyReport: sec.dailyReport || null,
  });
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
  const notifyEmail = str(b.notifyEmail, 200);
  if (notifyEmail && !EMAIL_RE.test(notifyEmail)) throw new HttpError(400, 'Notification email address is not valid.');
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
    notifyEmail,
    notifyWebhookUrl: cleanUrl(b.notifyWebhookUrl, 'Alert webhook URL'),
    notifyWhatsappRecipients: str(b.notifyWhatsappRecipients, 500),
  };
  for (const key of ['logo', 'heroImage']) {
    if (content.settings[key] && !UPLOAD_RE.test(content.settings[key])) throw new HttpError(400, 'Invalid uploaded image.');
  }
  if (content.settings.whatsapp && content.settings.whatsapp.replace(/\D/g, '').length < 8) throw new HttpError(400, 'WhatsApp number must include the country code, for example +91 9597693310.');
  saveContent();
  cleanupUploads();
  res.json(content.settings);
});

app.post('/api/admin/notify/test', requireAdmin, smallJson, async (req, res, next) => {
  try {
    const siteUrl = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const sample = {
      id: 'test',
      type: 'booking',
      createdAt: new Date().toISOString(),
      name: 'Test Alert',
      email: content.settings.notifyEmail || content.settings.email || 'veyonixtechnologies@gmail.com',
      phone: '+91 9597693310',
      fields: { category: 'software', service: 'Test Notification' },
      message: 'This is a test alert from your Veyonix Admin panel.',
    };
    const result = await notify.send(sample, content.settings, siteUrl);
    res.json({ ok: true, result, mailMode: mailer.MODE, telegramConfigured: telegram.isConfigured() });
  } catch (err) { next(err); }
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
  res.json({ ...content, aiEnabled: chatbot.aiEnabled(), mailMode: mailer.MODE, googleEnabled: googleEnabled() });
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

app.get('/api/admin/messages', requireAdmin, async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    await store.ensure('messages');
    res.json({ messages: store.read('messages', []), statuses: STATUSES });
  } catch (err) { next(err); }
});

app.patch('/api/admin/messages/:id', requireAdmin, smallJson, async (req, res, next) => {
  try {
    await store.ensure('messages');
    const messages = store.read('messages', []);
    const msg = messages.find((m) => m.id === req.params.id);
    if (!msg) throw new HttpError(404, 'Message not found.');
    const b = req.body || {};
    if (typeof b.read === 'boolean') msg.read = b.read;
    if (b.status !== undefined) {
      if (!STATUSES[msg.type] || !STATUSES[msg.type][b.status]) throw new HttpError(400, 'Invalid status.');
      msg.status = b.status;
      msg.read = true;
    }
    store.write('messages', messages);
    res.json(msg);
  } catch (err) { next(err); }
});

app.delete('/api/admin/messages/:id', requireAdmin, async (req, res, next) => {
  try {
    await Promise.all([store.ensure('messages'), store.ensure('attachments')]);
    const messages = store.read('messages', []);
    const rest = messages.filter((m) => m.id !== req.params.id);
    if (rest.length === messages.length) throw new HttpError(404, 'Message not found.');
    store.write('messages', rest);
    // Delete the files sent with this message too.
    const all = store.read('attachments', []);
    const gone = all.filter((a) => a.messageId === req.params.id);
    if (gone.length) {
      store.write('attachments', all.filter((a) => a.messageId !== req.params.id));
      await store.deleteAttachments(gone.map((a) => a.id));
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/* Download a file sent with an application or booking. Always offered as a
   download (never shown in the browser), so a file can never run as a web page. */
app.get('/api/admin/attachments/:id', requireAdmin, async (req, res, next) => {
  try {
    await store.ensure('attachments');
    const att = store.read('attachments', []).find((a) => a.id === req.params.id);
    const buf = att && (await store.readAttachment(att.id));
    if (!buf) throw new HttpError(404, 'This file is no longer available.');
    const ascii = att.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(att.name)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(buf);
  } catch (err) { next(err); }
});

/* ---------- admin: document management ---------- */

app.get('/api/admin/attachments', requireAdmin, async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    await Promise.all([store.ensure('attachments'), store.ensure('messages')]);
    const allAtts = store.read('attachments', []);
    const messages = store.read('messages', []);
    const byMsg = new Map(messages.map((m) => [m.id, m]));
    const docs = allAtts
      .filter((a) => a.messageId)
      .map((a) => {
        const m = byMsg.get(a.messageId);
        return {
          id: a.id,
          name: a.name,
          size: a.size,
          mime: a.mime || 'application/octet-stream',
          createdAt: a.createdAt,
          messageId: a.messageId,
          submissionType: m ? m.type : 'unknown',
          applicantName: m ? m.name : 'Unknown',
          applicantEmail: m ? m.email : '',
          submissionStatus: m ? (m.status || 'received') : '',
          submissionDate: m ? m.createdAt : a.createdAt,
        };
      })
      .reverse();
    res.json({ documents: docs, storage: store.MODE, persistent: store.persistent });
  } catch (err) { next(err); }
});

/* ---------- admin: Google Sheets OAuth 2.0 & sync ---------- */

function adminGoogleRedirectUri(req) {
  const base = process.env.GOOGLE_SHEETS_REDIRECT_URI || `${req.protocol}://${req.get('host')}`;
  return base.replace(/\/api\/admin\/google\/callback$/, '').replace(/\/$/, '') + '/api/admin/google/callback';
}

function adminGoogleStateCookie(req, value, maxAgeSec) {
  const secure = IS_PROD || req.secure ? '; Secure' : '';
  return `vx_admin_gstate=${value}; HttpOnly; SameSite=Lax; Path=/api/admin/google; Max-Age=${maxAgeSec}${secure}`;
}

app.get('/api/admin/google/status', requireAdmin, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(sheets.getStatus());
});

app.get('/api/admin/google/start', (req, res) => {
  const session = getSession(req);
  if (!session) return res.redirect(302, '/admin/#dashboard');
  if (!sheets.isOAuthConfigured()) {
    return res.redirect(302, '/admin/#exports?google_error=not_configured');
  }
  const state = sheets.createOAuthState();
  const payload = Buffer.from(JSON.stringify({ s: state, u: session.username, e: Date.now() + 10 * 60 * 1000 })).toString('base64url');
  const signed = `${payload}.${sign(payload)}`;
  res.setHeader('Set-Cookie', adminGoogleStateCookie(req, signed, 600));
  return res.redirect(302, sheets.buildAuthUrl(adminGoogleRedirectUri(req), state));
});

app.get('/api/admin/google/callback', async (req, res) => {
  const cookies = parseCookies(req);
  const rawCookie = cookies.vx_admin_gstate || '';
  res.setHeader('Set-Cookie', adminGoogleStateCookie(req, '', 0));

  const [cookiePayload, cookieSig] = rawCookie.split('.');
  let parsed = null;
  if (cookiePayload && cookieSig && sign(cookiePayload) === cookieSig) {
    try { parsed = JSON.parse(Buffer.from(cookiePayload, 'base64url').toString('utf8')); } catch (_) { parsed = null; }
  }
  const admin = store.read('admin');
  const queryState = String((req.query && req.query.state) || '');
  if (!parsed || !admin || parsed.u !== admin.username || typeof parsed.e !== 'number' || parsed.e < Date.now()) {
    return res.redirect(302, '/admin/#exports?google_error=session_expired');
  }
  if (!parsed.s || parsed.s !== queryState) {
    return res.redirect(302, '/admin/#exports?google_error=invalid_state');
  }
  if (req.query && req.query.error) {
    return res.redirect(302, '/admin/#exports?google_error=' + encodeURIComponent(String(req.query.error)));
  }
  const code = String((req.query && req.query.code) || '');
  if (!code) {
    return res.redirect(302, '/admin/#exports?google_error=missing_code');
  }
  try {
    await sheets.completeOAuthCallback(code, adminGoogleRedirectUri(req));
    return res.redirect(302, '/admin/#exports?google=connected');
  } catch (err) {
    console.error('Admin Google Sheets OAuth callback failed:', err.message);
    return res.redirect(302, '/admin/#exports?google_error=' + encodeURIComponent(err.message));
  }
});

app.post('/api/admin/google/disconnect', requireAdmin, async (req, res, next) => {
  try {
    sheets.disconnect();
    await store.flush();
    res.json({ ok: true, status: sheets.getStatus() });
  } catch (err) { next(err); }
});

app.post('/api/admin/sheets/retry', requireAdmin, smallJson, async (req, res, next) => {
  try {
    const gs = sheets.getStatus();
    if (!gs.connected) {
      throw new HttpError(400, 'Google account is not connected. Connect Google Sheets first.');
    }
    await store.ensure('messages');
    const messages = store.read('messages', []);
    const targetId = req.body && req.body.id ? String(req.body.id) : '';
    const siteUrl = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

    const candidates = messages.filter((m) => {
      if (m.type !== 'internship' && m.type !== 'booking') return false;
      if (targetId) return m.id === targetId;
      return m.sheets !== 'sent';
    });

    let synced = 0;
    let failed = 0;
    for (const m of candidates) {
      const result = await sheets.syncSubmission(m, siteUrl);
      m.sheets = result.status;
      if (result.error) m.sheetsError = result.error;
      else delete m.sheetsError;
      if (result.status === 'sent') {
        m.sheetsSyncedAt = new Date().toISOString();
        synced += 1;
      } else {
        failed += 1;
      }
    }
    if (candidates.length) {
      store.write('messages', messages);
      await store.flush();
    }
    res.json({ ok: true, total: candidates.length, synced, failed, status: sheets.getStatus() });
  } catch (err) { next(err); }
});

/* ---------- admin: Excel (.xlsx) exports ---------- */

function istDateStamp() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

app.get('/api/admin/export/internships.xlsx', requireAdmin, async (req, res, next) => {
  try {
    await store.ensure('messages');
    const messages = store.read('messages', []);
    const siteUrl = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const buf = await excel.generateInternshipWorkbook(messages, siteUrl);
    const filename = `veyonix-internship-applications-${istDateStamp()}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buf);
  } catch (err) { next(err); }
});

app.get('/api/admin/export/services.xlsx', requireAdmin, async (req, res, next) => {
  try {
    await store.ensure('messages');
    const messages = store.read('messages', []);
    const siteUrl = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const buf = await excel.generateServiceWorkbook(messages, siteUrl);
    const filename = `veyonix-service-requests-${istDateStamp()}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buf);
  } catch (err) { next(err); }
});

app.get('/api/admin/export/all.xlsx', requireAdmin, async (req, res, next) => {
  try {
    await store.ensure('messages');
    const messages = store.read('messages', []);
    const siteUrl = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const buf = await excel.generateAllWorkbook(messages, siteUrl);
    const filename = `veyonix-all-submissions-${istDateStamp()}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buf);
  } catch (err) { next(err); }
});

/* ---------- admin & cron: Telegram 24-hour IST report ---------- */

let dailyReportInFlight = false;

async function runDailyReport(siteUrl, { dryRun = false, force = false } = {}) {
  if (dailyReportInFlight) return { ok: false, skipped: 'in_flight' };
  dailyReportInFlight = true;
  try {
    await store.ensure('messages');
    const messages = store.read('messages', []);
    const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const sec = store.read('secret') || {};
    if (!force && !dryRun && sec.dailyReport && sec.dailyReport.lastDate === todayIST) {
      return { ok: true, skipped: 'already_sent_today', istDate: todayIST };
    }
    const result = await telegram.sendDailyReport(messages, siteUrl, { dryRun });
    if (!dryRun) {
      store.write('secret', {
        ...sec,
        dailyReport: {
          lastDate: result.istDate,
          lastSentAt: new Date().toISOString(),
          stats: result.stats,
        },
      });
      await store.flush();
    }
    return result;
  } finally {
    dailyReportInFlight = false;
  }
}

app.post('/api/admin/telegram/daily-report', requireAdmin, smallJson, async (req, res, next) => {
  try {
    const dryRun = Boolean(req.body && req.body.dryRun);
    const siteUrl = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const result = await runDailyReport(siteUrl, { dryRun, force: true });
    res.json(result);
  } catch (err) { next(err); }
});

app.get('/api/cron/daily-report', async (req, res, next) => {
  try {
    const cronSecret = String(process.env.CRON_SECRET || '').trim();
    const authHeader = String(req.get('Authorization') || '');
    const isCron = cronSecret && authHeader === `Bearer ${cronSecret}`;
    const isAdmin = Boolean(getSession(req));
    if (!isCron && !isAdmin) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const siteUrl = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const result = await runDailyReport(siteUrl, { force: false });
    res.json(result);
  } catch (err) { next(err); }
});

/* ---------- admin: visitor accounts ---------- */

app.get('/api/admin/users', requireAdmin, async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    await Promise.all([store.ensure('users'), store.ensure('messages')]);
    const messages = store.read('messages', []);
    res.json(store.read('users', []).map((u) => ({
      id: u.id, name: u.name, email: u.email, phone: u.phone, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt || '', emailVerified: !!u.emailVerified, google: !!u.googleId,
      internships: messages.filter((m) => m.userId === u.id && m.type === 'internship').length,
      bookings: messages.filter((m) => m.userId === u.id && m.type === 'booking').length,
    })).reverse());
  } catch (err) { next(err); }
});

app.post('/api/admin/users/:id/password', requireAdmin, smallJson, async (req, res, next) => {
  try {
    const password = String((req.body && req.body.password) || '');
    if (password.length < 8) throw new HttpError(400, 'The new password must be at least 8 characters.');
    const passwordHash = await hashPassword(password);
    await store.ensure('users');
    const users = store.read('users', []);
    const u = users.find((x) => x.id === req.params.id);
    if (!u) throw new HttpError(404, 'Account not found. Reload the page.');
    u.passwordHash = passwordHash;
    u.tokenVersion = (u.tokenVersion || 0) + 1;
    store.write('users', users);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/* Mark an email address as verified by hand, for example after checking it by phone. */
app.post('/api/admin/users/:id/verify', requireAdmin, async (req, res, next) => {
  try {
    await store.ensure('users');
    const users = store.read('users', []);
    const u = users.find((x) => x.id === req.params.id);
    if (!u) throw new HttpError(404, 'Account not found. Reload the page.');
    u.emailVerified = true;
    delete u.verify;
    store.write('users', users);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.delete('/api/admin/users/:id', requireAdmin, async (req, res, next) => {
  try {
    await store.ensure('users');
    const users = store.read('users', []);
    const rest = users.filter((u) => u.id !== req.params.id);
    if (rest.length === users.length) throw new HttpError(404, 'Account not found. Reload the page.');
    store.write('users', rest);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

/* ---------- static files ---------- */

// The Software and Hardware pages were combined into one Services page.
app.get(['/software', '/software.html'], (req, res) => res.redirect(301, '/services.html#software'));
app.get(['/hardware', '/hardware.html'], (req, res) => res.redirect(301, '/services.html#hardware'));
app.get(['/account', '/account.html'], (req, res) => res.redirect(302, '/'));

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

module.exports = { app, ready, runDailyReport };

// On Vercel the app is loaded by api/index.js; elsewhere it starts its own web server.
if (require.main !== module) return;

function currentISTHourAndDate() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

function startDailyReportScheduler() {
  const check = async () => {
    try {
      if (!telegram.isConfigured()) return;
      const { date, hour } = currentISTHourAndDate();
      if (hour < 9) return; // Run at or after 09:00 AM IST each day
      const sec = store.read('secret') || {};
      if (sec.dailyReport && sec.dailyReport.lastDate === date) return;
      const siteUrl = (process.env.SITE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
      await runDailyReport(siteUrl, { force: false });
    } catch (err) {
      console.error('Scheduled 24-hour Telegram report failed:', err && err.message ? err.message : err);
    }
  };
  const timer = setInterval(check, 5 * 60 * 1000);
  if (typeof timer.unref === 'function') timer.unref();
  setTimeout(check, 15000).unref();
}

const server = app.listen(PORT, () => {
  console.log(`Veyonix website running at http://localhost:${PORT}`);
  console.log(`Admin panel: http://localhost:${PORT}/admin`);
  ready.then(() => {
    if (!store.read('admin')) console.log('No admin account yet. Set ADMIN_USERNAME and ADMIN_PASSWORD, or run "npm run create-admin".');
    startDailyReportScheduler();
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
