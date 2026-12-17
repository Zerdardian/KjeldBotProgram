const { startApp, users } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { apiRouter } = require('../src/api');
const { configureLayout } = require('../src/layout');
const { setupAuth } = require('../src/auth');
const { setupPages } = require('../src/pages');
const moderators = require('../src/moderatorStore');
const { canLogIn, accessTo } = require('../src/channelAccess');
const channelStore = require('../src/bot/channelStore');
const commandStore = require('../src/bot/commandStore');

const normal = users.normal; // The streamer in these tests.

let app;
test.before(async () => {
  configureLayout({ version: '9.9.9', liveReloadScript: '' });
  channelStore.addChannel(normal);
  commandStore.addCommand(normal.id, 'discord', 'Join us!', 'normal_user');
  app = await startApp((a) => {
    setupAuth(a, 3000);
    a.use('/api', apiRouter);
    setupPages(a);
  });
});
test.after(() => app.close());

// Starts every test with an empty moderator list for normal_user.
test.beforeEach(() => {
  for (const m of moderators.listModerators(normal.id)) moderators.removeModerator(normal.id, m.login);
});

const json = async (res) => ({ status: res.status, body: await res.json() });
const h1 = (html) => (html.match(/<h1>(.*?)<\/h1>/) || [])[1];

// ---------- The store ----------

test('store: add with default permission, change, remove', () => {
  const added = moderators.addModerator(normal, '@Other_User');
  assert.deepEqual([added.login, added.permissions, added.hasLoggedIn], ['other_user', ['commands'], false]);

  // Kept in the standard order, without doubles.
  const changed = moderators.updateModerator(normal.id, 'other_user', ['chat', 'commands', 'chat']);
  assert.deepEqual(changed.permissions, ['commands', 'chat']);

  assert.equal(moderators.removeModerator(normal.id, 'other_user'), 'other_user');
  assert.deepEqual(moderators.listModerators(normal.id), []);
});

test('store: mistakes are refused with a message', () => {
  assert.throws(() => moderators.addModerator(normal, 'normal_user'), /yourself/);
  assert.throws(() => moderators.addModerator(normal, 'bad name!'), /not a Twitch name/);
  assert.throws(() => moderators.addModerator(normal, 'other_user', ['everything']), /Unknown permission/);
  assert.throws(() => moderators.addModerator(normal, 'other_user', 'commands'), /must be a list/);
  moderators.addModerator(normal, 'other_user');
  assert.throws(() => moderators.addModerator(normal, 'other_user'), /already a moderator/);
  assert.throws(() => moderators.updateModerator(normal.id, 'nobody', []), (err) => err.status === 404);
  assert.throws(() => moderators.removeModerator(normal.id, 'nobody'), (err) => err.status === 404);
});

test('store: the Twitch id is saved at the first login, then only that account counts', () => {
  moderators.addModerator(normal, 'someone');
  const first = { id: '100', login: 'someone', displayName: 'Someone' };
  assert.equal(moderators.channelsFor(first).length, 1, 'by name before the first login');

  moderators.rememberUser(first);
  assert.equal(moderators.listModerators(normal.id)[0].hasLoggedIn, true);

  // Someone else who later takes the name does not get access.
  assert.equal(moderators.channelsFor({ id: '200', login: 'someone', displayName: 'Someone' }).length, 0);

  // A rename keeps access, and the list shows the new name.
  const renamed = { id: '100', login: 'someone_new', displayName: 'Someone_New' };
  moderators.rememberUser(renamed);
  assert.equal(moderators.channelsFor(renamed).length, 1);
  assert.equal(moderators.listModerators(normal.id)[0].login, 'someone_new');
});

test('store: a streamer who renames keeps the channel name up to date', () => {
  moderators.addModerator(normal, 'other_user');
  moderators.rememberUser({ ...normal, login: 'normal_renamed', displayName: 'Normal_Renamed' });
  assert.equal(moderators.channelsFor(users.other)[0].login, 'normal_renamed');
  moderators.rememberUser(normal); // Back, for the other tests.
});

test('who may log in: allowed users, and moderators', () => {
  assert.equal(canLogIn(users.normal), true);
  assert.equal(canLogIn(users.modOnly), false);
  moderators.addModerator(normal, 'mod_only');
  assert.equal(canLogIn(users.modOnly), true);
  assert.equal(accessTo(users.modOnly, 'mod_only'), null, 'no channel of their own');
});

// ---------- The API ----------

