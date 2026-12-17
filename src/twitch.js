// Small helpers for talking to Twitch, shared by the dashboard login and the bot.

const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
const VALIDATE_URL = 'https://id.twitch.tv/oauth2/validate';
const REVOKE_URL = 'https://id.twitch.tv/oauth2/revoke';
const HELIX_URL = 'https://api.twitch.tv/helix';

const clientId = () => process.env.TWITCH_CLIENT_ID;
const clientSecret = () => process.env.TWITCH_CLIENT_SECRET;

// POST to Twitch's token endpoint. Returns { access_token, refresh_token, scope, ... }.
async function requestToken(params) {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId(), client_secret: clientSecret(), ...params }),
  });
  if (!response.ok) throw new Error(`Token request failed: ${response.status} ${await response.text()}`);
  return response.json();
}

// Swap the one-time code from the login redirect for tokens.
function exchangeCode(code, redirectUri) {
  return requestToken({ code, grant_type: 'authorization_code', redirect_uri: redirectUri });
}

// Get a new access token with a refresh token (access tokens expire after a few hours).
function refreshToken(token) {
  return requestToken({ grant_type: 'refresh_token', refresh_token: token });
}

// The app's own token ("app access token"): it belongs to KjeldBot as an app, not to an
// account. The bot uses it to chat as a "chat bot", which lets it keep replies in the
// streamer's own chat during Shared Chat. Kept in memory and reused until it expires.
let appToken = null; // { accessToken, expiresAt }

async function getAppToken() {
  if (appToken && appToken.expiresAt > Date.now() + 60 * 1000) return appToken.accessToken;
  const fresh = await requestToken({ grant_type: 'client_credentials' });
  appToken = { accessToken: fresh.access_token, expiresAt: Date.now() + fresh.expires_in * 1000 };
  return appToken.accessToken;
}

// Throws the cached app token away, e.g. after Twitch answered 401 to it.
function forgetAppToken() {
  appToken = null;
}

// Checks if an access token still works. Twitch asks apps to do this hourly.
async function validateToken(accessToken) {
  const response = await fetch(VALIDATE_URL, { headers: { Authorization: `OAuth ${accessToken}` } });
  return response.ok;
}

// Makes a token useless, e.g. when the bot account is disconnected.
async function revokeToken(accessToken) {
  await fetch(REVOKE_URL, { method: 'POST', body: new URLSearchParams({ client_id: clientId(), token: accessToken }) });
}

// Calls the Twitch API (Helix). Returns the fetch Response, so callers can check the status.
function helix(accessToken, method, path, body) {
  return fetch(HELIX_URL + path, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Client-Id': clientId(),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
}

// Calls the Twitch API with the app token (see getAppToken). If Twitch says the token
// is no longer valid (401), gets a new one and tries once more.
async function helixAsApp(method, path, body) {
  let response = await helix(await getAppToken(), method, path, body);
  if (response.status === 401) {
    forgetAppToken();
    response = await helix(await getAppToken(), method, path, body);
  }
  return response;
}

// GET with the app token, returning the "data" list. Throws if Twitch refuses.
async function getAsApp(path) {
  const response = await helixAsApp('GET', path);
  if (!response.ok) throw new Error(`Twitch API ${path} failed: ${response.status} ${await response.text()}`);
  return (await response.json()).data;
}

// The live stream of a channel: { startedAt, gameName, title }, or null if offline.
async function getStream(channelId) {
  const [stream] = await getAsApp(`/streams?user_id=${encodeURIComponent(channelId)}`);
  return stream ? { startedAt: stream.started_at, gameName: stream.game_name, title: stream.title } : null;
}

// A channel's current (or last) category and title: { gameName, title }.
async function getChannelInfo(channelId) {
  const [channel] = await getAsApp(`/channels?broadcaster_id=${encodeURIComponent(channelId)}`);
  return channel ? { gameName: channel.game_name, title: channel.title } : null;
}

// A Twitch account by its name: { id, login, displayName }, or null if it does not exist.
async function getUserByLogin(login) {
  const [user] = await getAsApp(`/users?login=${encodeURIComponent(login)}`);
  return user ? { id: user.id, login: user.login, displayName: user.display_name } : null;
}

// The Twitch account an access token belongs to.
async function getOwnUser(accessToken) {
  const response = await helix(accessToken, 'GET', '/users');
  if (!response.ok) throw new Error(`User request failed: ${response.status} ${await response.text()}`);
  const { data } = await response.json();
  const user = data[0];
  return {
    id: user.id,
    login: user.login, // lowercase name, used in the profile URL: /<login>/
    displayName: user.display_name,
    profileImageUrl: user.profile_image_url,
    description: user.description,
    broadcasterType: user.broadcaster_type, // '', 'affiliate' or 'partner'
    createdAt: user.created_at,
  };
}

module.exports = {
  exchangeCode,
  refreshToken,
  getAppToken,
  forgetAppToken,
  validateToken,
  revokeToken,
  helix,
  helixAsApp,
  getStream,
  getChannelInfo,
  getUserByLogin,
  getOwnUser,
};
