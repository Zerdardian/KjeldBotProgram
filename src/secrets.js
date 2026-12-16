// Encrypts secrets (like the bot account's Twitch tokens) before they go into the
// database, so someone who only gets the database file cannot use them.
//
// AES-256-GCM, built into Node. The key is TOKEN_ENCRYPTION_KEY in .env: 64 hex
// characters (32 bytes). Make one with:
//   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
//
// An encrypted value looks like  enc:v1:<iv>:<tag>:<encrypted text>  (base64 parts):
// - iv: a random starting value, new for every encryption, so the same token never
//   looks the same twice.
// - tag: a checksum made with the key. If anyone changes the encrypted text, or the
//   wrong key is used, decrypting fails instead of giving garbage.

const crypto = require('crypto');

const PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';

// Reads the key from .env. Throws a clear error if it is missing or malformed.
function getKey() {
  const hex = process.env.TOKEN_ENCRYPTION_KEY || '';
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    throw new Error(
      'TOKEN_ENCRYPTION_KEY in .env must be 64 hex characters. Make one with: '
      + 'node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
    );
  }
  return Buffer.from(hex, 'hex');
}

function encrypt(text) {
  const iv = crypto.randomBytes(12); // 12 bytes is the standard size for GCM.
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + [iv, tag, encrypted].map((part) => part.toString('base64')).join(':');
}

function decrypt(value) {
  if (!isEncrypted(value)) throw new Error('This value is not encrypted.');
  const [iv, tag, encrypted] = value.slice(PREFIX.length).split(':').map((part) => Buffer.from(part, 'base64'));
  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(), iv);
  decipher.setAuthTag(tag);
  // final() throws if the tag does not match: wrong key, or the value was changed.
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

const isEncrypted = (value) => typeof value === 'string' && value.startsWith(PREFIX);

module.exports = { encrypt, decrypt, isEncrypted, getKey };