test('API: a moderator can only use what they were given', async () => {
  moderators.addModerator(normal, 'other_user', ['commands']);
  const as = 'other';

  const list = await json(await app.request('/api/commands?channel=normal_user', { as }));
  assert.equal(list.status, 200);
  assert.equal(list.body.commands[0].name, 'discord');

  const added = await json(await app.request('/api/commands?channel=Normal_User', {
    as, method: 'POST', body: { name: 'socials', response: 'x.com' },
  }));
  assert.equal(added.status, 201);
  assert.equal(added.body.command.createdBy, 'other_user', 'saved as made by the moderator');
  assert.ok(commandStore.getCommand(normal.id, 'socials'), 'in the streamer\'s channel');
  commandStore.removeCommand(normal.id, 'socials');

  for (const [method, path, body] of [
    ['GET', '/api/regulars'],
    ['POST', '/api/bot/say', { message: 'hi' }],
    ['PUT', '/api/bot/channel', { sharedChatOwnOnly: false }],
    ['DELETE', '/api/bot/channel'],
    ['POST', '/api/bot/channel'],
    ['GET', '/api/moderators'],
  ]) {
    const res = await json(await app.request(`${path}?channel=normal_user`, { as, method, body }));
    assert.equal(res.status, 403, `${method} ${path}`);
  }
  assert.equal(channelStore.getChannel(normal.id).id, normal.id, 'the bot is still there');
});

test('API: chat and settings permissions', async () => {
  moderators.addModerator(normal, 'other_user', ['chat', 'settings']);
  const bot = await json(await app.request('/api/bot?channel=normal_user', { as: 'other' }));
  assert.equal(bot.status, 200);
  assert.deepEqual(bot.body.myChannel.messages, []);
  assert.deepEqual(bot.body.access, {
    channel: { id: normal.id, login: 'normal_user', displayName: 'Normal_User', profileImageUrl: '' },
    isOwner: false,
    permissions: ['chat', 'settings'],
  });

  const put = await json(await app.request('/api/bot/channel?channel=normal_user', {
    as: 'other', method: 'PUT', body: { sharedChatOwnOnly: false },
  }));
  assert.equal(put.status, 200);
  assert.equal(channelStore.getChannel(normal.id).sharedChatOwnOnly, false);
  channelStore.setSharedChatOwnOnly(normal.id, true);

  assert.equal((await app.request('/api/commands?channel=normal_user', { as: 'other' })).status, 403);
});

test('API: without the chat permission, the bot status has no chat messages', async () => {
  moderators.addModerator(normal, 'other_user', ['commands']);
  const bot = await json(await app.request('/api/bot?channel=normal_user', { as: 'other' }));
  assert.equal(bot.status, 200);
  assert.equal(bot.body.myChannel.messages, undefined);
  const own = await json(await app.request('/api/bot', { as: 'normal' }));
  assert.deepEqual(own.body.myChannel.messages, [], 'the streamer still gets them');
});

test('API: no access to channels you do not moderate', async () => {
  for (const as of ['other', 'admin']) {
    assert.equal((await app.request('/api/commands?channel=normal_user', { as })).status, 403, as);
  }
});

test('API: someone who is only a moderator has no channel of their own', async () => {
  moderators.addModerator(normal, 'mod_only');
  const own = await json(await app.request('/api/commands', { as: 'modOnly' }));
  assert.equal(own.status, 403);
  assert.match(own.body.error, /only help manage/);
  assert.equal((await app.request('/api/bot/channel', { as: 'modOnly', method: 'POST' })).status, 403);

  const me = await json(await app.request('/api/me', { as: 'modOnly' }));
  assert.equal(me.body.hasOwnChannel, false);
  assert.deepEqual(me.body.moderatorOf.map((c) => c.login), ['normal_user']);
});

test('API: the streamer manages the moderator list', async () => {
  const add = await json(await app.request('/api/moderators', {
    as: 'normal', method: 'POST', body: { login: 'other_user', permissions: ['regulars'] },
  }));
  assert.equal(add.status, 201);
  assert.deepEqual(add.body.moderator.permissions, ['regulars']);

  const list = await json(await app.request('/api/moderators', { as: 'normal' }));
  assert.deepEqual(list.body.moderators.map((m) => m.login), ['other_user']);
  assert.deepEqual(list.body.permissions, ['commands', 'regulars', 'counters', 'quotes', 'moderation', 'chat', 'settings']);

  const put = await json(await app.request('/api/moderators/other_user', {
    as: 'normal', method: 'PUT', body: { permissions: ['commands', 'regulars'] },
  }));
  assert.deepEqual(put.body.moderator.permissions, ['commands', 'regulars']);
  assert.equal((await app.request('/api/moderators', { as: 'normal', method: 'POST', body: { login: 'x', permissions: ['root'] } })).status, 400);

  assert.equal((await app.request('/api/moderators/other_user', { as: 'normal', method: 'DELETE' })).status, 200);
  assert.equal((await app.request('/api/commands?channel=normal_user', { as: 'other' })).status, 403, 'access is gone right away');
});

test('login: a removed moderator-only user is logged out on the next request', async () => {
  moderators.addModerator(normal, 'mod_only');
  assert.equal((await app.request('/api/me', { as: 'modOnly' })).status, 200);
  moderators.removeModerator(normal.id, 'mod_only');
  assert.equal((await app.request('/api/me', { as: 'modOnly' })).status, 401);
});

