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

test('/: the main page for everyone, with a login or dashboard button', async () => {
  const loggedOut = await (await app.request('/')).text();
  assert.equal(h1(loggedOut), 'KjeldBot');
  assert.match(loggedOut, /What KjeldBot can do/);
  assert.match(loggedOut, /<a class="button button--twitch" href="\/auth\/twitch"><svg class="twitch-logo"[^]*?<\/svg>Log in with Twitch<\/a>/);

  const res = await app.request('/', { as: 'normal' });
  assert.equal(res.status, 200);
  const loggedIn = await res.text();
  assert.match(loggedIn, /What KjeldBot can do/);
  assert.match(loggedIn, /<a class="button" href="\/normal_user\/">Go to your dashboard<\/a>/);
});

test('/<username>/ is your dashboard', async () => {
  const html = await (await app.request('/normal_user/', { as: 'normal' })).text();
  assert.equal(h1(html), 'Welcome, Normal_User');
  assert.match(html, /KjeldBot v9\.9\.9/);
  assert.match(html, /\/js\/home\.js/);
});

test('/<username>/profile is your profile', async () => {
  const html = await (await app.request('/normal_user/profile', { as: 'normal' })).text();
  assert.equal(h1(html), 'Normal_User');
  assert.match(html, /twitch\.tv\/normal_user/);
});

test('menu shows Admin only to admins, and marks the current page', async () => {
  assert.doesNotMatch(await (await app.request('/normal_user/', { as: 'normal' })).text(), /href="\/admin"/);
  assert.match(await (await app.request('/the_admin/', { as: 'admin' })).text(), /href="\/admin"/);
  const html = await (await app.request('/Normal_User/Commands/', { as: 'normal' })).text();
  assert.match(html, /<a href="\/normal_user\/commands" aria-current="page">Commands<\/a>/);
  assert.equal((html.match(/aria-current/g) || []).length, 1);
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
  assert.equal((await app.request('/normal_user/profile', { as: 'other' })).status, 404);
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

test('/<username>/commands/<name>: the edit page, only for the owner', async () => {
  const res = await app.request('/normal_user/commands/discord', { as: 'normal' });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.equal(h1(html), '!discord');
  assert.match(html, /data-name="discord"/);
  assert.match(html, /\/js\/command\.js/);
  assert.match(html, /<a href="\/normal_user\/commands" aria-current="page">Commands<\/a>/, 'Commands is highlighted');

  assert.equal((await app.request('/normal_user/commands/discord', { as: 'other' })).status, 404);
  assert.equal((await app.request('/normal_user/commands/discord')).status, 302, 'logged out: log in first');
  assert.equal((await app.request('/normal_user/commands/nothere', { as: 'normal' })).status, 404);
  assert.equal((await app.request('/normal_user/commands/bad-name', { as: 'normal' })).status, 404);
});

test('/<username>/commands/!name goes on to the address without "!"', async () => {
  const res = await app.request('/Normal_User/commands/!discord', { as: 'normal' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/normal_user/commands/discord');
});

test('the public list shows who can use each command', async () => {
  commandStore.updateCommand(users.normal.id, 'discord', { allowed: ['vip', 'moderator'] });
  const html = await (await app.request('/normal_user/commands')).text();
  assert.match(html, /<td>VIPs, Moderators<\/td>/);
  commandStore.updateCommand(users.normal.id, 'discord', { allowed: ['everyone'] });
});

test('the public list shows the built-in commands that are on', async () => {
  const builtinStore = require('../src/bot/builtinCommands');
  let html = await (await app.request('/normal_user/commands')).text();
  assert.match(html, /!uptime/);
  builtinStore.setBuiltinEnabled(users.normal.id, 'uptime', false);
  html = await (await app.request('/normal_user/commands')).text();
  assert.doesNotMatch(html, /!uptime/);
  assert.match(html, /!game/);
});

test('built-in commands have an edit page too (marked as built-in)', async () => {
  const res = await app.request('/normal_user/commands/uptime', { as: 'normal' });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.equal(h1(html), '!uptime');
  assert.match(html, /data-kind="builtin"/);
  assert.match(await (await app.request('/normal_user/commands/discord', { as: 'normal' })).text(), /data-kind="custom"/);
  assert.equal((await app.request('/normal_user/commands/uptime', { as: 'other' })).status, 404);
});

// ---------- Header and footer: the logged-in account ----------

test('logged out: Log in with Twitch, with the Twitch logo, in the header and the footer', async () => {
  const html = await (await app.request('/')).text();
  const header = html.split('<main')[0];
  const footer = html.split('<footer')[1];
  assert.match(header, /button--twitch[^]*twitch-logo[^]*Log in with Twitch/);
  assert.match(footer, /Not logged in/);
  assert.match(footer, /button--twitch[^]*Log in with Twitch/);
  assert.match(footer, /KjeldBot v9\.9\.9/);
  assert.doesNotMatch(html, /Log out/);
});

test('your own pages: your picture and Log out in the header, your account in the footer', async () => {
  const html = await (await app.request('/normal_user/', { as: 'normal' })).text();
  const header = html.split('<main')[0];
  const footer = html.split('<footer')[1];
  // The test users have no picture: their initials.
  assert.match(header, /<a class="account" href="\/normal_user\/profile">[^]*avatar--initials" aria-hidden="true">NU<\/span>/);
  assert.match(header, /action="\/auth\/logout"/);
  assert.doesNotMatch(header, /Exit/);
  assert.match(footer, /Logged in as<\/span>\s*<strong>Normal_User<\/strong><a href="https:\/\/www\.twitch\.tv\/normal_user"/);
  assert.match(footer, /href="\/normal_user\/profile">Profile<\/a>/);
  assert.match(footer, /action="\/auth\/logout"/);
});

test('profile pictures: only from Twitch, else the initials', () => {
  const { avatarHtml } = require('../src/layout');
  assert.equal(
    avatarHtml({ displayName: 'Kjeld', profileImageUrl: 'https://static-cdn.jtvnw.net/jtv_user_pictures/k.png' }, 'large'),
    '<img class="avatar avatar--large" src="https://static-cdn.jtvnw.net/jtv_user_pictures/k.png" alt="">',
  );
  assert.match(avatarHtml({ displayName: 'Kjeld', profileImageUrl: 'https://evil.example.com/x.png' }), />K<\/span>$/);
  assert.match(avatarHtml({ displayName: 'some_long_name' }), />SL<\/span>$/);
});

test('logged in, the menu is a hamburger menu with the pages, your account and Log out', async () => {
  const html = await (await app.request('/normal_user/commands', { as: 'normal' })).text();
  const header = html.split('<main')[0];
  assert.match(header, /<details class="menu">\s*<summary class="menu__button" aria-label="Menu">/);
  const panel = header.split('class="menu__panel"')[1];
  assert.match(panel, /href="\/normal_user\/profile"/);
  assert.match(panel, /<a href="\/normal_user\/commands" aria-current="page">Commands<\/a>/);
  assert.match(panel, /action="\/auth\/logout"/);
  assert.match(html, /<script src="\/js\/menu\.js" defer><\/script>/);
  // Logged out there is nothing to fold away: just the login button.
  assert.doesNotMatch((await (await app.request('/')).text()).split('<main')[0], /class="menu"/);
});
