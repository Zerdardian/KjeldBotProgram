// Twitch events: turning Twitch's events into ours, the settings per channel, and the API.
const { startApp, users } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { toChannelEvent } = require('../src/bot/channelEvents');
const eventStore = require('../src/bot/eventStore');
const { apiRouter } = require('../src/api');
const { configureLayout } = require('../src/layout');
const { setupPages } = require('../src/pages');
const moderators = require('../src/moderatorStore');
const { db } = require('../src/db');

const normal = users.normal;
const base = { broadcaster_user_id: '2', broadcaster_user_login: 'normal_user', broadcaster_user_name: 'Normal_User' };
const notice = (fields) => toChannelEvent('channel.chat.notification', {
  ...base, chatter_user_id: '9', chatter_user_login: 'viewer', chatter_user_name: 'Viewer',
  chatter_is_anonymous: false, message: { text: 'hi' }, source_broadcaster_user_id: null, ...fields,
});

// ---------- From Twitch's events to ours ----------

test('subs, resubs and gifts', () => {
  assert.equal(notice({ notice_type: 'sub', sub: { sub_tier: '2000', is_prime: false } }).tier, 'Tier 2');
  assert.equal(notice({ notice_type: 'sub', sub: { sub_tier: '1000', is_prime: true } }).tier, 'Prime');

  const resub = notice({ notice_type: 'resub', resub: { sub_tier: '3000', cumulative_months: 14, streak_months: 2 } });
  assert.deepEqual([resub.type, resub.months, resub.streak, resub.tier, resub.message], ['resub', 14, 2, 'Tier 3', 'hi']);

  const gift = notice({ notice_type: 'sub_gift', sub_gift: { sub_tier: '1000', recipient_user_name: 'Lucky', cumulative_total: 7, community_gift_id: null } });
  assert.deepEqual([gift.type, gift.user, gift.recipient, gift.total], ['giftsub', 'Viewer', 'Lucky', 7]);

  // A sub of a community gift: the community gift itself gets the message.
  assert.equal(notice({ notice_type: 'sub_gift', sub_gift: { community_gift_id: 'x', sub_tier: '1000' } }), null);
  const community = notice({ notice_type: 'community_sub_gift', chatter_is_anonymous: true, community_sub_gift: { total: 5, sub_tier: '1000', cumulative_total: null } });
  assert.deepEqual([community.type, community.user, community.count, community.total], ['communitygift', 'An anonymous gifter', 5, '']);
});

test('raids, follows, bits and going live', () => {
  const raid = notice({ notice_type: 'raid', raid: { user_name: 'Raider', user_login: 'raider', viewer_count: 30 } });
  assert.deepEqual([raid.type, raid.user, raid.viewers], ['raid', 'Raider', 30]);

  const follow = toChannelEvent('channel.follow', { ...base, user_name: 'Fan', user_login: 'fan' });
  assert.deepEqual([follow.type, follow.user, follow.channelId], ['follow', 'Fan', '2']);

  const chat = { ...base, chatter_user_name: 'Viewer', chatter_user_login: 'viewer', message: { text: 'Cheer50' } };
  assert.equal(toChannelEvent('channel.chat.message', { ...chat, cheer: { bits: 50 } }).bits, 50);
  assert.equal(toChannelEvent('channel.chat.message', { ...chat, cheer: null }), null);
  // Bits in a partner's chat during Shared Chat are not ours.
  assert.equal(toChannelEvent('channel.chat.message', { ...chat, cheer: { bits: 50 }, source_broadcaster_user_id: '555' }), null);

  assert.equal(toChannelEvent('stream.online', { ...base, type: 'live' }).type, 'online');
  assert.equal(toChannelEvent('stream.online', { ...base, type: 'rerun' }), null);
});

test('things we do nothing with', () => {
  assert.equal(notice({ notice_type: 'announcement' }), null);
  assert.equal(notice({ notice_type: 'shared_chat_raid', source_broadcaster_user_id: '555' }), null);
  assert.equal(toChannelEvent('channel.ban', base), null);
});

// ---------- Settings ----------

