// The streamer's own permissions (src/streamerTokens.js): asked once after logging in,
// used for follows and some variables, and shown on the dashboard. Twitch is faked by
// replacing fetch for its addresses.
const { startApp, users } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');

// ---------- A fake Twitch ----------

const realFetch = global.fetch;
const twitch = {
  calls: [],
  tokenFor: { 'code-normal': 'normal', 'code-other': 'other', 'code-mod': 'modOnly' }, // code -> user
  helixStatus: 200,
  refreshWorks: true,
};
global.fetch = async (url, options = {}) => {
  const address = String(url);
  if (!address.startsWith('https://')) return realFetch(url, options); // The test server.
  twitch.calls.push(address);
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (address.startsWith('https://id.twitch.tv/oauth2/token')) {
    const params = new URLSearchParams(options.body);
    if (params.get('grant_type') === 'refresh_token') {
      return twitch.refreshWorks ? json(200, { access_token: 'fresh', refresh_token: 'fresh-refresh' }) : json(400, {});
    }
    const who = twitch.tokenFor[params.get('code')];
    return json(200, { access_token: `token-${who}`, refresh_token: `refresh-${who}`, scope: twitch.scopes || [] });
  }
  if (address.startsWith('https://id.twitch.tv/oauth2/revoke')) return json(200, {});
  if (address.startsWith('https://api.twitch.tv/helix/users')) {
    const who = options.headers.Authorization.replace('Bearer token-', '');
    const user = users[who];
    return json(200, { data: [{ id: user.id, login: user.login, display_name: user.displayName, profile_image_url: '' }] });
  }
  if (address.startsWith('https://api.twitch.tv/helix/')) {
    const status = options.headers.Authorization === 'Bearer fresh' ? 200 : twitch.helixStatus;
    return json(status, { data: [{ user_id: '50', user_login: 'fan', user_name: 'Fan', followed_at: '2026-12-17T20:00:00Z' }], total: 1 });
  }
  throw new Error(`Unexpected fetch ${address}`);
};

const { apiRouter } = require('../src/api');
const { configureLayout } = require('../src/layout');
const { setupAuth } = require('../src/auth');
const { setupPages } = require('../src/pages');
const streamerTokens = require('../src/streamerTokens');
const moderators = require('../src/moderatorStore');
const channelStore = require('../src/bot/channelStore');
const { createFollowPoller } = require('../src/bot/followPoller');

const ALL = streamerTokens.STREAMER_SCOPES;
const normal = users.normal;

let app;
test.before(async () => {
  configureLayout({ version: '9.9.9', liveReloadScript: '' });
  channelStore.addChannel(normal);
  moderators.addModerator(normal, 'mod_only');
  app = await startApp((a) => {
    setupAuth(a, 3000);
    a.use('/api', apiRouter);
    setupPages(a);
  });
});
test.after(async () => {
  await app.close();
  global.fetch = realFetch;
});
test.beforeEach(async () => {
  for (const user of Object.values(users)) await streamerTokens.remove(user.id);
  twitch.calls = [];
  twitch.scopes = ALL;
  twitch.helixStatus = 200;
  twitch.refreshWorks = true;
});

// ---------- Logging in like a browser: keeps the session cookie ----------

function browser() {
  let cookie = '';
  async function go(path, options = {}) {
    const res = await app.request(path, { ...options, headers: { ...(cookie && { cookie }), ...options.headers } });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return res;
  }
  // Starts at `start` (a /auth/... address) and comes back from Twitch with `code`
  // (or with `error`). Returns the answer of the callback.
  async function viaTwitch(start, { code, error } = {}) {
    const toTwitch = await go(start);
    assert.equal(toTwitch.status, 302);
    const twitchUrl = new URL(toTwitch.headers.get('location'));
    const state = twitchUrl.searchParams.get('state');
    const back = error ? `error=${error}&state=${state}` : `code=${code}&state=${state}`;
    const res = await go(`/auth/twitch/callback?${back}`);
    return { res, scope: twitchUrl.searchParams.get('scope') };
  }
  return { go, viaTwitch };
}

const location = (res) => res.headers.get('location');

// ---------- Login ----------

