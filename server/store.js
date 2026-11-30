'use strict';
/*
 * Site data storage.
 *
 * Three backends, chosen automatically:
 *
 *   redis   On Vercel (or anywhere) when Upstash Redis is connected, through
 *           KV_REST_API_URL + KV_REST_API_TOKEN or UPSTASH_REDIS_REST_URL +
 *           UPSTASH_REDIS_REST_TOKEN. Content, messages, the admin account and
 *           uploaded images are kept in Redis, so they survive redeploys and are
 *           shared by every server instance.
 *   file    The default on a normal server or your own computer: JSON files in
 *           the /data folder (or the folder set in DATA_DIR). Back this folder up.
 *   memory  On Vercel without Redis. Nothing can be saved; the site shows its
 *           default content and the admin panel explains how to connect storage.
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

const DOCS = ['content', 'messages', 'admin', 'secret'];
const PREFIX = 'vx:';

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
const uploadCache = new Map();   // upload name -> { buf, mtimeMs } (memory only)
let rev = -1;                    // last storage revision this instance has seen (redis)
let pending = [];                // background saves not yet finished

function track(promise) {
  pending.push(promise);
  promise.catch(() => {}); // the error is reported by flush()
}

function file(name) {
  return path.join(DATA_DIR, name + '.json');
}

async function loadAll() {
  const [r, ...values] = await redis([['GET', PREFIX + 'rev'], ...DOCS.map((d) => ['GET', PREFIX + 'doc:' + d])]);
  DOCS.forEach((d, i) => {
    if (values[i] == null) cache.delete(d);
    else cache.set(d, JSON.parse(values[i]));
  });
  rev = Number(r) || 0;
}

/* --------------------------------------------------------------------- API */

async function init() {
  if (MODE === 'redis') await loadAll();
}

/* Reload from storage if another server instance has saved since. Returns true when something changed. */
async function refresh() {
  if (MODE !== 'redis') return false;
  const [r] = await redis([['GET', PREFIX + 'rev']]);
  if ((Number(r) || 0) === rev) return false;
  await loadAll();
  return true;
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
    const before = rev;
    track(redis([['SET', PREFIX + 'doc:' + name, JSON.stringify(data)], ['INCR', PREFIX + 'rev']]).then(([, r]) => {
      // If another instance saved in between, force a full reload on the next request.
      rev = Number(r) === before + 1 ? Number(r) : -1;
    }));
  }
}

async function flush() {
  const list = pending;
  pending = [];
  await Promise.all(list);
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
  read,
  write,
  flush,
  writeUpload,
  readUpload,
  listUploads,
  deleteUpload,
  hit,
};
