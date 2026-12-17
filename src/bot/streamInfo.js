// Information about a channel from the Twitch API, for the built-in commands (!uptime,
// !game, !title, !followage) and the variables in command texts ({uptime}, {subs}, ...).
//
// createStreamInfo(api, { streamerApi, recentEvents }):
//   api(method, path)    the bot's own Twitch calls (see ./bot.js), with the bot's token
//   streamerApi(...)     calls with the streamer's own login (see src/streamerTokens.js),
//                        for what Twitch only shows the streamer: subs, goals, chatters,
//                        hype train, bits leaderboard. Without that permission these say
//                        "the streamer has not given the bot this permission".
//   recentEvents(id)     the channel's recent follows, subs and raids (./channelEvents.js)
// Results are kept for CACHE_MS, so a busy chat does not ask Twitch the same thing many
// times.
//
// Followers (!followage): with the streamer's permission, or else the bot must be a
// moderator in the channel (with the bot account connected after v0.6.0).

const CACHE_MS = 30 * 1000;

// Twitch refused, e.g. because the bot is not a moderator. The message can go in chat.
class StreamInfoError extends Error {}

const NO_PERMISSION = 'the streamer has not given the bot this permission yet (Settings, Bot permissions)';
const CLIP_DAYS = 30; // {lastclip}: the newest clip of the last 30 days.

