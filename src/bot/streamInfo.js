// Information about a channel from the Twitch API, for the built-in commands (!uptime,
// !game, !title, !followage) and variables ({uptime}, {game}, {title}, {followage}).
//
// createStreamInfo(api) gets the bot's own api(method, path) function (see ./bot.js),
// so it uses the bot account's token. Results are kept for CACHE_MS, so a busy chat
// does not ask Twitch the same thing many times.
//
// !followage needs more than the rest: Twitch only tells moderators (and the streamer)
// who follows a channel. So the bot must be a moderator in the channel, and the bot
// account needs the moderator:read:followers permission (connected after v0.6.0).

const CACHE_MS = 30 * 1000;

// Twitch refused, e.g. because the bot is not a moderator. The message can go in chat.
class StreamInfoError extends Error {}

function createStreamInfo(api) {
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

  return {
    // When the current stream started (a Date), or null when the channel is offline.
    liveSince(channelId) {
      return cached(`live:${channelId}`, async () => {
        const [stream] = await getData(`/streams?user_id=${encodeURIComponent(channelId)}`);
        return stream ? new Date(stream.started_at) : null;
      });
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
        return user ? { id: user.id, login: user.login, displayName: user.display_name } : null;
      });
    },

    // Since when userId follows the channel (a Date), or null when they do not follow it.
    followedAt(channelId, userId) {
      return cached(`follow:${channelId}:${userId}`, async () => {
        try {
          const [follow] = await getData(
            `/channels/followers?broadcaster_id=${encodeURIComponent(channelId)}&user_id=${encodeURIComponent(userId)}`,
          );
          return follow ? new Date(follow.followed_at) : null;
        } catch (err) {
          if (err.status === 401 || err.status === 403) {
            throw new StreamInfoError('I need to be a moderator here to see followers (and an admin may need to reconnect the bot account).');
          }
          throw err;
        }
      });
    },
  };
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
