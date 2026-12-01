'use strict';
/*
 * Site data storage.
 *
 * Three backends, chosen automatically:
 *
 *   redis   On Vercel (or anywhere) when Upstash Redis is connected, through
 *           KV_REST_API_URL + KV_REST_API_TOKEN or UPSTASH_REDIS_REST_URL +
 *           UPSTASH_REDIS_REST_TOKEN. Content, messages, accounts and uploaded
 *           images are kept in Redis, so they survive redeploys and are shared by
 *           every server instance.
 *   file    The default on a normal server or your own computer: JSON files in
 *           the /data folder (or the folder set in DATA_DIR). Back this folder up.
 *   memory  On Vercel without Redis. Nothing can be saved; the site shows its
 *           default content and the admin panel explains how to connect storage.
 *
 * Documents:
 *   HOT docs (content, admin, secret) are small and needed by almost every
 *   request, so they are loaded at start-up and kept in memory.
 *   COLD docs (messages, users) can grow large, so they are only loaded when a
 *   request needs them: call `await store.ensure(name)` before `read(name)`.
 *
 * Every document has its own version number in Redis. On each request the
 * server fetches all version numbers in one round trip and reloads only the
 * documents that another instance has changed. Saving a message therefore never
 * forces the homepage to download the whole message list again.
 *
 * read() is synchronous (it reads from an in-memory copy). write() updates that
 * copy at once and saves in the background; flush() waits until everything is
 * saved. The server calls flush() before every response.
 */
const fs = require('fs');
const path = require('path');

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const MODE = REDIS_URL && REDIS_TOKEN ? 'redis' : process.env.VERCEL ? 'memory' : 'file';

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

if (MODE === 'file') fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const HOT = ['content', 'admin', 'secret'];
const COLD = ['messages', 'users', 'attachments'];
const ATTACH_DIR = path.join(DATA_DIR, 'attachments');
if (MODE === 'file') fs.mkdirSync(ATTACH_DIR, { recursive: true });
const DOCS = HOT.concat(COLD);
const PREFIX = 'vx:';
const docKey = (d) => PREFIX + 'doc:' + d;
const verKey = (d) => PREFIX + 'ver:' + d;

/* ------------------------------------------------------------- redis client */

async function redis(commands) {
  const res = await fetch(REDIS_URL.replace(/\/$/, '') + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + REDIS_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error('Storage error (HTTP ' + res.status + ')');
  const out = await res.json();
  return out.map((r) => {
    if (r.error) throw new Error('Storage error: ' + r.error);
    return r.result;
  });
}

/* ------------------------------------------------------------------- state */

const cache = new Map();         // doc name -> parsed value (redis / memory)
const versions = new Map();      // doc name -> version this instance holds (redis)
const uploadCache = new Map();   // upload name -> { buf, mtimeMs } (memory only)
let pending = [];                // background saves not yet finished

function track(promise) {
  pending.push(promise);
  promise.catch(() => {}); // the error is reported by flush()
}

function file(name) {
  return path.join(DATA_DIR, name + '.json');
}

/* Load the given documents (and their version numbers) from Redis in one round trip. */
async function loadDocs(names) {
  if (!names.length) return;
  const cmds = [];
  names.forEach((d) => { cmds.push(['GET', verKey(d)], ['GET', docKey(d)]); });
  const out = await redis(cmds);
  names.forEach((d, i) => {
    const ver = Number(out[i * 2]) || 0;
    const raw = out[i * 2 + 1];
    if (raw == null) cache.delete(d);
    else cache.set(d, JSON.parse(raw));
    versions.set(d, ver);
  });
}

/* ------------------------------------------------------------------- API */

async function init() {
  if (MODE === 'redis') await loadDocs(HOT);
}

/* Pick up changes saved by other server instances. Reloads changed HOT docs and
   forgets changed COLD docs (they are reloaded the next time they are needed).
   Returns true when the site content changed. */
async function refresh() {
  if (MODE !== 'redis') return false;
  const out = await redis([['MGET', ...DOCS.map(verKey)]]);
  const remote = out[0] || [];
  const staleHot = [];
  DOCS.forEach((d, i) => {
    const ver = Number(remote[i]) || 0;
    if (!versions.has(d) || versions.get(d) === ver) return;
    if (HOT.includes(d)) staleHot.push(d);
    else { cache.delete(d); versions.delete(d); }
  });
  await loadDocs(staleHot);
  return staleHot.includes('content');
}

/* Make sure a COLD document is in memory before reading it. */
async function ensure(name) {
  if (MODE !== 'redis') return;
  if (!versions.has(name)) await loadDocs([name]);
}

function read(name, fallback) {
  const clone = (v) => (v === undefined || v === null ? (fallback === undefined ? null : structuredClone(fallback)) : structuredClone(v));
  if (MODE !== 'file') return clone(cache.get(name));
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return clone(undefined);
    throw err;
  }
}