function createStreamInfo(api, { streamerApi = null, recentEvents = () => [] } = {}) {
  const cache = new Map(); // key -> { value, until }

  async function cached(key, load) {
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    const value = await load();
    cache.set(key, { value, until: Date.now() + CACHE_MS });
    return value;
  }

  async function getData(path) {
    const response = await api('GET', path);
    if (!response.ok) {
      const error = new Error(`Twitch API ${path.split('?')[0]} failed: ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return (await response.json()).data;
  }

  // The whole answer, as the bot. 404 gives null (e.g. no stream schedule).
  async function getJson(path) {
    const response = await api('GET', path);
    if (response.status === 404) return null;
    if (!response.ok) {
      const error = new Error(`Twitch API ${path.split('?')[0]} failed: ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  // The whole answer, with the streamer's own login and permission `scope`.
  async function asStreamer(channelId, scope, path) {
    const response = streamerApi ? await streamerApi(channelId, scope, 'GET', path) : null;
    if (!response) throw new StreamInfoError(NO_PERMISSION);
    if (!response.ok) throw new Error(`Twitch API ${path.split('?')[0]} failed: ${response.status}`);
    return response.json();
  }

  const id = encodeURIComponent;

  const info = {
    // The current stream ({ started_at, viewer_count, ... }), or null when offline.
    stream(channelId) {
      return cached(`stream:${channelId}`, async () => (await getData(`/streams?user_id=${id(channelId)}`))[0] || null);
    },

    // When the current stream started (a Date), or null when the channel is offline.
    async liveSince(channelId) {
      const stream = await info.stream(channelId);
      return stream ? new Date(stream.started_at) : null;
    },

    // Viewers right now, or null when offline.
    async viewers(channelId) {
      return (await info.stream(channelId))?.viewer_count ?? null;
    },

    // How many follow the channel. Twitch tells everyone the total.
    followers(channelId) {
      return cached(`followers:${channelId}`, async () => (await getJson(`/channels/followers?broadcaster_id=${id(channelId)}&first=1`)).total);
    },

    // The channel's game (category) and title, also when offline: { game, title }.
    channel(channelId) {
      return cached(`channel:${channelId}`, async () => {
        const [channel] = await getData(`/channels?broadcaster_id=${encodeURIComponent(channelId)}`);
        return { game: channel?.game_name || '', title: channel?.title || '' };
      });
    },

    // A Twitch account by name: { id, login, displayName }, or null if it does not exist.
    user(login) {
      return cached(`user:${login.toLowerCase()}`, async () => {
        const [user] = await getData(`/users?login=${encodeURIComponent(login)}`);
        return user ? { id: user.id, login: user.login, displayName: user.display_name, createdAt: new Date(user.created_at) } : null;
      });
    },

    // A Twitch account by id, like user(login).
    userById(userId) {
      return cached(`userid:${userId}`, async () => {
        const [user] = await getData(`/users?id=${id(userId)}`);
        return user ? { id: user.id, login: user.login, displayName: user.display_name, createdAt: new Date(user.created_at) } : null;
      });
    },

    // The next planned stream on the channel's Twitch schedule: { start, title, category },
    // or null when there is none.
    schedule(channelId) {
      return cached(`schedule:${channelId}`, async () => {
        const answer = await getJson(`/schedule?broadcaster_id=${id(channelId)}&first=5`);
        const next = (answer?.data?.segments || []).find((segment) => !segment.canceled_until);
        return next ? { start: new Date(next.start_time), title: next.title, category: next.category?.name || '' } : null;
      });
    },

    // The address of the newest clip of the last CLIP_DAYS days, or null.
    lastClip(channelId) {
      return cached(`clip:${channelId}`, async () => {
        const since = new Date(Date.now() - CLIP_DAYS * 24 * 60 * 60 * 1000).toISOString();
        const clips = await getData(`/clips?broadcaster_id=${id(channelId)}&started_at=${id(since)}&first=100`);
        const newest = clips.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
        return newest ? newest.url : null;
      });
    },

    // The address of the last broadcast (VOD), or null.
    lastVod(channelId) {
      return cached(`vod:${channelId}`, async () => (await getData(`/videos?user_id=${id(channelId)}&type=archive&first=1`))[0]?.url || null);
    },

    // The newest follow/sub/raid the bot saw (since it started): the user's name, or null.
    // types: e.g. ['sub', 'resub', 'giftsub'].
    lastEvent(channelId, types) {
      return recentEvents(channelId).find((event) => types.includes(event.type))?.user || null;
    },

    // ----- With the streamer's permission -----

    // People in chat: { total, names }.
    chatters(channelId) {
      return cached(`chatters:${channelId}`, async () => {
        const answer = await asStreamer(channelId, 'moderator:read:chatters',
          `/chat/chatters?broadcaster_id=${id(channelId)}&moderator_id=${id(channelId)}&first=1000`);
        return { total: answer.total, names: answer.data.map((chatter) => chatter.user_name) };
      });
    },

    // How many subscribers (Twitch counts the streamer too).
    subs(channelId) {
      return cached(`subs:${channelId}`, async () => (await asStreamer(channelId, 'channel:read:subscriptions',
        `/subscriptions?broadcaster_id=${id(channelId)}&first=1`)).total);
    },

    // A viewer's sub tier ('1000', '2000', '3000'), or null when not subscribed.
    subTier(channelId, userId) {
      return cached(`subtier:${channelId}:${userId}`, async () => (await asStreamer(channelId, 'channel:read:subscriptions',
        `/subscriptions?broadcaster_id=${id(channelId)}&user_id=${id(userId)}`)).data[0]?.tier || null);
    },

    // The channel's creator goals: [{ type, current_amount, target_amount, description }].
    goals(channelId) {
      return cached(`goals:${channelId}`, async () => (await asStreamer(channelId, 'channel:read:goals',
        `/goals?broadcaster_id=${id(channelId)}`)).data);
    },

    // The hype train going on now ({ level, progress, goal, ... }), or null.
    hypeTrain(channelId) {
      return cached(`hypetrain:${channelId}`, async () => (await asStreamer(channelId, 'channel:read:hype_train',
        `/hypetrain/status?broadcaster_id=${id(channelId)}`)).data?.[0]?.current || null);
    },

    // The top 3 cheerers of all time: [{ user_name, score, rank }].
    topBits(channelId) {
      return cached(`bits:${channelId}`, async () => (await asStreamer(channelId, 'bits:read',
        '/bits/leaderboard?count=3&period=all')).data);
    },

    // Since when userId follows the channel (a Date), or null when they do not follow it.
    // With the streamer's permission if given, or else as the bot (as a moderator).
    followedAt(channelId, userId) {
      return cached(`follow:${channelId}:${userId}`, async () => {
        const path = `/channels/followers?broadcaster_id=${id(channelId)}&user_id=${id(userId)}`;
        try {
          const asOwner = streamerApi ? await streamerApi(channelId, 'moderator:read:followers', 'GET', path) : null;
          const [follow] = asOwner?.ok ? (await asOwner.json()).data : await getData(path);
          return follow ? new Date(follow.followed_at) : null;
        } catch (err) {
          if (err.status === 401 || err.status === 403) {
            throw new StreamInfoError('I need to be a moderator here to see followers, or the streamer can give me permission in Settings.');
          }
          throw err;
        }
      });
    },
  };
  return info;
}

// ---------- Turning times into text ----------

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// How long a stream has been live: "2 hours 5 minutes", "45 minutes", "less than a minute".
function formatUptime(since, now = new Date()) {
  const minutes = Math.floor((now - since) / 60000);
  if (minutes < 1) return 'less than a minute';
  const hours = Math.floor(minutes / 60);
  const parts = [];
  if (hours) parts.push(plural(hours, 'hour'));
  if (minutes % 60) parts.push(plural(minutes % 60, 'minute'));
  return parts.join(' ');
}

// How long ago a date was, in calendar years, months and days: "1 year 2 months 3 days".
// Uses at most the two largest parts ("1 year 2 months"), like most chat bots.
function formatAge(since, now = new Date()) {
  let years = now.getUTCFullYear() - since.getUTCFullYear();
  let months = now.getUTCMonth() - since.getUTCMonth();
  let days = now.getUTCDate() - since.getUTCDate();
  if (days < 0) {
    months -= 1;
    // Days in the month before `now`'s month.
    days += new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)).getUTCDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  const parts = [];
  if (years) parts.push(plural(years, 'year'));
  if (months) parts.push(plural(months, 'month'));
  if (days) parts.push(plural(days, 'day'));
  return parts.length ? parts.slice(0, 2).join(' ') : 'less than a day';
}

// "3 March 2025"
const formatDate = (date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

module.exports = { createStreamInfo, StreamInfoError, formatUptime, formatAge, formatDate };
