'use strict';
/* Password hashing with Node's built-in scrypt. Passwords are never stored in plain text. */
const crypto = require('crypto');

const PARAMS = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16);
    crypto.scrypt(String(password), salt, KEYLEN, PARAMS, (err, key) => {
      if (err) return reject(err);
      resolve(`scrypt$${salt.toString('hex')}$${key.toString('hex')}`);
    });
  });
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return Promise.resolve(false);
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  return new Promise((resolve) => {
    crypto.scrypt(String(password), salt, KEYLEN, PARAMS, (err, key) => {
      if (err) return resolve(false);
      resolve(expected.length === key.length && crypto.timingSafeEqual(expected, key));
    });
  });
}

module.exports = { hashPassword, verifyPassword };
