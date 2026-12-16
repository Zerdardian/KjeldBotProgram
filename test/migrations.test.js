// The migrations on a real database file in a temporary folder, with old JSON files
// to import. This file does not use helpers.js: it needs its own DATABASE_PATH.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kjeldbot-test-'));
process.env.DATABASE_PATH = path.join(dir, 'kjeldbot.db');
process.env.TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);

// Old (before v0.4.0) data files, one with a BOM like Notepad writes.
fs.writeFileSync(path.join(dir, 'channels.json'), '﻿' + JSON.stringify([
  { id: '100', login: 'streamer_a', displayName: 'StreamerA', addedAt: '2026-12-01T10:00:00.000Z' },
]));
fs.writeFileSync(path.join(dir, 'bot-token.json'), JSON.stringify({
  accessToken: 'old-access', refreshToken: 'old-refresh', botId: '7', botLogin: 'testbot',
}));

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a new database runs every migration and imports the old files', () => {
  const { db } = require('../src/db');
  const migrations = require('../src/db/migrations');
  assert.equal(db.pragma('user_version', { simple: true }), migrations.length);

  const channels = require('../src/bot/channelStore').loadChannels();
  assert.deepEqual(channels.map((c) => [c.id, c.login, c.addedAt]), [['100', 'streamer_a', '2026-12-01 10:00:00']]);

  assert.ok(fs.existsSync(path.join(dir, 'channels.json.bak')));
  assert.ok(!fs.existsSync(path.join(dir, 'channels.json')));
});

test('imported tokens are encrypted in the database, and load back', () => {
  const { db } = require('../src/db');
  const row = db.prepare('SELECT access_token, refresh_token FROM bot_account').get();
  assert.match(row.access_token, /^enc:v1:/);
  assert.match(row.refresh_token, /^enc:v1:/);
  const token = require('../src/bot/tokenStore').loadToken();
  assert.deepEqual(token, { accessToken: 'old-access', refreshToken: 'old-refresh', botId: '7', botLogin: 'testbot' });
});

test('opening the database again runs nothing twice', () => {
  require('../src/db').db.close();
  for (const key of Object.keys(require.cache)) {
    if (key.includes(`${path.sep}src${path.sep}`)) delete require.cache[key];
  }
  const { db } = require('../src/db');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM channels').get().n, 1);
  db.close();
});
