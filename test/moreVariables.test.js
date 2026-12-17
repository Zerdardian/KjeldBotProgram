require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { handleChatMessage, timerText } = require('../src/bot/chatCommands');
const store = require('../src/bot/commandStore');
const channelStore = require('../src/bot/channelStore');
const { StreamInfoError } = require('../src/bot/streamInfo');
const {
  isTimeZone, formatClock, formatDay, parseLocal, formatCountdown,
} = require('../src/bot/timeText');

const NOW = Date.parse('2026-12-17T20:00:00Z'); // 21:00 in Amsterdam.
const channel = { id: '100', login: 'kjeld', displayName: 'Kjeld' };
const noPermission = async () => { throw new StreamInfoError('no permission'); };

// A fake Twitch with every lookup the variables use.
function fakeInfo(overrides = {}) {
  return {
    liveSince: async () => new Date('2026-12-17T18:55:00Z'),
    channel: async (id) => ({ game: id === '11' ? 'Tetris' : 'Minecraft', title: 'Castle' }),
    user: async (login) => (login === 'friend' ? { id: '11', login: 'friend', displayName: 'Friend' } : null),
    userById: async () => ({ id: '10', createdAt: new Date('2020-12-17T12:00:00Z') }),
    followedAt: async () => null,
    followers: async () => 1234,
    viewers: async () => 56,
    schedule: async () => ({ start: new Date('2026-12-18T19:00:00Z'), title: 'Building', category: 'Minecraft' }),
    lastClip: async () => 'https://clips.twitch.tv/abc',
    lastVod: async () => null,
    lastEvent: (id, types) => (types.includes('raid') ? 'Raider' : null),
    chatters: async () => ({ total: 3, names: ['Only'] }),
    subs: async () => 42,
    subTier: async () => '2000',
    goals: async () => [{ type: 'subscription_count', current_amount: 45, target_amount: 50, description: 'New emote' }],
    hypeTrain: async () => ({ level: 2, progress: 600, goal: 1000 }),
    topBits: async () => [{ rank: 1, user_name: 'Big', score: 500 }, { rank: 2, user_name: 'Small', score: 20 }],
    ...overrides,
  };
}

async function chat(text, { info = fakeInfo(), badges = [] } = {}) {
  const replies = [];
  await handleChatMessage({
    broadcaster_user_id: channel.id,
    broadcaster_user_login: channel.login,
    broadcaster_user_name: channel.displayName,
    chatter_user_id: '10',
    chatter_user_name: 'Viewer',
    chatter_user_login: 'viewer',
    badges,
    message: { text },
  }, async (reply) => { replies.push(reply); }, info);
  return replies;
}

// One command "!t" with this text, and its answer.
async function say(response, text = '!t', options) {
  if (store.getCommand(channel.id, 't')) store.removeCommand(channel.id, 't');
  store.addCommand(channel.id, 't', response, 'x');
  store.updateCommand(channel.id, 't', { cooldown: 0 });
  return (await chat(text, options))[0];
}

test.before(() => {
  channelStore.addChannel(channel);
  channelStore.setTimezone(channel.id, 'Europe/Amsterdam');
});
test.beforeEach((t) => t.mock.timers.enable({ apis: ['Date'], now: NOW }));

// ---------- What the chatter typed ----------

test('{1}..{9} and {args}: the words after the command', async () => {
  assert.equal(await say('{1} loves {2}! [{3}] ({args})', '!t Kjeld pizza'), 'Kjeld loves pizza! [] (Kjeld pizza)');
});

test('typed words cannot add variables to the answer', async () => {
  assert.equal(await say('You said: {args}', '!t {subs} {channel}'), 'You said: subs channel');
});

test('{game:name} and {game:{1}}: another channel\'s game', async () => {
  assert.equal(await say('{game} / {game:friend} / {game:@Friend} / {game:nobody}'), 'Minecraft / Tetris / Tetris / unknown');
  assert.equal(await say('Go see {1}, playing {game:{1}}', '!t friend'), 'Go see friend, playing Tetris');
});

// ---------- Twitch ----------

