// Command aliases: !dc does what !discord does (src/bot/aliasStore.js).
const { startApp, users } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleChatMessage } = require('../src/bot/chatCommands');
const aliases = require('../src/bot/aliasStore');
const commands = require('../src/bot/commandStore');
const counters = require('../src/bot/counterStore');
const channelStore = require('../src/bot/channelStore');
const { apiRouter } = require('../src/api');

const CH = '100';
const BADGES = { streamer: [{ set_id: 'broadcaster' }], mod: [{ set_id: 'moderator' }], viewer: [] };

async function chat(who, text, channelId = CH) {
  const replies = [];
  await handleChatMessage({
    broadcaster_user_id: channelId,
    broadcaster_user_login: 'streamer_a',
    broadcaster_user_name: 'StreamerA',
    chatter_user_name: `The${who}`,
    chatter_user_login: who,
    badges: BADGES[who],
    message: { text },
  }, async (reply) => { replies.push(reply); });
  return replies;
}

test('store: aliases are checked, cleaned and replaced as a whole', () => {
  commands.addCommand(CH, 'discord', 'Join us ({count})', 'x');
  assert.deepEqual(aliases.setAliases(CH, 'discord', ['!DC', ' disc ', 'dc', '']), ['dc', 'disc']);
  assert.deepEqual(commands.getCommand(CH, 'discord').aliases, ['dc', 'disc']);
  assert.equal(aliases.resolveAlias(CH, 'dc'), 'discord');
  assert.equal(aliases.resolveAlias('999', 'dc'), null, 'per channel');

  assert.throws(() => aliases.setAliases(CH, 'discord', ['ping']), /built-in/);
  assert.throws(() => aliases.setAliases(CH, 'discord', ['discord']), /itself/);
  assert.throws(() => aliases.setAliases(CH, 'discord', ['has space']), /letters, numbers/);
  assert.throws(() => aliases.setAliases(CH, 'discord', Array.from({ length: 11 }, (_, i) => `a${i}`)), /At most 10/);
  commands.addCommand(CH, 'lurk', 'lurking', 'x');
  assert.throws(() => aliases.setAliases(CH, 'discord', ['lurk']), /already a command/);
  assert.throws(() => aliases.setAliases(CH, 'lurk', ['dc']), /already an alias of !discord/);
  assert.deepEqual(aliases.aliasesOf(CH, 'discord'), ['dc', 'disc'], 'a refused change changes nothing');

  // The other way around: new commands and counters cannot take an alias's name.
  assert.throws(() => commands.addCommand(CH, 'dc', 'x', 'x'), /already an alias of !discord/);
  assert.throws(() => counters.addCounter(CH, 'disc', 'x'), /already an alias of !discord/);
});

test('chat: an alias does what its command does, with the same cooldown and count', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 5_000_000 });
  assert.deepEqual(await chat('viewer', '!dc'), ['Join us (1)']);
  assert.deepEqual(await chat('viewer', '!discord'), [], 'shared cooldown');
  t.mock.timers.tick(10000);
  assert.deepEqual(await chat('viewer', '!DISC'), ['Join us (2)'], 'shared count, any case');
});

test('chat: built-ins can have aliases too; mods add and remove them with !command', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 9_000_000 });
  assert.deepEqual(await chat('mod', '!command alias p ping'), ['@Themod !p now does the same as !ping.']);
  assert.deepEqual(await chat('viewer', '!p'), ['Pong!']);
  assert.match((await chat('mod', '!command alias x nothere'))[0], /does not exist/);
  assert.match((await chat('mod', '!command alias x'))[0], /Usage/);
  assert.deepEqual(await chat('viewer', '!command alias y ping'), [], 'viewers cannot');
  assert.deepEqual(await chat('mod', '!command unalias p'), ['@Themod !p is no longer an alias of !ping.']);
  assert.match((await chat('mod', '!command unalias p'))[0], /no alias/);
  t.mock.timers.tick(10000);
  assert.deepEqual(await chat('viewer', '!p'), []);
});

test('removing a command removes its aliases', () => {
  commands.addCommand(CH, 'temp', 'x', 'x');
  aliases.setAliases(CH, 'temp', ['tmp']);
  commands.removeCommand(CH, 'temp');
  assert.equal(aliases.resolveAlias(CH, 'tmp'), null);
});

test('API: aliases with the other settings, in one go', async () => {
  const normal = users.normal;
  channelStore.addChannel(normal);
  commands.addCommand(normal.id, 'socials', 'twitter', 'x');
  const app = await startApp((a) => a.use('/api', apiRouter));
  try {
    const put = (path, body) => app.request(path, { as: 'normal', method: 'PUT', body });
    let res = await put('/api/commands/socials', { aliases: ['soc'] });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).command.aliases, ['soc']);

    // A bad alias: the new text is not saved either.
    res = await put('/api/commands/socials', { response: 'new text', aliases: ['ping'] });
    assert.equal(res.status, 400);
    assert.equal(commands.getCommand(normal.id, 'socials').response, 'twitter');

    res = await put('/api/builtins/uptime', { aliases: ['up'] });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).builtin.aliases, ['up']);
    const list = await (await app.request('/api/builtins', { as: 'normal' })).json();
    assert.deepEqual(list.builtins.find((b) => b.name === 'uptime').aliases, ['up']);
    assert.equal((await put('/api/commands/nothere', { aliases: ['x'] })).status, 404);
  } finally {
    await app.close();
  }
});