// ---------- The pages ----------

test('pages: a moderator gets the parts of the channel they may use', async () => {
  moderators.addModerator(normal, 'other_user', ['commands']);
  const commands = await (await app.request('/normal_user/commands', { as: 'other' })).text();
  assert.equal(h1(commands), 'Commands in Normal_User&#39;s channel');
  assert.match(commands, /id="command-add"/);
  assert.match(commands, /<section id="regulars" class="card" hidden>/);
  assert.match(commands, /data-channel="normal_user"/);
  assert.match(commands, /You are helping manage <strong>Normal_User<\/strong>/);
  assert.doesNotMatch(commands, /href="\/normal_user\/chat"/, 'no link to the chat page');

  assert.equal((await app.request('/normal_user/commands/discord', { as: 'other' })).status, 200);
  assert.equal((await app.request('/normal_user/', { as: 'other' })).status, 200);
  assert.equal((await app.request('/normal_user/chat', { as: 'other' })).status, 404);
  assert.equal((await app.request('/normal_user/moderators', { as: 'other' })).status, 404);
  assert.equal((await app.request('/normal_user/profile', { as: 'other' })).status, 404);

  moderators.updateModerator(normal.id, 'other_user', ['chat']);
  assert.equal((await app.request('/normal_user/chat', { as: 'other' })).status, 200);
  // Without commands or regulars: the public read-only list.
  assert.doesNotMatch(await (await app.request('/normal_user/commands', { as: 'other' })).text(), /id="command-add"/);
});

test('pages: the streamer has a Moderators page, and sees no channel bar', async () => {
  const res = await app.request('/normal_user/moderators', { as: 'normal' });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.equal(h1(html), 'Moderators');
  assert.match(html, /\/js\/moderators\.js/);
  assert.match(html, /value="commands" checked/);
  assert.match(html, /<a href="\/normal_user\/moderators" aria-current="page">Moderators<\/a>/);
  assert.doesNotMatch(html, /channel-bar/);
});

test('pages: your dashboard lists the channels you help manage', async () => {
  moderators.addModerator(normal, 'other_user', ['commands', 'chat']);
  const html = await (await app.request('/other_user/', { as: 'other' })).text();
  assert.match(html, /Channels you help manage/);
  assert.match(html, /<a href="\/normal_user\/"><strong>Normal_User<\/strong><\/a> <span class="muted">\(Commands, Chat\)<\/span>/);
});

test('pages: a moderator-only user gets a dashboard with just their channels', async () => {
  moderators.addModerator(normal, 'mod_only');
  const html = await (await app.request('/mod_only/', { as: 'modOnly' })).text();
  assert.equal(h1(html), 'Welcome, Mod_Only');
  assert.match(html, /href="\/normal_user\/"/);
  assert.doesNotMatch(html, /href="\/mod_only\/commands"/, 'no own commands in the menu');
  assert.doesNotMatch(html, /\/js\/home\.js/);
  assert.equal((await app.request('/mod_only/commands', { as: 'modOnly' })).status, 404);
});

test('pages: on someone else\'s channel, Exit in the header and the streamer in the footer', async () => {
  moderators.addModerator({ ...normal, profileImageUrl: 'https://static-cdn.jtvnw.net/jtv_user_pictures/n.png' },
    'other_user', ['commands', 'chat']);
  const html = await (await app.request('/normal_user/', { as: 'other' })).text();
  const header = html.split('<main')[0];
  const footer = html.split('<footer')[1];

  assert.match(header, /<strong>Other_User<\/strong>/, 'your own account stays in the header');
  assert.match(header, /<a class="button button--small exit-button" href="\/other_user\/"[^>]*>[^]*Exit<\/a>/);
  assert.doesNotMatch(header, /\/auth\/logout/, 'no Log out in the header');

  assert.match(footer, /src="https:\/\/static-cdn\.jtvnw\.net\/jtv_user_pictures\/n\.png"/, 'the streamer\'s picture');
  assert.match(footer, /<strong>Normal_User<\/strong><a href="https:\/\/www\.twitch\.tv\/normal_user"/);
  assert.match(footer, /Your access<\/span><span>Commands, Chat<\/span>/);
  assert.match(footer, /Logged in as <strong>Other_User<\/strong>/);
  assert.match(footer, /action="\/auth\/logout"/, 'Log out is in the footer');
  assert.match(html.split('<main')[1], /channel-bar__who"><img class="avatar avatar--small" src="https:\/\/static-cdn/);
});

test('store: the streamer\'s picture follows their login', () => {
  moderators.addModerator(normal, 'other_user');
  moderators.rememberUser({ ...normal, profileImageUrl: 'https://static-cdn.jtvnw.net/new.png' });
  assert.equal(moderators.channelsFor(users.other)[0].profileImageUrl, 'https://static-cdn.jtvnw.net/new.png');
});
