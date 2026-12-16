require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../src/bot/commandStore');

const CHANNEL = '100';

test('add a command, with or without "!" and in any case', () => {
  const command = store.addCommand(CHANNEL, '!Discord', '  Join us!  ', 'a_mod');
  assert.equal(command.name, 'discord');
  assert.equal(command.response, 'Join us!');
  assert.equal(command.enabled, true);
  assert.equal(command.createdBy, 'a_mod');
  assert.deepEqual(store.listCommands(CHANNEL).map((c) => c.name), ['discord']);
});

test('names exist once per channel, but channels are separate', () => {
  assert.throws(() => store.addCommand(CHANNEL, 'discord', 'again', 'x'), /already exists/);
  store.addCommand('200', 'discord', 'Other channel', 'x');
  assert.equal(store.getCommand('200', 'discord').response, 'Other channel');
  assert.equal(store.getCommand(CHANNEL, 'discord').response, 'Join us!');
});

test('bad names, built-in names and bad texts are refused', () => {
  assert.throws(() => store.addCommand(CHANNEL, 'bad-name', 'x', 'x'), /letters, numbers and _/);
  assert.throws(() => store.addCommand(CHANNEL, 'a'.repeat(26), 'x', 'x'), /letters, numbers and _/);
  for (const name of ['ping', 'command', 'commands']) {
    assert.throws(() => store.addCommand(CHANNEL, name, 'x', 'x'), /built-in/);
  }
  assert.throws(() => store.addCommand(CHANNEL, 'empty', '   ', 'x'), /needs a text/);
  assert.throws(() => store.addCommand(CHANNEL, 'long', 'x'.repeat(501), 'x'), /too long/);
});

test('edit, disable, enable and remove', () => {
  store.addCommand(CHANNEL, 'lurk', 'Lurking', 'x');
  assert.equal(store.editCommand(CHANNEL, 'lurk', 'Still lurking').response, 'Still lurking');
  assert.equal(store.setEnabled(CHANNEL, 'lurk', false).enabled, false);
  assert.equal(store.setEnabled(CHANNEL, '!LURK', true).enabled, true);
  store.removeCommand(CHANNEL, 'lurk');
  assert.equal(store.getCommand(CHANNEL, 'lurk'), undefined);
});

test('changing a command that does not exist is a 404', () => {
  for (const change of [
    () => store.editCommand(CHANNEL, 'nothere', 'x'),
    () => store.setEnabled(CHANNEL, 'nothere', false),
    () => store.removeCommand(CHANNEL, 'nothere'),
  ]) {
    assert.throws(change, (err) => err.status === 404 && /does not exist/.test(err.message));
  }
});

test('recordUse counts uses', () => {
  assert.equal(store.recordUse(CHANNEL, 'discord'), 1);
  assert.equal(store.recordUse(CHANNEL, 'discord'), 2);
  assert.equal(store.getCommand(CHANNEL, 'discord').useCount, 2);
});

test('settings: cooldown, who can use it and keywords are checked and cleaned up', () => {
  store.addCommand(CHANNEL, 'settings', 'x', 'x');
  const fresh = store.getCommand(CHANNEL, 'settings');
  assert.deepEqual([fresh.cooldown, fresh.allowed, fresh.keywords], [5, ['everyone'], []]);

  const changed = store.updateCommand(CHANNEL, 'settings', {
    cooldown: 60,
    allowed: ['moderator', 'vip', 'moderator'],
    keywords: ['  Discord ', 'discord', '', 'Join  Us'],
  });
  assert.equal(changed.cooldown, 60);
  assert.deepEqual(changed.allowed, ['vip', 'moderator']);
  assert.deepEqual(changed.keywords, ['discord', 'join us']);
  assert.deepEqual(store.updateCommand(CHANNEL, 'settings', { allowed: ['vip', 'everyone'] }).allowed, ['everyone']);

  assert.throws(() => store.updateCommand(CHANNEL, 'settings', { cooldown: -1 }), /cooldown/);
  assert.throws(() => store.updateCommand(CHANNEL, 'settings', { cooldown: 1.5 }), /cooldown/);
  assert.throws(() => store.updateCommand(CHANNEL, 'settings', { allowed: ['admins'] }), /Unknown group/);
  assert.throws(() => store.updateCommand(CHANNEL, 'settings', { keywords: ['!discord'] }), /without "!"/);
  assert.throws(() => store.updateCommand(CHANNEL, 'settings', { keywords: Array.from({ length: 11 }, (_, i) => `k${i}`) }), /At most 10/);
  assert.throws(() => store.updateCommand(CHANNEL, 'settings', {}), /Nothing to change/);

  // One bad value: nothing is changed, not even the good values next to it.
  assert.throws(() => store.updateCommand(CHANNEL, 'settings', { response: 'new', cooldown: 99999 }), /cooldown/);
  assert.equal(store.getCommand(CHANNEL, 'settings').response, 'x');
});
