// The channels the bot has been added to, saved in the database (table channels),
// so the bot rejoins them after a restart. Each channel: { id, login, displayName, addedAt }.

const { db } = require('../db');

function loadChannels() {
  return db.prepare(`
    SELECT twitch_id AS id, login, display_name AS displayName, added_at AS addedAt
    FROM channels
    ORDER BY added_at
  `).all();
}

// Adds a channel. If it was already added, only its name is updated (a streamer can
// rename their Twitch account; the id stays the same).
function addChannel(channel) {
  db.prepare(`
    INSERT INTO channels (twitch_id, login, display_name)
    VALUES (@id, @login, @displayName)
    ON CONFLICT (twitch_id) DO UPDATE SET
      login = excluded.login,
      display_name = excluded.display_name
  `).run(channel);
}

function removeChannel(channelId) {
  db.prepare('DELETE FROM channels WHERE twitch_id = ?').run(channelId);
}

// Finds a channel the bot is in by its Twitch name (lowercase). null if it is not in it.
function findChannelByLogin(login) {
  return db.prepare(`
    SELECT twitch_id AS id, login, display_name AS displayName, added_at AS addedAt
    FROM channels WHERE login = ?
  `).get(String(login).toLowerCase()) || null;
}

module.exports = { loadChannels, addChannel, removeChannel, findChannelByLogin };
