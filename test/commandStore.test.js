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
