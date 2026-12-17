require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const builtins = require('../src/bot/builtinCommands');

const CHANNEL = '100';

test('built-ins start with their default settings', () => {
  const uptime = builtins.getBuiltinSettings(CHANNEL, '!Uptime');
  assert.deepEqual([uptime.enabled, uptime.cooldown, uptime.allowed, uptime.keywords, uptime.useCount],
    [true, 5, ['everyone'], [], 0]);
  assert.deepEqual(builtins.getBuiltinSettings(CHANNEL, 'so').allowed, ['moderator']);
  assert.equal(builtins.getBuiltinSettings(CHANNEL, 'ping').cooldown, 0);
});

test('settings change like custom commands, per channel', () => {
  const changed = builtins.updateBuiltin(CHANNEL, 'uptime', {
    cooldown: 30, allowed: ['vip', 'subscriber'], keywords: ['How Long Live'],
  });
  assert.deepEqual([changed.cooldown, changed.allowed, changed.keywords], [30, ['subscriber', 'vip'], ['how long live']]);
  assert.equal(changed.enabled, true, 'changing settings keeps it on');
  assert.equal(builtins.getBuiltinSettings('200', 'uptime').cooldown, 5, 'other channels keep the defaults');

  builtins.setBuiltinEnabled(CHANNEL, 'uptime', false);
  assert.equal(builtins.getBuiltinSettings(CHANNEL, 'uptime').cooldown, 30, 'turning off keeps the settings');
});

test('the text is fixed, and some built-ins have fewer settings', () => {
  assert.throws(() => builtins.updateBuiltin(CHANNEL, 'ping', { response: 'Ping!' }), /fixed/);
  assert.throws(() => builtins.updateBuiltin(CHANNEL, 'so', { keywords: ['shoutout'] }), /no "keywords"/);
  assert.throws(() => builtins.updateBuiltin(CHANNEL, 'command', { allowed: ['everyone'] }), /no "allowed"/);
  assert.throws(() => builtins.updateBuiltin(CHANNEL, 'regular', { cooldown: 10 }), /no "cooldown"/);
  assert.deepEqual(builtins.getBuiltinSettings(CHANNEL, 'command').allowed, ['moderator']);
  builtins.setBuiltinEnabled(CHANNEL, 'command', false); // On/off always works.
  assert.equal(builtins.getBuiltinSettings(CHANNEL, 'command').enabled, false);
});

test('bad values and unknown built-ins are refused; nothing half-changes', () => {
  assert.throws(() => builtins.updateBuiltin(CHANNEL, 'game', { cooldown: -5 }), /cooldown/);
  assert.throws(() => builtins.updateBuiltin(CHANNEL, 'game', { allowed: ['admins'] }), /Unknown group/);
  assert.throws(() => builtins.updateBuiltin(CHANNEL, 'game', { cooldown: 60, keywords: ['!game'] }), /without "!"/);
  assert.equal(builtins.getBuiltinSettings(CHANNEL, 'game').cooldown, 5);
  assert.throws(() => builtins.updateBuiltin(CHANNEL, 'game', {}), /Nothing to change/);
  assert.throws(() => builtins.getBuiltinSettings(CHANNEL, 'discord'), /not a built-in/);
});
