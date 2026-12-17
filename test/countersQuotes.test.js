const { startApp, users } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleChatMessage } = require('../src/bot/chatCommands');
const counters = require('../src/bot/counterStore');
const quotes = require('../src/bot/quoteStore');
const commandStore = require('../src/bot/commandStore');
const builtins = require('../src/bot/builtinCommands');
const channelStore = require('../src/bot/channelStore');
const moderators = require('../src/moderatorStore');
const { apiRouter } = require('../src/api');
const { configureLayout } = require('../src/layout');
const { setupAuth } = require('../src/auth');
const { setupPages } = require('../src/pages');

const normal = users.normal; // The streamer, id '2'.
const CH = normal.id;

// Starts every test with no counters, quotes or commands.
test.beforeEach(() => {
  for (const c of counters.listCounters(CH)) counters.removeCounter(CH, c.name);
  for (const q of quotes.listQuotes(CH)) quotes.removeQuote(CH, q.number);
  for (const c of commandStore.listCommands(CH)) commandStore.removeCommand(CH, c.name);
});

// One chat message. as: 'viewer', 'mod' or 'streamer'.
async function chat(text, { as = 'viewer', info = null } = {}) {
  const badges = { viewer: [], mod: [{ set_id: 'moderator' }], streamer: [{ set_id: 'broadcaster' }] }[as];
  const replies = [];
  await handleChatMessage({
    broadcaster_user_id: CH,
    broadcaster_user_login: normal.login,
    broadcaster_user_name: normal.displayName,
    chatter_user_id: as === 'streamer' ? CH : '77',
    chatter_user_login: as,
    chatter_user_name: as === 'streamer' ? normal.displayName : as,
    badges,
    message: { text },
  }, async (reply) => { replies.push(reply); }, info);
  return replies;
}

// ---------- Counters: store ----------

test('counter store: add, change, and the rules', () => {
  const added = counters.addCounter(CH, '!Deaths', 'normal_user');
  assert.deepEqual([added.name, added.value, added.response, added.allowed], ['deaths', 0, 'Deaths: {value}', ['moderator']]);
  assert.equal(counters.addToCounter(CH, 'deaths', 5).value, 5);
  assert.equal(counters.addToCounter(CH, 'deaths', -7).value, -2);
  assert.equal(counters.updateCounter(CH, 'deaths', { value: 10, allowed: ['moderator', 'vip'] }).allowed.join(), 'vip,moderator', 'in the standard order');

  assert.throws(() => counters.addCounter(CH, 'deaths', 'x'), /already exists/);
  assert.throws(() => counters.addCounter(CH, 'quote', 'x'), /built-in/);
  commandStore.addCommand(CH, 'discord', 'Join!', 'x');
  assert.throws(() => counters.addCounter(CH, 'discord', 'x'), /already a command/);
  assert.throws(() => commandStore.addCommand(CH, 'deaths', 'Hi', 'x'), /already a counter/);
  assert.throws(() => counters.updateCounter(CH, 'deaths', { value: 1.5 }), /whole number/);
  assert.throws(() => counters.updateCounter(CH, 'nope', { value: 1 }), (err) => err.status === 404);
});

// ---------- Counters: chat ----------

test('chat: !deaths shows it; a mod changes it with +1, -1, +5, =10, reset', async () => {
  counters.addCounter(CH, 'deaths', 'x');
  assert.deepEqual(await chat('!deaths'), ['Deaths: 0']);
  assert.deepEqual(await chat('!deaths +1', { as: 'mod' }), ['Deaths: 1']);
  assert.deepEqual(await chat('!deaths +', { as: 'mod' }), ['Deaths: 2']);
  assert.deepEqual(await chat('!deaths +5', { as: 'mod' }), ['Deaths: 7']);
  assert.deepEqual(await chat('!deaths -1', { as: 'streamer' }), ['Deaths: 6']);
  assert.deepEqual(await chat('!deaths =10', { as: 'mod' }), ['Deaths: 10']);
  assert.deepEqual(await chat('!deaths reset', { as: 'mod' }), ['Deaths: 0']);
});

