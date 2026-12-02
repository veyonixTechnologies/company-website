'use strict';
/*
 * Create or reset the admin account.
 *
 *   npm run create-admin
 *
 * You will be asked for a username and password. Running it again replaces
 * the existing account, which is how you reset a forgotten password.
 *
 * For hosting platforms without an interactive terminal, set the
 * ADMIN_USERNAME and ADMIN_PASSWORD environment variables and run the same command.
 */
const readline = require('readline');
const store = require('./store');
const { hashPassword } = require('./password');

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); resolve(answer); }));
}

function askHidden(question) {
  if (!process.stdin.isTTY) return ask(question);
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(1); }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

(async () => {
  let username = process.env.ADMIN_USERNAME;
  let password = process.env.ADMIN_PASSWORD;

  if (!username) username = (await ask('Admin username (default: admin): ')).trim() || 'admin';
  if (!password) {
    password = await askHidden('Admin password (at least 8 characters): ');
    const confirm = await askHidden('Repeat password: ');
    if (password !== confirm) {
      console.error('Passwords do not match. Nothing was changed.');
      process.exit(1);
    }
  }

  if (!/^[A-Za-z0-9._@-]{3,60}$/.test(username)) {
    console.error('Username must be 3 to 60 characters: letters, numbers, @, dot, dash or underscore.');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('Password must be at least 8 characters. Nothing was changed.');
    process.exit(1);
  }

  await store.init();
  store.write('admin', { username, passwordHash: await hashPassword(password), updatedAt: new Date().toISOString() });
  await store.flush();
  console.log(`Admin account "${username}" saved. Sign in at /admin`);
  console.log('Where the data is saved: ' + (store.MODE === 'redis' ? 'Redis' : store.DATA_DIR));
})();
