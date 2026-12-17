const { startApp, users } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { apiRouter } = require('../src/api');
const { configureLayout } = require('../src/layout');
const { setupAuth } = require('../src/auth');
const { setupPages } = require('../src/pages');
const access = require('../src/access');
const { canLogIn } = require('../src/channelAccess');

// mod_only is in neither BOT_ADMINS nor DASHBOARD_ALLOWED_USERS (see helpers.js).
const outsider = users.modOnly;

let app;
test.before(async () => {
  configureLayout({ version: '9.9.9', liveReloadScript: '' });
  app = await startApp((a) => {
    setupAuth(a, 3000);
    a.use('/api', apiRouter);
    setupPages(a);
  });
});
test.after(() => app.close());

// Starts every test with nobody added on /admin.
test.beforeEach(() => {
  for (const entry of access.listAllowed()) {
    if (entry.source === 'site') access.removeAllowed(entry.login);
  }
});

const json = async (res) => ({ status: res.status, body: await res.json() });

// ---------- The store ----------

test('store: an added account may log in, and no longer once removed', () => {
  assert.equal(access.isAllowed(outsider.login), false);
  const entry = access.addAllowed('@Mod_Only', 'the_admin');
  assert.deepEqual([entry.login, entry.source, entry.addedBy], ['mod_only', 'site', 'the_admin']);
  assert.equal(access.isAllowed('MOD_ONLY'), true);
  assert.equal(access.isAdmin('mod_only'), false, 'allowed is not admin');
  assert.equal(canLogIn(outsider), true);

  assert.equal(access.removeAllowed('mod_only'), 'mod_only');
  assert.equal(access.isAllowed('mod_only'), false);
});

test('store: the list shows .env accounts too, marked by where they come from', () => {
  access.addAllowed('some_streamer', 'the_admin');
  const sources = Object.fromEntries(access.listAllowed().map((e) => [e.login, e.source]));
  assert.deepEqual(sources, { normal_user: 'env', other_user: 'env', some_streamer: 'site', the_admin: 'admin' });
});

test('store: mistakes and .env accounts are refused with a message', () => {
  assert.throws(() => access.addAllowed('no spaces!', 'the_admin'), /not a Twitch name/);
  assert.throws(() => access.addAllowed('the_admin', 'the_admin'), /bot admin/);
  assert.throws(() => access.addAllowed('normal_user', 'the_admin'), /already allowed in \.env/);
  access.addAllowed('some_streamer', 'the_admin');
  assert.throws(() => access.addAllowed('Some_Streamer', 'the_admin'), /already allowed/);

  assert.throws(() => access.removeAllowed('normal_user'), /remove it from DASHBOARD_ALLOWED_USERS/);
  assert.throws(() => access.removeAllowed('the_admin'), /change BOT_ADMINS/);
  assert.throws(() => access.removeAllowed('nobody_here'), (err) => err.status === 404);
});

// ---------- The API ----------

test('api: only bot admins can see and change the list', async () => {
  assert.equal((await app.request('/api/admin/allowed')).status, 401);
  assert.equal((await app.request('/api/admin/allowed', { as: 'normal' })).status, 403);
  const add = { method: 'POST', body: { login: 'some_streamer' } };
  assert.equal((await app.request('/api/admin/allowed', { as: 'normal', ...add })).status, 403);
  assert.equal(access.isAllowed('some_streamer'), false);
});

test('api: an admin adds and removes an account', async () => {
  const added = await json(await app.request('/api/admin/allowed', {
    as: 'admin', method: 'POST', body: { login: '@Some_Streamer' },
  }));
  assert.equal(added.status, 201);
  assert.deepEqual([added.body.allowed.login, added.body.allowed.addedBy], ['some_streamer', 'the_admin']);

  const list = await json(await app.request('/api/admin/allowed', { as: 'admin' }));
  assert.ok(list.body.allowed.some((e) => e.login === 'some_streamer' && e.source === 'site'));

  const env = await json(await app.request('/api/admin/allowed/normal_user', { as: 'admin', method: 'DELETE' }));
  assert.equal(env.status, 400);
  assert.match(env.body.error, /\.env/);

  const removed = await app.request('/api/admin/allowed/some_streamer', { as: 'admin', method: 'DELETE' });
  assert.equal(removed.status, 200);
  assert.equal((await app.request('/api/admin/allowed/some_streamer', { as: 'admin', method: 'DELETE' })).status, 404);
});

test('login: an added account gets its own channel, and is logged out once removed', async () => {
  // Not allowed and no moderator anywhere: logged out right away.
  assert.equal((await app.request('/api/me', { as: 'modOnly' })).status, 401);

  access.addAllowed(outsider.login, 'the_admin');
  const me = await json(await app.request('/api/me', { as: 'modOnly' }));
  assert.equal(me.status, 200);
  assert.equal(me.body.hasOwnChannel, true);
  assert.equal((await app.request('/mod_only/', { as: 'modOnly' })).status, 200);

  access.removeAllowed(outsider.login);
  assert.equal((await app.request('/api/me', { as: 'modOnly' })).status, 401);
});

test('page: /admin has the allowed accounts card, only for admins', async () => {
  const html = await (await app.request('/admin', { as: 'admin' })).text();
  assert.match(html, /id="allowed-add"/);
  assert.match(html, /id="allowed-list"/);
  assert.equal((await app.request('/admin', { as: 'normal' })).status, 403);
});