test('chat: a viewer cannot change a counter, unless allowed', async () => {
  counters.addCounter(CH, 'hugs', 'x', { value: 3, response: '{user}: {value} hugs' });
  assert.deepEqual(await chat('!hugs +1'), []);
  assert.equal(counters.getCounter(CH, 'hugs').value, 3);
  counters.updateCounter(CH, 'hugs', { allowed: ['everyone'] });
  assert.deepEqual(await chat('!hugs +1'), ['viewer: 4 hugs']);
});

test('chat: showing a counter has a short cooldown, changing does not', async () => {
  counters.addCounter(CH, 'wins', 'x');
  assert.equal((await chat('!wins')).length, 1);
  assert.equal((await chat('!wins')).length, 0, 'cooldown');
  assert.equal((await chat('!wins +1', { as: 'mod' })).length, 1);
});

test('{counter:name} and {countup:name} in command texts', async () => {
  counters.addCounter(CH, 'deaths', 'x', { value: 4 });
  commandStore.addCommand(CH, 'died', 'RIP! Death number {countup:deaths}', 'x');
  commandStore.addCommand(CH, 'stats', 'Deaths so far: {counter:deaths} {counter:nope}', 'x');
  assert.deepEqual(await chat('!died'), ['RIP! Death number 5']);
  assert.deepEqual(await chat('!stats'), ['Deaths so far: 5 {counter:nope}']);
});

// ---------- Quotes ----------

