'use strict';
/*
 * Simple JSON file storage.
 * All site data lives in the /data folder (or the folder set in the DATA_DIR
 * environment variable). Back this folder up: it holds your content,
 * messages, uploaded images and the admin account.
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function file(name) {
  return path.join(DATA_DIR, name + '.json');
}

function read(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback === undefined ? null : structuredClone(fallback);
    throw err;
  }
}

/* Write to a temporary file first, then rename, so a crash mid-write
   never leaves a half-written data file. */
function write(name, data) {
  const target = file(name);
  const tmp = target + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, target);
}

module.exports = { DATA_DIR, UPLOAD_DIR, read, write };
