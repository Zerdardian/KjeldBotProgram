const { startApp, users } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { apiRouter } = require('../src/api');
const { configureLayout } = require('../src/layout');
const { setupAuth } = require('../src/auth');
const { setupPages } = require('../src/pages');
const moderators = require('../src/moderatorStore');
const channelStore = require('../src/bot/channelStore');
const commandStore = require('../src/bot/commandStore');
const counters = require('../src/bot/counterStore');
const quotes = require('../src/bot/quoteStore');

const normal = users.normal;

let app;
test.before(async () => {
  configureLayout({ version: '9.9.9', liveReloadScript: '' });
  channelStore.addChannel(normal);
  commandStore.addCommand(normal.id, 'discord', 'Join!', 'x');
  commandStore.updateCommand(normal.id, 'discord', { timer: { minutes: 10 } });
  counters.addCounter(normal.id, 'deaths', 'x', { value: 3 });
  quotes.addQuote(normal.id, 'Hello', 'x');
  moderators.addModerator(normal, 'mod_only', ['counters']);
  app = await startApp((a) => {
    setupAuth(a, 3000);
    a.use('/api', apiRouter);
    setupPages(a);
  });
});
test.after(() => app.close());

test('api: the streamer gets every part of the dashboard', async () => {
  const data = await (await app.request('/api/dashboard', { as: 'normal' })).json();
  assert.deepEqual(data.totals, { commands: 1, timers: 1, counters: 1, quotes: 1, regulars: 0, filters: 0 });
  assert.deepEqual(data.counters.map((c) => [c.name, c.value]), [['deaths', 3]]);
  assert.deepEqual(data.events, []);
  assert.deepEqual(data.moderation, { recent: [], problem: null });
  assert.equal(data.stream, null, 'no bot account in the tests');
  assert.equal(data.bot.myChannel.login, 'normal_user');
  assert.equal('messages' in data.bot.myChannel, false, 'chat is sent separately');
});

test('api: a moderator only gets the parts of their permissions', async () => {
  const data = await (await app.request('/api/dashboard?channel=normal_user', { as: 'modOnly' })).json();
  assert.deepEqual(data.totals, { counters: 1 });
  assert.equal(data.counters.length, 1);
  assert.equal(data.events, null);
  assert.equal(data.moderation, null);
  assert.equal(data.chat, null);
});

test('pages: the dashboard and settings are separate pages', async () => {
  const dashboard = await (await app.request('/normal_user/', { as: 'normal' })).text();
  assert.match(dashboard, /id="totals"/);
  assert.doesNotMatch(dashboard, /id="timezone-form"/);
  const settings = await (await app.request('/normal_user/settings', { as: 'normal' })).text();
  assert.match(settings, /id="channel-add"/);
  assert.match(settings, /href="\/normal_user\/settings" aria-current="page"/);
  // A moderator without Bot settings: no settings page.
  assert.equal((await app.request('/normal_user/settings', { as: 'modOnly' })).status, 404);
  assert.equal((await app.request('/normal_user/', { as: 'modOnly' })).status, 200);
});
