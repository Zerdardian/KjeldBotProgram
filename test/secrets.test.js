require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { encrypt, decrypt, isEncrypted } = require('../src/secrets');

test('encrypt and decrypt give back the same text', () => {
  const encrypted = encrypt('my-token');
  assert.ok(isEncrypted(encrypted));
  assert.ok(!encrypted.includes('my-token'));
  assert.equal(decrypt(encrypted), 'my-token');
});

test('the same text looks different every time', () => {
  assert.notEqual(encrypt('my-token'), encrypt('my-token'));
});

test('a changed value is refused', () => {
  const parts = encrypt('my-token').split(':');
  const data = Buffer.from(parts[4], 'base64');
  data[0] ^= 1; // Flip one bit.
  parts[4] = data.toString('base64');
  assert.throws(() => decrypt(parts.join(':')));
});

test('the wrong key is refused', () => {
  const encrypted = encrypt('my-token');
  const original = process.env.TOKEN_ENCRYPTION_KEY;
  try {
    process.env.TOKEN_ENCRYPTION_KEY = 'b'.repeat(64);
    assert.throws(() => decrypt(encrypted));
  } finally {
    process.env.TOKEN_ENCRYPTION_KEY = original;
  }
});

test('a missing or malformed key gives a clear error', () => {
  const original = process.env.TOKEN_ENCRYPTION_KEY;
  try {
    process.env.TOKEN_ENCRYPTION_KEY = 'too-short';
    assert.throws(() => encrypt('x'), /64 hex characters/);
  } finally {
    process.env.TOKEN_ENCRYPTION_KEY = original;
  }
});
