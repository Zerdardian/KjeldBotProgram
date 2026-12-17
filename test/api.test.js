const { startApp, users } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { apiRouter } = require('../src/api');

let app;
test.before(async () => {
  app = await startApp((a) => a.use('/api', apiRouter));
});
test.after(() => app.close());

const json = async (res) => ({ status: res.status, body: await res.json() });

test('status is public; the rest needs a login', async () => {
  const status = await json(await app.request('/api/status'));
  assert.equal(status.status, 200);
  assert.equal(status.body.bot.connected, false);
  for (const path of ['/api/me', '/api/bot', '/api/commands']) {
    assert.equal((await app.request(path)).status, 401, path);
  }
});

test('commands: add, change and remove in your own channel', async () => {
  let res = await json(await app.request('/api/commands', { as: 'normal', method: 'POST', body: { name: '!Socials', response: 'x.com/me' } }));
  assert.equal(res.status, 201);
  assert.equal(res.body.command.name, 'socials');

  res = await json(await app.request('/api/commands/socials', { as: 'normal', method: 'PUT', body: { enabled: false } }));
  assert.equal(res.body.command.enabled, false);
  res = await json(await app.request('/api/commands/socials', { as: 'normal', method: 'PUT', body: { response: 'new', enabled: true } }));
  assert.deepEqual([res.body.command.response, res.body.command.enabled], ['new', true]);

  assert.equal((await app.request('/api/commands/socials', { as: 'normal', method: 'PUT', body: {} })).status, 400);
  assert.equal((await app.request('/api/commands', { as: 'normal', method: 'POST', body: { name: 'socials', response: 'dup' } })).status, 400);
});

test('commands: other users cannot see or change yours', async () => {
  const theirs = await json(await app.request('/api/commands', { as: 'other' }));
  assert.deepEqual(theirs.body.commands, []);
  assert.equal((await app.request('/api/commands/socials', { as: 'other', method: 'PUT', body: { response: 'hijack' } })).status, 404);
  assert.equal((await app.request('/api/commands/socials', { as: 'other', method: 'DELETE' })).status, 404);
  const mine = await json(await app.request('/api/commands', { as: 'normal' }));
  assert.equal(mine.body.commands[0].response, 'new');
});

test('commands: removing one that does not exist is a 404', async () => {
  assert.equal((await app.request('/api/commands/socials', { as: 'normal', method: 'DELETE' })).status, 200);
  assert.equal((await app.request('/api/commands/socials', { as: 'normal', method: 'DELETE' })).status, 404);
});

test('Shared Chat setting: only for your own channel, once the bot is in it', async () => {
  const put = (as, body) => app.request('/api/bot/channel', { as, method: 'PUT', body });
  assert.equal((await put('normal', { sharedChatOwnOnly: false })).status, 404); // Bot not in it yet.

  require('../src/bot/channelStore').addChannel(users.normal);
  assert.equal((await put('normal', { sharedChatOwnOnly: 'no' })).status, 400);
  const res = await json(await put('normal', { sharedChatOwnOnly: false }));
  assert.equal(res.status, 200);
  assert.equal(res.body.myChannel.sharedChatOwnOnly, false);

  assert.equal((await put('other', { sharedChatOwnOnly: false })).status, 404); // Not their channel.
  const theirs = await json(await app.request('/api/bot', { as: 'normal' }));
  assert.equal(theirs.body.myChannel.sharedChatOwnOnly, false);
});

test('bot start/stop are for admins only', async () => {
  assert.equal((await app.request('/api/bot/start', { as: 'normal', method: 'POST' })).status, 403);
  assert.equal((await app.request('/api/bot/stop', { as: 'normal', method: 'POST' })).status, 403);
  // An admin can, but without a bot account the bot cannot start yet.
  const res = await json(await app.request('/api/bot/start', { as: 'admin', method: 'POST' }));
  assert.equal(res.status, 400);
  assert.match(res.body.error, /bot account/);
});

test('unknown API addresses and broken JSON get JSON errors', async () => {
  const missing = await json(await app.request('/api/nope'));
  assert.deepEqual([missing.status, missing.body.error], [404, 'Not found']);
  const broken = await app.request('/api/commands', {
    as: 'normal', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: undefined,
  });
  assert.ok(broken.status < 500);
});

