// Dashboard moderators (table moderators): people a streamer lets help manage their
// channel on the dashboard. The streamer picks them on /<name>/moderators, and picks
// per moderator what they may do (PERMISSIONS below).
//
// This is separate from Twitch's own moderators: being a mod in Twitch chat gives no
// dashboard access, and a dashboard moderator does not have to be a Twitch mod.
//
// Moderators are added by Twitch name. The first time they log in, their Twitch id is
// saved too. From then on only that account counts: if they rename, they keep access,
// and someone who later takes their old name does not get it.

const { db } = require('./db');
const { CommandError } = require('./bot/commandStore');
const { normalizeLogin } = require('./bot/regularStore');

// What a moderator can be allowed to do, in this order on the page.
const PERMISSIONS = ['commands', 'regulars', 'counters', 'quotes', 'moderation', 'chat', 'settings'];
const PERMISSION_LABELS = {
  commands: 'Commands',
  regulars: 'Regulars',
  counters: 'Counters',
  quotes: 'Quotes',
  moderation: 'Moderation',
  chat: 'Chat',
  settings: 'Bot settings',
};
const DEFAULT_PERMISSIONS = ['commands'];
const MAX_MODERATORS = 50; // Per channel.

// Checks a list of permissions and puts it in the standard order, without doubles.
function normalizePermissions(permissions) {
  if (!Array.isArray(permissions)) throw new CommandError('permissions must be a list, like ["commands", "chat"].');
  for (const permission of permissions) {
    if (!PERMISSIONS.includes(permission)) {
      throw new CommandError(`Unknown permission "${String(permission).slice(0, 30)}". Use: ${PERMISSIONS.join(', ')}.`);
    }
  }
  return PERMISSIONS.filter((permission) => permissions.includes(permission));
}

const toModerator = (row) => row && {
  login: row.login,
  permissions: JSON.parse(row.permissions),
  hasLoggedIn: row.moderatorId !== null,
  addedBy: row.addedBy,
  addedAt: row.addedAt,
};

// The moderators of one channel, by name.
function listModerators(channelId) {
  return db.prepare(`
    SELECT moderator_login AS login, moderator_id AS moderatorId, permissions, added_by AS addedBy, added_at AS addedAt
    FROM moderators WHERE channel_id = ? ORDER BY moderator_login
  `).all(channelId).map(toModerator);
}

function getModerator(channelId, login) {
  return toModerator(db.prepare(`
    SELECT moderator_login AS login, moderator_id AS moderatorId, permissions, added_by AS addedBy, added_at AS addedAt
    FROM moderators WHERE channel_id = ? AND moderator_login = ?
  `).get(channelId, login)) || null;
}

// channel: the streamer, { id, login, displayName, profileImageUrl }. Returns the new moderator.
function addModerator(channel, login, permissions = DEFAULT_PERMISSIONS, addedBy = channel.login) {
  login = normalizeLogin(login);
  permissions = normalizePermissions(permissions);
  if (login === channel.login) throw new CommandError('You cannot add yourself: you can already do everything in your channel.');
  const count = db.prepare('SELECT COUNT(*) AS n FROM moderators WHERE channel_id = ?').get(channel.id).n;
  if (count >= MAX_MODERATORS) throw new CommandError(`A channel can have at most ${MAX_MODERATORS} moderators.`);

  const result = db.prepare(`
    INSERT OR IGNORE INTO moderators
      (channel_id, channel_login, channel_display_name, channel_profile_image_url, moderator_login, permissions, added_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(channel.id, channel.login, channel.displayName, channel.profileImageUrl || '', login, JSON.stringify(permissions), addedBy);
  // The streamer's name and picture on their other rows too.
  db.prepare(`
    UPDATE moderators SET channel_login = ?, channel_display_name = ?, channel_profile_image_url = ? WHERE channel_id = ?
  `).run(channel.login, channel.displayName, channel.profileImageUrl || '', channel.id);
  if (result.changes === 0) throw new CommandError(`${login} is already a moderator.`);
  return getModerator(channel.id, login);
}

function updateModerator(channelId, login, permissions) {
  login = normalizeLogin(login);
  permissions = normalizePermissions(permissions);
  const result = db.prepare('UPDATE moderators SET permissions = ? WHERE channel_id = ? AND moderator_login = ?')
    .run(JSON.stringify(permissions), channelId, login);
  if (result.changes === 0) throw new CommandError(`${login} is not a moderator.`, 404);
  return getModerator(channelId, login);
}

function removeModerator(channelId, login) {
  login = normalizeLogin(login);
  const result = db.prepare('DELETE FROM moderators WHERE channel_id = ? AND moderator_login = ?').run(channelId, login);
  if (result.changes === 0) throw new CommandError(`${login} is not a moderator.`, 404);
  return login;
}

// The channels a user helps manage: [{ id, login, displayName, profileImageUrl, permissions }].
// A row counts when it has the user's Twitch id, or (not logged in since being added)
// the user's name and no id yet.
function channelsFor(user) {
  return db.prepare(`
    SELECT channel_id AS id, channel_login AS login, channel_display_name AS displayName,
           channel_profile_image_url AS profileImageUrl, permissions
    FROM moderators
    WHERE moderator_id = @id OR (moderator_id IS NULL AND moderator_login = @login)
    ORDER BY channel_login
  `).all({ id: user.id, login: user.login.toLowerCase() })
    .map((row) => ({ ...row, permissions: JSON.parse(row.permissions) }));
}

// Called when someone logs in. Saves their Twitch id where they were added by name,
// follows a rename (their own, as a moderator or as a streamer) and a new profile picture.
function rememberUser(user) {
  db.transaction(() => {
    db.prepare('UPDATE moderators SET moderator_id = @id WHERE moderator_id IS NULL AND moderator_login = @login')
      .run({ id: user.id, login: user.login });
    // OR IGNORE: if the streamer also added the new name separately, keep both rows as they are.
    db.prepare('UPDATE OR IGNORE moderators SET moderator_login = @login WHERE moderator_id = @id AND moderator_login != @login')
      .run({ id: user.id, login: user.login });
    db.prepare(`
      UPDATE moderators SET channel_login = @login, channel_display_name = @displayName,
                            channel_profile_image_url = @profileImageUrl
      WHERE channel_id = @id
    `).run({ id: user.id, login: user.login, displayName: user.displayName, profileImageUrl: user.profileImageUrl || '' });
  })();
}

module.exports = {
  PERMISSIONS,
  PERMISSION_LABELS,
  DEFAULT_PERMISSIONS,
  normalizePermissions,
  listModerators,
  getModerator,
  addModerator,
  updateModerator,
  removeModerator,
  channelsFor,
  rememberUser,
};