test('Twitch variables without the streamer\'s permission', async () => {
  assert.equal(await say('{followers} followers, {viewers} viewers'), '1234 followers, 56 viewers');
  assert.equal(await say('{viewers}', '!t', { info: fakeInfo({ viewers: async () => null }) }), 'offline');
  assert.equal(await say('Account: {accountage}'), 'Account: 6 years');
  assert.equal(await say('Next: {schedule}'), 'Next: 18 December 2026 at 20:00: Building');
  assert.equal(await say('{lastclip} {lastvod}'), 'https://clips.twitch.tv/abc no broadcasts yet');
  assert.equal(await say('{lastraider} {lastfollower}'), 'Raider nobody yet');
});

test('variables with the streamer\'s permission', async () => {
  assert.equal(await say('{subs} subs, {chatters} in chat, hi {randomchatter}'), '42 subs, 3 in chat, hi Only');
  assert.equal(await say('{subtier}'), 'Tier 2');
  assert.equal(await say('Goal: {goal}'), 'Goal: 45/50 subs (New emote)');
  assert.equal(await say('Hype: {hypetrain}'), 'Hype: level 2 (60%)');
  assert.equal(await say('{topbits}'), '1. Big (500), 2. Small (20)');
});

test('without the permission those say "unknown"', async () => {
  const info = fakeInfo({ subs: noPermission, goals: noPermission, chatters: noPermission });
  assert.equal(await say('{subs} / {goal} / {randomchatter}', '!t', { info }), 'unknown / unknown / unknown');
});

test('nothing going on', async () => {
  const info = fakeInfo({
    goals: async () => [], hypeTrain: async () => null, topBits: async () => [], subTier: async () => null, schedule: async () => null,
  });
  assert.equal(await say('{goal} / {hypetrain} / {topbits} / {subtier} / {schedule}', '!t', { info }),
    'no goal right now / no hype train right now / no cheers yet / not subscribed / nothing planned');
});

// ---------- Sub badge and time ----------

test('{subage}: from the sub badge', async () => {
  assert.equal(await say('{subage}', '!t', { badges: [{ set_id: 'subscriber', id: '12', info: '14' }] }), '14 months');
  assert.equal(await say('{subage}', '!t', { badges: [{ set_id: 'founder', id: '0', info: '1' }] }), '1 month');
  assert.equal(await say('{subage}'), 'not subscribed');
});

test('{time}, {date} and {countdown} in the channel\'s time zone', async () => {
  assert.equal(await say('{time} on {date}'), '21:00 on 17 December 2026');
  assert.equal(await say('{countdown:2026-12-18 23:30}'), '1 day 2 hours');
  assert.equal(await say('{countdown:2026-12-17 21:45}'), '45 minutes');
  assert.equal(await say('{countdown:2026-12-01}'), 'it already started');
  assert.equal(await say('{countdown:soon}'), '{countdown:soon}');
});

test('timeText: time zones, clock changes and countdowns', () => {
  assert.equal(isTimeZone('Europe/Amsterdam'), true);
  assert.equal(isTimeZone('Mars/Base'), false);
  assert.equal(isTimeZone(''), false);
  // Summer time in Amsterdam is UTC+2, winter UTC+1.
  assert.equal(parseLocal('2026-07-01 12:00', 'Europe/Amsterdam').toISOString(), '2026-07-01T10:00:00.000Z');
  assert.equal(parseLocal('2026-12-31', 'Europe/Amsterdam').toISOString(), '2026-12-30T23:00:00.000Z');
  assert.equal(parseLocal('2026-13-01', 'UTC'), null);
  const at = new Date('2026-07-01T10:00:00Z');
  assert.equal(formatClock(at, 'America/New_York'), '06:00');
  assert.equal(formatDay(at, 'Asia/Tokyo'), '1 July 2026');
  assert.equal(formatCountdown(new Date(NOW + 30 * 1000), new Date(NOW)), 'less than a minute');
  assert.equal(formatCountdown(new Date(NOW - 1), new Date(NOW)), null);
});

test('timer posts fill in the new variables too, with no typed words', async () => {
  store.addCommand(channel.id, 'promo', '[{1}] {channel} has {followers} followers, {time}', 'x');
  const text = await timerText(channel, store.getCommand(channel.id, 'promo'), fakeInfo());
  assert.equal(text, '[] Kjeld has 1234 followers, 21:00');
});
