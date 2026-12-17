// The channels the bot has been added to, saved in the database (table channels),
// so the bot rejoins them after a restart.
// Each channel: { id, login, displayName, addedAt, sharedChatOwnOnly, timezone }.
//   sharedChatOwnOnly  true: during Shared Chat the bot's replies only show in this
//                      channel's own chat. false: in every channel of the session.
//   timezone           for {time}, {date} and {countdown}, e.g. "Europe/Amsterdam".
//                      '' = the time zone of the server.

const { db } = require('../db');

const SELECT = `
  SELECT twitch_id AS id, login, display_name AS displayName, added_at AS addedAt,
         shared_chat_own_only AS sharedChatOwnOnly, timezone
  FROM channels`;

// SQLite has no true/false: it stores 1/0. Turn that back into a boolean.
const toChannel = (row) => row && { ...row, sharedChatOwnOnly: row.sharedChatOwnOnly === 1 };

function loadChannels() {
  return db.prepare(`${SELECT} ORDER BY added_at`).all().map(toChannel);
}

// One channel by its Twitch id. null if the bot is not in it.
function getChannel(channelId) {
  return toChannel(db.prepare(`${SELECT} WHERE twitch_id = ?`).get(channelId)) || null;
}

// Adds a channel. If it was already added, only its name is updated (a streamer can
// rename their Twitch account; the id stays the same). Settings are kept.
function addChannel(channel) {
  db.prepare(`
    INSERT INTO channels (twitch_id, login, display_name)
    VALUES (@id, @login, @displayName)
    ON CONFLICT (twitch_id) DO UPDATE SET
      login = excluded.login,
      display_name = excluded.display_name
  `).run({ id: channel.id, login: channel.login, displayName: channel.displayName });
}

function removeChannel(channelId) {
  db.prepare('DELETE FROM channels WHERE twitch_id = ?').run(channelId);
}

// Turns "replies only in my own chat during Shared Chat" on (true) or off (false).
function setSharedChatOwnOnly(channelId, ownOnly) {
  db.prepare('UPDATE channels SET shared_chat_own_only = ? WHERE twitch_id = ?').run(ownOnly ? 1 : 0, channelId);
}

// timezone: a name like "Europe/Amsterdam" (checked by the caller), or '' for the server's.
function setTimezone(channelId, timezone) {
  db.prepare('UPDATE channels SET timezone = ? WHERE twitch_id = ?').run(timezone, channelId);
}

// Finds a channel the bot is in by its Twitch name (lowercase). null if it is not in it.
function findChannelByLogin(login) {
  return toChannel(db.prepare(`${SELECT} WHERE login = ?`).get(String(login).toLowerCase())) || null;
}

module.exports = {
  loadChannels, getChannel, addChannel, removeChannel, setSharedChatOwnOnly, setTimezone, findChannelByLogin,
};
