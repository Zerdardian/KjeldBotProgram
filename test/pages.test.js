const { startApp, users } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { configureLayout } = require('../src/layout');
const { setupAuth } = require('../src/auth');
const { setupPages } = require('../src/pages');
const channelStore = require('../src/bot/channelStore');
const commandStore = require('../src/bot/commandStore');

let app;
test.before(async () => {
  configureLayout({ version: '9.9.9', liveReloadScript: '' });
  // normal_user has the bot, with one command on, one off, and one with HTML in it.
  channelStore.addChannel({ id: users.normal.id, login: 'normal_user', displayName: 'Normal_User' });
  commandStore.addCommand(users.normal.id, 'discord', 'Join us!', 'x');
  commandStore.addCommand(users.normal.id, 'secret', 'Hidden', 'x');
  commandStore.setEnabled(users.normal.id, 'secret', false);
  commandStore.addCommand(users.normal.id, 'html', '<script>alert(1)</script>', 'x');

  app = await startApp((a) => {
    setupAuth(a, 3000);
    a.get('/test/return-to', (req, res) => res.json(req.session.returnTo || null));
    a.get('/test/crash', () => { throw new Error('SECRET detail'); });
    setupPages(a);
  });
});
test.after(() => app.close());

const h1 = (html) => (html.match(/<h1>(.*?)<\/h1>/) || [])[1];

test('home page: welcome when logged out, dashboard when logged in', async () => {
  assert.equal(h1(await (await app.request('/')).text()), 'KjeldBot');
  const html = await (await app.request('/', { as: 'normal' })).text();
  assert.equal(h1(html), 'Welcome, Normal_User');
  assert.match(html, /KjeldBot v9\.9\.9/);
  assert.match(html, /\/js\/home\.js/);
});

test('menu shows Admin only to admins', async () => {
  assert.doesNotMatch(await (await app.request('/', { as: 'normal' })).text(), /href="\/admin"/);
  assert.match(await (await app.request('/', { as: 'admin' })).text(), /href="\/admin"/);
});

test('/admin: admins only (403), logged out goes to login', async () => {
  assert.equal((await app.request('/admin', { as: 'admin' })).status, 200);
  const denied = await app.request('/admin', { as: 'normal' });
  assert.equal(denied.status, 403);
  assert.equal(h1(await denied.text()), '403: No access');
  const anon = await app.request('/admin');
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.get('location'), '/auth/twitch');
});

test('own pages work; other people\'s private pages are 404', async () => {
  assert.equal((await app.request('/normal_user/chat', { as: 'normal' })).status, 200);
  assert.equal((await app.request('/Normal_User/', { as: 'normal' })).status, 200);
  assert.equal((await app.request('/normal_user/chat', { as: 'other' })).status, 404);
  assert.equal((await app.request('/normal_user/', { as: 'other' })).status, 404);
  assert.equal((await app.request('/normal_user/chat')).status, 302);
});

test('commands page: the owner gets the editor', async () => {
  const html = await (await app.request('/normal_user/commands', { as: 'normal' })).text();
  assert.match(html, /id="command-add"/);
  assert.match(html, /\/js\/commands\.js/);
});

test('commands page: everyone else gets a read-only list of commands that are on', async () => {
  for (const as of ['other', undefined]) {
    const res = await app.request('/normal_user/commands', { as });
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.doesNotMatch(html, /id="command-add"/, 'no editor');
    assert.doesNotMatch(html, /\/js\/commands\.js/, 'no editor script');
    assert.match(html, /!discord/);
    assert.doesNotMatch(html, /!secret/, 'disabled commands are hidden');
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/, 'text is escaped');
  }
});

test('commands page: logged out gets a login link back to the page, logged in does not', async () => {
  assert.match(await (await app.request('/normal_user/commands')).text(), /returnTo=%2Fnormal_user%2Fcommands/);
  assert.doesNotMatch(await (await app.request('/normal_user/commands', { as: 'other' })).text(), /returnTo=/);
});

test('commands page: a channel without the bot is 404', async () => {
  assert.equal((await app.request('/other_user/commands')).status, 404);
});

test('/auth/twitch?returnTo only accepts addresses on this site', async () => {
  async function returnToAfter(value) {
    const start = await app.request(`/auth/twitch?returnTo=${encodeURIComponent(value)}`);
    const cookie = (start.headers.get('set-cookie') || '').split(';')[0];
    return (await app.request('/test/return-to', { headers: { cookie } })).json();
  }
  assert.equal(await returnToAfter('/normal_user/commands'), '/normal_user/commands');
  assert.equal(await returnToAfter('//evil.example.com'), null);
  assert.equal(await returnToAfter('https://evil.example.com'), null);
});

test('error pages: 400, 404 and 500 without leaking details', async () => {
  const cancelled = await app.request('/auth/twitch/callback?error=access_denied');
  assert.equal(cancelled.status, 400);
  assert.match(h1(await cancelled.text()), /^400/);

  const missing = await app.request('/does/not/exist');
  assert.equal(missing.status, 404);
  assert.equal(h1(await missing.text()), '404: Page not found');

  const crash = await app.request('/test/crash');
  const html = await crash.text();
  assert.equal(crash.status, 500);
  assert.equal(h1(html), '500: Something went wrong');
  assert.doesNotMatch(html, /SECRET detail/);
});
