// Who may do what, based on two lists of Twitch names in .env (separated by commas):
//
//   DASHBOARD_ALLOWED_USERS  may log in and add the bot to their own channel
//   BOT_ADMINS               may also manage the bot itself (bot account, start/stop).
//                            Admins can always log in, also when not in the allowed list.

function readList(name) {
  return (process.env[name] || '')
    .split(',')
    .map((login) => login.trim().toLowerCase())
    .filter(Boolean);
}

const isAdmin = (login) => readList('BOT_ADMINS').includes(login.toLowerCase());
const isAllowed = (login) => isAdmin(login) || readList('DASHBOARD_ALLOWED_USERS').includes(login.toLowerCase());

function warnIfNobodyCanLogIn() {
  if (readList('BOT_ADMINS').length === 0) {
    console.warn('BOT_ADMINS is empty in .env: nobody can connect the bot account or start the bot.');
  }
  if (readList('BOT_ADMINS').length === 0 && readList('DASHBOARD_ALLOWED_USERS').length === 0) {
    console.warn('BOT_ADMINS and DASHBOARD_ALLOWED_USERS are empty in .env: nobody can log in.');
  }
}

module.exports = { isAdmin, isAllowed, warnIfNobodyCanLogIn };
