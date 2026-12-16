// Saves the bot account's Twitch tokens in the database (table bot_account), so the
// bot stays connected after a restart. The tokens are encrypted (see src/secrets.js):
// someone who only has the database file cannot use them. The bot's name and id are
// not secret and are stored as they are.

const { db } = require('../db');
const { encrypt, decrypt, isEncrypted } = require('../secrets');

// Tokens saved before encryption existed are plain text; migration 4 encrypts them.
// Reading both keeps the bot working while that happens.
const readSecret = (value) => (isEncrypted(value) ? decrypt(value) : value);

let warnedAboutKey = false;

// Returns { accessToken, refreshToken, botId, botLogin } or null if no bot account is
// connected, or if its tokens cannot be decrypted (then an admin must connect it again).
function loadToken() {
  const row = db.prepare('SELECT * FROM bot_account WHERE id = 1').get();
  if (!row) return null;
  try {
    return {
      accessToken: readSecret(row.access_token),
      refreshToken: readSecret(row.refresh_token),
      botId: row.twitch_id,
      botLogin: row.login,
    };
  } catch (err) {
    if (!warnedAboutKey) {
      console.error(`Bot account tokens cannot be decrypted (${err.message}). `
        + 'Was TOKEN_ENCRYPTION_KEY changed? An admin must connect the bot account again.');
      warnedAboutKey = true;
    }
    return null;
  }
}

// Saves the token. There is only ever one bot account (id = 1): saving replaces it.
function saveToken(token) {
  db.prepare(`
    INSERT INTO bot_account (id, twitch_id, login, access_token, refresh_token, updated_at)
    VALUES (1, @botId, @botLogin, @accessToken, @refreshToken, datetime('now'))
    ON CONFLICT (id) DO UPDATE SET
      twitch_id = excluded.twitch_id,
      login = excluded.login,
      access_token = excluded.access_token,
      refresh_token = excluded.refresh_token,
      updated_at = excluded.updated_at
  `).run({
    botId: token.botId,
    botLogin: token.botLogin,
    accessToken: encrypt(token.accessToken),
    refreshToken: encrypt(token.refreshToken),
  });
  warnedAboutKey = false;
}

function clearToken() {
  db.prepare('DELETE FROM bot_account').run();
}

module.exports = { loadToken, saveToken, clearToken };