test('commands: one command with all its settings, and changing them', async () => {
  await app.request('/api/commands', { as: 'normal', method: 'POST', body: { name: 'discord', response: 'Join!' } });
  let res = await json(await app.request('/api/commands/discord', { as: 'normal' }));
  assert.deepEqual([res.body.command.cooldown, res.body.command.allowed], [5, ['everyone']]);

  res = await json(await app.request('/api/commands/discord', {
    as: 'normal', method: 'PUT', body: { cooldown: 30, allowed: ['regular'], keywords: ['Discord'] },
  }));
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.command.cooldown, res.body.command.allowed, res.body.command.keywords], [30, ['regular'], ['discord']]);

  res = await json(await app.request('/api/commands/discord', { as: 'normal', method: 'PUT', body: { cooldown: 'soon' } }));
  assert.equal(res.status, 400);
  assert.match(res.body.error, /cooldown/);

  assert.equal((await app.request('/api/commands/discord', { as: 'other' })).status, 404);
  assert.equal((await app.request('/api/commands/nothere', { as: 'normal' })).status, 404);
});

test('regulars: add, list and remove, per channel', async () => {
  let res = await json(await app.request('/api/regulars', { as: 'normal', method: 'POST', body: { login: '@Some_Viewer' } }));
  assert.deepEqual([res.status, res.body.login], [201, 'some_viewer']);
  assert.equal((await app.request('/api/regulars', { as: 'normal', method: 'POST', body: { login: 'some_viewer' } })).status, 400);
  assert.equal((await app.request('/api/regulars', { as: 'normal', method: 'POST', body: { login: 'not a name!' } })).status, 400);

  res = await json(await app.request('/api/regulars', { as: 'normal' }));
  assert.deepEqual(res.body.regulars.map((r) => r.login), ['some_viewer']);
  res = await json(await app.request('/api/regulars', { as: 'other' }));
  assert.deepEqual(res.body.regulars, []);

  assert.equal((await app.request('/api/regulars/some_viewer', { as: 'other', method: 'DELETE' })).status, 404);
  assert.equal((await app.request('/api/regulars/some_viewer', { as: 'normal', method: 'DELETE' })).status, 200);
});

test('built-in commands: listed with on/off, and only on/off can change', async () => {
  let res = await json(await app.request('/api/builtins', { as: 'normal' }));
  const names = res.body.builtins.map((b) => b.name);
  assert.ok(['ping', 'commands', 'uptime', 'game', 'title', 'so'].every((n) => names.includes(n)));
  assert.ok(res.body.builtins.every((b) => b.enabled && b.says && b.does));

  res = await json(await app.request('/api/builtins/uptime', { as: 'normal', method: 'PUT', body: { enabled: false } }));
  assert.deepEqual([res.status, res.body.builtin.enabled], [200, false]);
  res = await json(await app.request('/api/builtins', { as: 'normal' }));
  assert.equal(res.body.builtins.find((b) => b.name === 'uptime').enabled, false);
  res = await json(await app.request('/api/builtins', { as: 'other' }));
  assert.equal(res.body.builtins.find((b) => b.name === 'uptime').enabled, true, 'per channel');

  assert.equal((await app.request('/api/builtins/uptime', { as: 'normal', method: 'PUT', body: { says: 'hacked' } })).status, 400);
  assert.equal((await app.request('/api/builtins/nope', { as: 'normal', method: 'PUT', body: { enabled: false } })).status, 404);
});

test('built-in commands: one with its settings; the text cannot change', async () => {
  let res = await json(await app.request('/api/builtins/title', { as: 'normal' }));
  assert.deepEqual([res.status, res.body.builtin.cooldown, res.body.builtin.editable], [200, 5, ['cooldown', 'allowed', 'keywords']]);

  res = await json(await app.request('/api/builtins/title', {
    as: 'normal', method: 'PUT', body: { cooldown: 60, allowed: ['moderator'], keywords: ['title'] },
  }));
  assert.deepEqual([res.status, res.body.builtin.cooldown, res.body.builtin.allowed], [200, 60, ['moderator']]);

  res = await json(await app.request('/api/builtins/title', { as: 'normal', method: 'PUT', body: { response: 'mine' } }));
  assert.equal(res.status, 400);
  assert.match(res.body.error, /fixed/);
  assert.equal((await app.request('/api/builtins/command', { as: 'normal', method: 'PUT', body: { allowed: ['everyone'] } })).status, 400);
  assert.equal((await app.request('/api/builtins/nope', { as: 'normal' })).status, 404);
  assert.equal((await app.request('/api/builtins/title', { as: 'normal', method: 'DELETE' })).status, 404, 'built-ins cannot be removed');
});
