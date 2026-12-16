require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { SqliteSessionStore } = require('../src/db/sessionStore');
const { db } = require('../src/db');

const store = new SqliteSessionStore();
// The store uses callbacks; this turns them into promises.
const call = (method, ...args) => new Promise((resolve, reject) => {
  store[method](...args, (err, value) => (err ? reject(err) : resolve(value)));
});
const inOneMinute = () => new Date(Date.now() + 60_000);

test('a saved session can be read back', async () => {
  await call('set', 'alive', { cookie: { expires: inOneMinute() }, user: { login: 'someone' } });
  assert.deepEqual((await call('get', 'alive')).user, { login: 'someone' });
});

test('an expired session is gone, and cleanup removes it', async () => {
  await call('set', 'old', { cookie: { expires: new Date(Date.now() - 1000) }, user: {} });
  assert.equal(await call('get', 'old'), null);
  store.cleanup();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE sid = 'old'").get().n, 0);
});

test('destroy removes a session', async () => {
  await call('set', 'bye', { cookie: { expires: inOneMinute() } });
  await call('destroy', 'bye');
  assert.equal(await call('get', 'bye'), null);
});

test('touch extends a session', async () => {
  await call('set', 'short', { cookie: { expires: new Date(Date.now() + 1000) } });
  const later = new Date(Date.now() + 3_600_000);
  await call('touch', 'short', { cookie: { expires: later } });
  const row = db.prepare("SELECT expires_at FROM sessions WHERE sid = 'short'").get();
  assert.equal(row.expires_at, later.getTime());
});