test('settings: defaults, changes and checks', () => {
  const settings = eventStore.listSettings('50');
  assert.deepEqual(settings.map((s) => s.type), ['follow', 'sub', 'resub', 'giftsub', 'communitygift', 'raid', 'cheer', 'online']);
  assert.equal(settings[0].enabled, false); // Follow: off by default.
  assert.equal(settings[1].enabled, true);

  const cheer = eventStore.updateSetting('50', 'cheer', { message: '  {user}: {bits}!  ', minAmount: 100 });
  assert.deepEqual([cheer.message, cheer.minAmount, cheer.enabled], ['{user}: {bits}!', 100, true]);

  assert.throws(() => eventStore.updateSetting('50', 'nope', {}), { status: 404 });
  assert.throws(() => eventStore.updateSetting('50', 'sub', { message: ' ' }), /empty/);
  assert.throws(() => eventStore.updateSetting('50', 'sub', { message: 'x'.repeat(501) }), /too long/);
  assert.throws(() => eventStore.updateSetting('50', 'raid', { minAmount: -1 }), /whole number/);
  assert.throws(() => eventStore.updateSetting('50', 'sub', { discordWebhook: 'x' }), /Only/);
});

test('settings: the Discord webhook is checked, stored encrypted, and never shown', () => {
  assert.throws(() => eventStore.updateSetting('51', 'online', { enabled: true }), /webhook address first/);
  assert.throws(() => eventStore.updateSetting('51', 'online', { discordWebhook: 'https://evil.example.com/api/webhooks/1/a' }), /not a Discord webhook/);

  const hook = 'https://discord.com/api/webhooks/123456/secret-TOKEN_1';
  const online = eventStore.updateSetting('51', 'online', { enabled: true, discordWebhook: hook });
  assert.equal(online.hasWebhook, true);
  assert.equal(JSON.stringify(online).includes('secret'), false);
  const stored = db.prepare("SELECT discord_webhook FROM event_messages WHERE channel_id = '51'").get().discord_webhook;
  assert.equal(stored.includes('secret'), false);
  assert.equal(eventStore.getDiscordWebhook('51'), hook);

  // Removing it needs turning it off too.
  assert.throws(() => eventStore.updateSetting('51', 'online', { discordWebhook: '' }), /webhook address first/);
  eventStore.updateSetting('51', 'online', { enabled: false, discordWebhook: '' });
  assert.equal(eventStore.getDiscordWebhook('51'), null);
});

// ---------- API and page ----------

let app;
test.before(async () => {
  configureLayout({ version: '9.9.9', liveReloadScript: '' });
  app = await startApp((a) => {
    a.use('/api', apiRouter);
    setupPages(a);
  });
});
test.after(() => app.close());

test('API: the streamer reads and changes their events', async () => {
  const list = await app.request('/api/events', { as: 'normal' });
  const body = await list.json();
  assert.equal(list.status, 200);
  assert.equal(body.events.length, 8);
  assert.deepEqual(body.recent, []);

  const put = await app.request('/api/events/follow', { as: 'normal', method: 'PUT', body: { enabled: true } });
  assert.equal(put.status, 200);
  assert.equal((await put.json()).event.enabled, true);
  assert.equal(eventStore.getSetting(normal.id, 'follow').enabled, true);

  const bad = await app.request('/api/events/raid', { as: 'normal', method: 'PUT', body: { minAmount: 'lots' } });
  assert.equal(bad.status, 400);
  assert.equal((await app.request('/api/events/nope', { as: 'normal', method: 'PUT', body: {} })).status, 404);
});

test('API: a test needs the bot in the channel, but Discord does not', async () => {
  const res = await app.request('/api/events/sub/test', { as: 'normal', method: 'POST' });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /not connected/);
});

test('API and page: only the streamer and moderators with Bot settings', async () => {
  moderators.addModerator(normal, 'other_user', ['commands']);
  assert.equal((await app.request('/api/events?channel=normal_user', { as: 'other' })).status, 403);
  assert.equal((await app.request('/normal_user/events', { as: 'other' })).status, 404);

  moderators.updateModerator(normal.id, 'other_user', ['settings']);
  assert.equal((await app.request('/api/events?channel=normal_user', { as: 'other' })).status, 200);
  const page = await app.request('/normal_user/events', { as: 'other' });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<h1>Events<\/h1>/);
  assert.match(html, /href="\/normal_user\/events" aria-current="page">Events/);

  const own = await (await app.request('/normal_user/events', { as: 'normal' })).text();
  assert.match(own, /href="\/normal_user\/events" aria-current="page">Events/);
  assert.equal((await app.request('/normal_user/events')).status, 302); // Logged out: log in first.
});
