// A streamer's own Twitch login with extra permissions (table streamer_tokens).
//
// Some things Twitch only shows to the streamer (or a moderator) of a channel. Instead
// of making the bot a moderator, a streamer can let the bot ask with their own login.
// When someone with their own channel logs in, they are sent to Twitch once more to
// approve STREAMER_SCOPES (see src/auth.js). Moderators are never asked.
//
// The tokens are encrypted (see src/secrets.js), like the bot account's. A streamer
// can take the permissions back on their dashboard, or on Twitch (Settings >
// Connections); then the variables that need them say "unknown".

const { db } = require('./db');
const { encrypt, decrypt } = require('./secrets');
const { helix, refreshToken, revokeToken } = require('./twitch');

// What each permission is for, in the order shown on the dashboard.
const STREAMER_PERMISSIONS = [
  { scope: 'moderator:read:followers', label: 'Followers', usedFor: 'follow messages without making the bot a moderator, {followage}' },
  { scope: 'channel:read:subscriptions', label: 'Subscribers', usedFor: '{subs}, {subtier}' },
  { scope: 'moderator:read:chatters', label: 'Chatters', usedFor: '{chatters}, {randomchatter}' },
  { scope: 'channel:read:goals', label: 'Goals', usedFor: '{goal}' },
  { scope: 'channel:read:hype_train', label: 'Hype train', usedFor: '{hypetrain}' },
  { scope: 'bits:read', label: 'Bits leaderboard', usedFor: '{topbits}' },
  { scope: 'moderator:manage:chat_messages', label: 'Delete messages', usedFor: 'moderation filters, when the bot is no moderator' },
  { scope: 'moderator:manage:banned_users', label: 'Timeouts', usedFor: 'moderation filters, when the bot is no moderator' },
];
const STREAMER_SCOPES = STREAMER_PERMISSIONS.map((p) => p.scope);

let warnedAboutKey = false;

function load(channelId) {
  const row = db.prepare('SELECT * FROM streamer_tokens WHERE channel_id = ?').get(channelId);
  if (!row) return null;
  try {
    return {
      channelId: row.channel_id,
      login: row.login,
      accessToken: decrypt(row.access_token),
      refreshToken: decrypt(row.refresh_token),
      scopes: JSON.parse(row.scopes),
    };
  } catch (err) {
    if (!warnedAboutKey) {
      console.error(`Streamer permissions cannot be decrypted (${err.message}). Was TOKEN_ENCRYPTION_KEY changed? `
        + 'Streamers must log in again.');
      warnedAboutKey = true;
    }
    return null;
  }
}

// user: { id, login }. tokens: Twitch's answer ({ access_token, refresh_token, scope }).
function save(user, tokens) {
  db.prepare(`
    INSERT INTO streamer_tokens (channel_id, login, access_token, refresh_token, scopes, updated_at)
    VALUES (@channelId, @login, @accessToken, @refreshToken, @scopes, datetime('now'))
    ON CONFLICT (channel_id) DO UPDATE SET
      login = excluded.login, access_token = excluded.access_token, refresh_token = excluded.refresh_token,
      scopes = excluded.scopes, updated_at = excluded.updated_at
  `).run({
    channelId: user.id,
    login: user.login,
    accessToken: encrypt(tokens.access_token),
    refreshToken: encrypt(tokens.refresh_token),
    scopes: JSON.stringify(tokens.scope || []),
  });
  warnedAboutKey = false;
}

function updateTokens(channelId, accessToken, newRefreshToken) {
  db.prepare(`
    UPDATE streamer_tokens SET access_token = ?, refresh_token = ?, updated_at = datetime('now') WHERE channel_id = ?
  `).run(encrypt(accessToken), encrypt(newRefreshToken), channelId);
}

const forget = (channelId) => db.prepare('DELETE FROM streamer_tokens WHERE channel_id = ?').run(channelId);

// Takes the permissions back: tells Twitch to cancel the token, and forgets it.
async function remove(channelId) {
  const saved = load(channelId);
  if (saved) await revokeToken(saved.accessToken).catch(() => {});
  forget(channelId);
}

// The permissions a channel gave: a list of scopes ([] if none).
const scopesOf = (channelId) => load(channelId)?.scopes || [];
const hasScope = (channelId, scope) => scopesOf(channelId).includes(scope);

// True when all of STREAMER_SCOPES were given (so login does not need to ask again).
const hasAll = (channelId) => STREAMER_SCOPES.every((scope) => hasScope(channelId, scope));

// For the dashboard: [{ scope, label, usedFor, given }].
const permissionList = (channelId) => {
  const given = scopesOf(channelId);
  return STREAMER_PERMISSIONS.map((p) => ({ ...p, given: given.includes(p.scope) }));
};

const refreshing = new Map(); // channelId -> promise, so two calls refresh only once

async function refreshFor(saved) {
  if (!refreshing.has(saved.channelId)) {
    refreshing.set(saved.channelId, refreshToken(saved.refreshToken)
      .then((fresh) => updateTokens(saved.channelId, fresh.access_token, fresh.refresh_token))
      .catch((err) => {
        // Taken back on Twitch, or expired: forget it. The streamer can log in again.
        console.warn(`Streamer permissions of ${saved.login} no longer work (${err.message}); forgot them.`);
        forget(saved.channelId);
        throw err;
      })
      .finally(() => refreshing.delete(saved.channelId)));
  }
  return refreshing.get(saved.channelId);
}

// Calls the Twitch API with the streamer's login. Returns the Response, or null when
// the streamer did not give `scope` (then the caller falls back or says "unknown").
async function streamerApi(channelId, scope, method, path, body) {
  let saved = load(channelId);
  if (!saved || !saved.scopes.includes(scope)) return null;
  let response = await helix(saved.accessToken, method, path, body);
  if (response.status === 401) {
    try {
      await refreshFor(saved);
    } catch {
      return null;
    }
    saved = load(channelId);
    if (!saved) return null;
    response = await helix(saved.accessToken, method, path, body);
  }
  return response;
}

module.exports = {
  STREAMER_PERMISSIONS, STREAMER_SCOPES, load, save, remove, scopesOf, hasScope, hasAll, permissionList, streamerApi,
};