test('login: a streamer is asked for the permissions once, then not again', async () => {
  const b = browser();
  const login = await b.viaTwitch('/auth/twitch', { code: 'code-normal' });
  assert.equal(login.scope, '', 'the normal login asks for nothing');
  assert.equal(location(login.res), '/auth/streamer');

  const permissions = await b.viaTwitch('/auth/streamer', { code: 'code-normal' });
  assert.equal(permissions.scope, ALL.join(' '));
  assert.equal(location(permissions.res), '/normal_user/');
  assert.equal(streamerTokens.hasAll(normal.id), true);
  assert.equal(streamerTokens.load(normal.id).accessToken, 'token-normal');

  const again = await browser().viaTwitch('/auth/twitch', { code: 'code-normal' });
  assert.equal(location(again.res), '/normal_user/', 'not asked again');
});

test('login: some permissions not given: asked again next time', async () => {
  twitch.scopes = ['moderator:read:followers'];
  const b = browser();
  await b.viaTwitch('/auth/twitch', { code: 'code-normal' });
  await b.viaTwitch('/auth/streamer', { code: 'code-normal' });
  assert.equal(streamerTokens.hasScope(normal.id, 'moderator:read:followers'), true);
  assert.equal(streamerTokens.hasAll(normal.id), false);
  const again = await browser().viaTwitch('/auth/twitch', { code: 'code-normal' });
  assert.equal(location(again.res), '/auth/streamer');
});

test('login: saying no keeps you logged in, without permissions', async () => {
  const b = browser();
  await b.viaTwitch('/auth/twitch', { code: 'code-normal' });
  const { res } = await b.viaTwitch('/auth/streamer', { error: 'access_denied' });
  assert.equal(location(res), '/normal_user/');
  assert.equal(streamerTokens.load(normal.id), null);
  assert.equal((await b.go('/api/me')).status, 200, 'still logged in');
});

test('login: permissions from another Twitch account are refused', async () => {
  const b = browser();
  await b.viaTwitch('/auth/twitch', { code: 'code-normal' });
  const { res } = await b.viaTwitch('/auth/streamer', { code: 'code-other' });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Other_User/);
  assert.equal(streamerTokens.load(normal.id), null);
  assert.equal(streamerTokens.load(users.other.id), null);
});

test('login: a moderator without own channel is never asked', async () => {
  const b = browser();
  const { res } = await b.viaTwitch('/auth/twitch', { code: 'code-mod' });
  assert.equal(location(res), '/mod_only/');
  assert.equal((await b.go('/auth/streamer')).status, 403);
});

test('taking the permissions back revokes them on Twitch', async () => {
  const b = browser();
  await b.viaTwitch('/auth/twitch', { code: 'code-normal' });
  await b.viaTwitch('/auth/streamer', { code: 'code-normal' });
  const res = await b.go('/auth/streamer/disconnect', { method: 'POST' });
  assert.equal(location(res), '/normal_user/settings');
  assert.equal(streamerTokens.load(normal.id), null);
  assert.ok(twitch.calls.some((call) => call.includes('/oauth2/revoke')));
});

// ---------- Using the permissions ----------

test('streamerApi: only with the permission, and it refreshes an expired token', async () => {
  assert.equal(await streamerTokens.streamerApi(normal.id, 'channel:read:goals', 'GET', '/goals'), null, 'no token');
  streamerTokens.save(normal, { access_token: 'old', refresh_token: 'r', scope: ['channel:read:goals'] });
  assert.equal(await streamerTokens.streamerApi(normal.id, 'bits:read', 'GET', '/bits/leaderboard'), null, 'not given');

  twitch.helixStatus = 401; // "old" expired: refresh, then it works.
  const res = await streamerTokens.streamerApi(normal.id, 'channel:read:goals', 'GET', '/goals');
  assert.equal(res.status, 200);
  assert.equal(streamerTokens.load(normal.id).accessToken, 'fresh');
});

