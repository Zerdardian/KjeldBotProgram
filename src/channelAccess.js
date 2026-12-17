// What a logged-in user may do in a channel. Used by the pages (src/pages.js) and the
// API (src/api.js), so the rules are the same everywhere.
//
// - Your own channel: everything, if you may use the dashboard yourself (BOT_ADMINS or
//   DASHBOARD_ALLOWED_USERS, see ./access.js).
// - Someone else's channel: only what that streamer allowed you as a dashboard
//   moderator (see ./moderatorStore.js).
//
// An access: { channel: { id, login, displayName, profileImageUrl }, isOwner, permissions }.
// permissions is a list from moderatorStore.PERMISSIONS (all of them for the owner).

const { isAllowed } = require('./access');
const moderators = require('./moderatorStore');

// The user's access to the channel with this Twitch name. null: no access at all.
function accessTo(user, channelLogin) {
  if (!user) return null;
  const login = String(channelLogin || '').toLowerCase();
  if (login === user.login) {
    if (!isAllowed(user.login)) return null;
    return {
      channel: { id: user.id, login: user.login, displayName: user.displayName, profileImageUrl: user.profileImageUrl || '' },
      isOwner: true,
      permissions: [...moderators.PERMISSIONS],
    };
  }
  const managed = moderators.channelsFor(user).find((channel) => channel.login === login);
  if (!managed) return null;
  return {
    channel: { id: managed.id, login: managed.login, displayName: managed.displayName, profileImageUrl: managed.profileImageUrl },
    isOwner: false,
    permissions: managed.permissions,
  };
}

// need: 'owner' (only the streamer), 'any' (any access), a permission like 'commands',
// or a list of permissions (one of them is enough).
function allows(access, need) {
  if (!access) return false;
  if (need === 'owner') return access.isOwner;
  if (need === 'any') return true;
  const needed = Array.isArray(need) ? need : [need];
  return needed.some((permission) => access.permissions.includes(permission));
}

// May this user log in? Admins, allowed users, and anyone who moderates a channel.
function canLogIn(user) {
  return isAllowed(user.login) || moderators.channelsFor(user).length > 0;
}

module.exports = { accessTo, allows, canLogIn };