function write(name, data) {
  if (MODE === 'file') {
    /* Write to a temporary file first, then rename, so a crash mid-write
       never leaves a half-written data file. */
    const target = file(name);
    const tmp = target + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, target);
    return;
  }
  cache.set(name, structuredClone(data));
  if (MODE === 'redis') {
    const before = versions.get(name) || 0;
    track(redis([['SET', docKey(name), JSON.stringify(data)], ['INCR', verKey(name)]]).then(([, v]) => {
      // If another instance saved in between, force a reload of this document next time.
      if (Number(v) === before + 1) versions.set(name, Number(v));
      else { versions.set(name, -1); if (COLD.includes(name)) { cache.delete(name); versions.delete(name); } }
    }));
  }
}

async function flush() {
  while (pending.length) {
    const list = pending;
    pending = [];
    await Promise.all(list);
  }
}

/* ---------- uploaded images ---------- */

function writeUpload(name, buf) {
  if (MODE === 'file') return fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  if (MODE === 'memory') return uploadCache.set(name, { buf, mtimeMs: Date.now() });
  track(redis([
    ['SET', PREFIX + 'upload:' + name, buf.toString('base64')],
    ['HSET', PREFIX + 'uploads', name, String(Date.now())],
  ]));
}

async function readUpload(name) {
  if (MODE === 'file') {
    try { return fs.readFileSync(path.join(UPLOAD_DIR, name)); } catch (_) { return null; }
  }
  if (MODE === 'memory') return uploadCache.has(name) ? uploadCache.get(name).buf : null;
  const [v] = await redis([['GET', PREFIX + 'upload:' + name]]);
  return v == null ? null : Buffer.from(v, 'base64');
}

async function listUploads() {
  if (MODE === 'file') {
    return fs.readdirSync(UPLOAD_DIR).map((name) => ({ name, mtimeMs: fs.statSync(path.join(UPLOAD_DIR, name)).mtimeMs }));
  }
  if (MODE === 'memory') return [...uploadCache].map(([name, u]) => ({ name, mtimeMs: u.mtimeMs }));
  const [flat] = await redis([['HGETALL', PREFIX + 'uploads']]);
  const out = [];
  for (let i = 0; i + 1 < (flat || []).length; i += 2) out.push({ name: flat[i], mtimeMs: Number(flat[i + 1]) || 0 });
  return out;
}

async function deleteUpload(name) {
  if (MODE === 'file') return fs.unlinkSync(path.join(UPLOAD_DIR, name));
  if (MODE === 'memory') return uploadCache.delete(name);
  await redis([['DEL', PREFIX + 'upload:' + name], ['HDEL', PREFIX + 'uploads', name]]);
}

/* ---------- attached documents (resumes, project briefs) ----------
   The file contents are stored here; their details (owner, name, size) are kept
   in the "attachments" document. Ids are random 32-character hex strings. */

const attachKey = (id) => PREFIX + 'att:' + id;
const attachMem = new Map();
const validAttachId = (id) => /^[a-f0-9]{32}$/.test(id);

function writeAttachment(id, buf) {
  if (!validAttachId(id)) throw new Error('Invalid attachment id');
  if (MODE === 'file') return fs.writeFileSync(path.join(ATTACH_DIR, id), buf);
  if (MODE === 'memory') return attachMem.set(id, buf);
  track(redis([['SET', attachKey(id), buf.toString('base64')]]));
}

async function readAttachment(id) {
  if (!validAttachId(id)) return null;
  if (MODE === 'file') {
    try { return fs.readFileSync(path.join(ATTACH_DIR, id)); } catch (_) { return null; }
  }
  if (MODE === 'memory') return attachMem.get(id) || null;
  const [v] = await redis([['GET', attachKey(id)]]);
  return v == null ? null : Buffer.from(v, 'base64');
}

async function deleteAttachments(ids) {
  const list = (ids || []).filter(validAttachId);
  if (!list.length) return;
  if (MODE === 'file') { list.forEach((id) => { try { fs.unlinkSync(path.join(ATTACH_DIR, id)); } catch (_) { /* already gone */ } }); return; }
  if (MODE === 'memory') { list.forEach((id) => attachMem.delete(id)); return; }
  await redis([['DEL', ...list.map(attachKey)]]);
}

/* ---------- rate limiting ---------- */

const hits = new Map();

/* Count one hit for key in a window of windowMs. Returns the number of hits in the current window. */
async function hit(key, windowMs) {
  if (MODE === 'redis') {
    try {
      const k = PREFIX + 'hit:' + key;
      const [, count] = await redis([['SET', k, '0', 'PX', String(windowMs), 'NX'], ['INCR', k]]);
      return Number(count) || 0;
    } catch (err) {
      console.error('Rate limit check failed:', err.message);
    }
  }
  const now = Date.now();
  if (hits.size > 5000) for (const [k, h] of hits) if (h.reset < now) hits.delete(k);
  let h = hits.get(key);
  if (!h || h.reset < now) { h = { count: 0, reset: now + windowMs }; hits.set(key, h); }
  h.count += 1;
  return h.count;
}

module.exports = {
  MODE,
  persistent: MODE !== 'memory',
  DATA_DIR,
  UPLOAD_DIR,
  init,
  refresh,
  ensure,
  read,
  write,
  flush,
  writeUpload,
  readUpload,
  listUploads,
  deleteUpload,
  writeAttachment,
  readAttachment,
  deleteAttachments,
  hit,
};