test('streamerApi: taken back on Twitch: forgotten', async () => {
  streamerTokens.save(normal, { access_token: 'old', refresh_token: 'r', scope: ['channel:read:goals'] });
  twitch.helixStatus = 401;
  twitch.refreshWorks = false;
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await streamerTokens.streamerApi(normal.id, 'channel:read:goals', 'GET', '/goals'), null);
  } finally {
    console.warn = warn;
  }
  assert.equal(streamerTokens.load(normal.id), null);
});

test('the stored tokens are encrypted', () => {
  streamerTokens.save(normal, { access_token: 'secret-access', refresh_token: 'secret-refresh', scope: [] });
  const { db } = require('../src/db');
  const row = db.prepare('SELECT access_token, refresh_token FROM streamer_tokens WHERE channel_id = ?').get(normal.id);
  assert.ok(!row.access_token.includes('secret-access'));
  assert.ok(!row.refresh_token.includes('secret-refresh'));
});

// ---------- Dashboard ----------

test('api: the streamer sees their permissions; a moderator does not', async () => {
  streamerTokens.save(normal, { access_token: 'a', refresh_token: 'r', scope: ['channel:read:goals'] });
  const own = await (await app.request('/api/bot', { as: 'normal' })).json();
  const goals = own.streamerPermissions.find((p) => p.scope === 'channel:read:goals');
  assert.equal(goals.given, true);
  assert.equal(own.streamerPermissions.filter((p) => p.given).length, 1);

  const asMod = await (await app.request('/api/bot?channel=normal_user', { as: 'modOnly' })).json();
  assert.equal(asMod.streamerPermissions, undefined);
});

test('api: the time zone setting is checked and saved', async () => {
  const put = (body) => app.request('/api/bot/channel', { as: 'normal', method: 'PUT', body });
  assert.equal((await put({ timezone: 'Mars/Base' })).status, 400);
  assert.equal((await put({ timezone: 'Europe/Amsterdam' })).status, 200);
  assert.equal(channelStore.getChannel(normal.id).timezone, 'Europe/Amsterdam');
  const status = await (await app.request('/api/bot', { as: 'normal' })).json();
  assert.equal(status.myChannel.timezone, 'Europe/Amsterdam');
  assert.equal((await put({ timezone: '' })).status, 200, 'back to the server\'s');
  assert.equal((await put({})).status, 400);
});

test('the settings page has the permissions and time zone cards', async () => {
  const html = await (await app.request('/normal_user/settings', { as: 'normal' })).text();
  assert.match(html, /id="permissions"/);
  assert.match(html, /action="\/auth\/streamer\/disconnect"/);
  assert.match(html, /id="timezone-form"/);
});

// ---------- Follows without a moderator bot ----------

test('follow poller: remembers the followers first, then reports only new ones, oldest first', async () => {
  let followers = [
    { user_id: '2', user_name: 'B', followed_at: '2026-12-17T10:00:00Z' },
    { user_id: '1', user_name: 'A', followed_at: '2026-12-17T09:00:00Z' },
  ];
  const thanked = [];
  const poller = createFollowPoller({ fetchFollowers: async () => followers, onFollow: (ch, f) => thanked.push(f.user_name) });
  const channels = [{ id: '2', login: 'normal_user' }];

  await poller.poll(channels);
  assert.deepEqual(thanked, [], 'first check: nobody');

  followers = [
    { user_id: '4', user_name: 'D', followed_at: '2026-12-17T10:05:00Z' },
    { user_id: '3', user_name: 'C', followed_at: '2026-12-17T10:00:00Z' }, // Same second as B.
    ...followers,
  ];
  await poller.poll(channels);
  assert.deepEqual(thanked, ['C', 'D']);

  await poller.poll(channels);
  assert.deepEqual(thanked, ['C', 'D'], 'nobody twice');
});

test('follow poller: without permission it starts fresh when the permission comes back', async () => {
  let followers = null;
  const thanked = [];
  const poller = createFollowPoller({ fetchFollowers: async () => followers, onFollow: (ch, f) => thanked.push(f.user_name) });
  const channels = [{ id: '2', login: 'normal_user' }];
  await poller.poll(channels);
  followers = [{ user_id: '1', user_name: 'A', followed_at: '2026-12-17T09:00:00Z' }];
  await poller.poll(channels);
  assert.deepEqual(thanked, [], 'A followed before: not thanked');
});
