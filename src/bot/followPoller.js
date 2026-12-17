// Follows without making the bot a moderator.
//
// Twitch only sends follow events to a moderator of the channel. When the bot is not a
// moderator, but the streamer gave the bot the "Followers" permission (see
// src/streamerTokens.js), the bot asks Twitch every POLL_MS for the newest followers with
// the streamer's own login, and handles the new ones like a follow event. So a follow
// message can come up to POLL_MS later than with a moderator bot.
//
// Kept in memory: after a restart the first check only remembers who follows, so
// nobody is thanked twice.

const POLL_MS = 20 * 1000;
const PAGE = 20; // Followers asked per check: more new ones at once are not thanked.

// fetchFollowers(channelId): the newest followers, newest first:
//   [{ user_id, user_login, user_name, followed_at }], or null without permission.
// onFollow(channel, follower): one new follower.
function createFollowPoller({ fetchFollowers, onFollow }) {
  const seen = new Map(); // channelId -> { since: newest followed_at, ids: Set of user ids at that moment }

  async function pollChannel(channel) {
    const followers = await fetchFollowers(channel.id);
    if (!followers) {
      seen.delete(channel.id); // No permission (anymore): start fresh when it comes back.
      return;
    }
    const last = seen.get(channel.id);
    const newest = followers[0]?.followed_at || '';
    if (!last) {
      // First check: remember who follows already, thank nobody.
      seen.set(channel.id, { since: newest, ids: new Set(followers.filter((f) => f.followed_at === newest).map((f) => f.user_id)) });
      return;
    }
    // Newer than the last check (or at the same second, but not seen yet). Oldest first.
    const fresh = followers
      .filter((f) => f.followed_at > last.since || (f.followed_at === last.since && !last.ids.has(f.user_id)))
      .reverse();
    if (fresh.length === 0) return;
    const top = fresh[fresh.length - 1].followed_at;
    seen.set(channel.id, {
      since: top,
      ids: new Set([...(top === last.since ? last.ids : []), ...followers.filter((f) => f.followed_at === top).map((f) => f.user_id)]),
    });
    for (const follower of fresh) await onFollow(channel, follower);
  }

  // channels: the channels to check now ([{ id, login, displayName }]).
  async function poll(channels) {
    for (const channel of channels) {
      await pollChannel(channel).catch((err) => console.error(`Bot: checking followers of #${channel.login} failed:`, err.message));
    }
  }

  const forget = (channelId) => seen.delete(channelId);

  return { poll, forget };
}

module.exports = { createFollowPoller, POLL_MS, PAGE };