test('quote store: numbers go up and stay; edit, remove, search', () => {
  const one = quotes.addQuote(CH, '"I meant to do that."', 'mod', 'Minecraft');
  assert.deepEqual([one.number, one.text, one.game], [1, 'I meant to do that.', 'Minecraft']);
  quotes.addQuote(CH, 'Castle time', 'mod');
  quotes.addQuote(CH, 'Third', 'mod');
  quotes.removeQuote(CH, 2);
  assert.equal(quotes.addQuote(CH, 'Fourth', 'mod').number, 4, 'no gap reused below the highest');
  assert.equal(quotes.updateQuote(CH, '#1', { text: 'Changed' }).text, 'Changed');
  assert.equal(quotes.randomQuote(CH, 'fourth').number, 4);
  assert.equal(quotes.randomQuote(CH, 'nothing like this'), null);
  assert.throws(() => quotes.addQuote(CH, '  ', 'mod'), /needs a text/);
  assert.throws(() => quotes.getQuote(CH, 'abc'), /not a quote number/);
  assert.throws(() => quotes.removeQuote(CH, 99), (err) => err.status === 404);
  assert.match(quotes.formatQuote(quotes.getQuote(CH, 1)), /^#1: "Changed" \[Minecraft, \d+ \w+ \d{4}\]$/);
});

test('chat: !quote add (with the game), !quote 1, !quote <word>, edit and remove', async () => {
  const info = { channel: async () => ({ game: 'Tetris', title: '' }) };
  builtins.updateBuiltin(CH, 'quote', { cooldown: 0 }); // Showing quotes has a 5 s cooldown.
  assert.deepEqual(await chat('!quote'), ['@viewer There are no quotes yet. Moderators: !quote add <text>']);
  assert.deepEqual(await chat('!quote add Lines are hard', { as: 'mod', info }), ['@mod Quote #1 added.']);
  assert.equal(quotes.getQuote(CH, 1).game, 'Tetris');
  assert.match((await chat('!quote 1', { as: 'mod' }))[0], /^#1: "Lines are hard" \[Tetris, /);
  assert.match((await chat('!quote lines', { as: 'streamer' }))[0], /^#1: /);
  assert.deepEqual(await chat('!quote 9', { as: 'mod' }), ['@mod There is no quote #9.']);
  assert.deepEqual(await chat('!quote edit 1 Lines are easy', { as: 'mod' }), ['@mod Quote #1 changed.']);
  assert.deepEqual(await chat('!quote remove 1', { as: 'streamer' }), ['@Normal_User Quote #1 removed.']);
  assert.deepEqual(quotes.listQuotes(CH), []);
});

test('chat: changing quotes does not wait for the cooldown of showing them', async () => {
  builtins.updateBuiltin(CH, 'quote', { cooldown: 60 });
  await chat('!quote');
  assert.deepEqual(await chat('!quote add Quick one', { as: 'mod' }), ['@mod Quote #1 added.']);
  assert.deepEqual(await chat('!quote 1', { as: 'mod' }), [], 'showing still waits');
  builtins.updateBuiltin(CH, 'quote', { cooldown: 0 });
});

test('chat: viewers cannot add quotes', async () => {
  assert.deepEqual(await chat('!quote add Hello'), ['@viewer Only moderators can change quotes.']);
  assert.deepEqual(quotes.listQuotes(CH), []);
});

test('{quote} in a command text', async () => {
  quotes.addQuote(CH, 'Only one', 'mod', 'Chess');
  commandStore.addCommand(CH, 'q', 'Remember: {quote}', 'x');
  assert.match((await chat('!q'))[0], /^Remember: #1: "Only one" \[Chess, /);
});

// ---------- API and pages ----------

let app;
test.before(async () => {
  configureLayout({ version: '9.9.9', liveReloadScript: '' });
  channelStore.addChannel(normal);
  moderators.addModerator(normal, 'mod_only', ['quotes']);
  app = await startApp((a) => {
    setupAuth(a, 3000);
    a.use('/api', apiRouter);
    setupPages(a);
  });
});
test.after(() => app.close());

test('api: counters', async () => {
  const req = (path, options) => app.request(path, { as: 'normal', ...options });
  assert.equal((await req('/api/counters', { method: 'POST', body: { name: 'deaths', value: 3 } })).status, 201);
  assert.equal((await (await req('/api/counters/deaths/add', { method: 'POST', body: { amount: 2 } })).json()).counter.value, 5);
  const put = await req('/api/counters/deaths', { method: 'PUT', body: { response: 'RIP x{value}', allowed: ['vip'] } });
  assert.equal((await put.json()).counter.response, 'RIP x{value}');
  assert.equal((await (await req('/api/counters')).json()).counters.length, 1);
  assert.equal((await req('/api/counters', { method: 'POST', body: { name: 'bad name' } })).status, 400);
  assert.equal((await req('/api/counters/deaths', { method: 'DELETE' })).status, 200);
  // A moderator without the Counters permission: no access.
  assert.equal((await app.request('/api/counters?channel=normal_user', { as: 'modOnly' })).status, 403);
});

test('api: quotes, also for a moderator with the Quotes permission', async () => {
  const added = await app.request('/api/quotes?channel=normal_user', {
    as: 'modOnly', method: 'POST', body: { text: 'From a mod', game: 'Chess' },
  });
  assert.equal(added.status, 201);
  const { quote } = await added.json();
  assert.equal(quote.addedBy, 'mod_only');
  const put = await app.request(`/api/quotes/${quote.number}`, { as: 'normal', method: 'PUT', body: { game: '' } });
  assert.equal((await put.json()).quote.game, '');
  assert.equal((await app.request('/api/quotes/abc', { as: 'normal', method: 'DELETE' })).status, 400);
  assert.equal((await app.request(`/api/quotes/${quote.number}`, { as: 'normal', method: 'DELETE' })).status, 200);
});

test('pages: counters and quotes for the streamer; quotes read-only for everyone else', async () => {
  const counterPage = await (await app.request('/normal_user/counters', { as: 'normal' })).text();
  assert.match(counterPage, /id="counter-add"/);
  assert.match(counterPage, /href="\/normal_user\/counters" aria-current="page"/, 'in the menu');
  assert.equal((await app.request('/normal_user/counters', { as: 'other' })).status, 404);

  quotes.addQuote(CH, '<b>not bold</b>', 'mod', 'Chess');
  const own = await (await app.request('/normal_user/quotes', { as: 'normal' })).text();
  assert.match(own, /id="quote-add"/);
  const publicPage = await (await app.request('/normal_user/quotes')).text();
  assert.doesNotMatch(publicPage, /id="quote-add"/);
  assert.match(publicPage, /&lt;b&gt;not bold&lt;\/b&gt;/, 'escaped');
  assert.match(publicPage, /Log in/);
  assert.equal((await app.request('/nobody_here/quotes')).status, 404);
});
