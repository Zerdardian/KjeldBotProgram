// Settings (/<username>/settings): adding and removing the bot in a channel, its Shared
// Chat and time zone settings, and (for the streamer) the bot's permissions. Moderators only see the buttons they may use: elements with
// data-needs="owner" are for the streamer, data-needs="settings" also for moderators
// with the Bot settings permission.

// Hides what this user may not use. access: from /api/bot.
function applyAccess(access) {
  for (const el of document.querySelectorAll('[data-needs]')) {
    const need = el.dataset.needs;
    const allowed = need === 'owner' ? access.isOwner : access.permissions.includes(need);
    if (!allowed) el.dataset.denied = '';
  }
}

// The streamer's permissions: [{ label, usedFor, given }], or undefined for others.
function showPermissions(permissions) {
  $('permissions').hidden = !permissions;
  if (!permissions) return;
  const items = permissions.map((permission) => {
    const fragment = document.createDocumentFragment();
    const label = document.createElement('strong');
    label.textContent = permission.label;
    const state = document.createElement('span');
    state.className = permission.given ? 'badge badge--on' : 'badge';
    state.textContent = permission.given ? 'given' : 'not given';
    const usedFor = document.createElement('span');
    usedFor.className = 'muted';
    usedFor.textContent = ` for ${permission.usedFor}`;
    fragment.append(label, ' ', state, usedFor);
    return fragment;
  });
  listItems($('permission-list'), items, '');
  const given = permissions.filter((p) => p.given).length;
  $('permissions-give').textContent = given === 0 ? 'Give permissions' : 'Ask for missing permissions';
  $('permissions-give').hidden = given === permissions.length;
  $('permissions-remove').hidden = given === 0;
}

let timezoneFilled = false; // Fill the field once, so a refresh never overwrites typing.

function showTimezone(bot, mine) {
  $('timezone-card').hidden = !mine || 'denied' in $('timezone-card').dataset;
  $('server-timezone').textContent = bot.serverTimeZone || '-';
  if (mine && !timezoneFilled) {
    $('timezone').value = mine.timezone || '';
    timezoneFilled = true;
  }
}

// The time zones the browser knows, as suggestions while typing.
if (Intl.supportedValuesOf) {
  $('timezones').replaceChildren(...Intl.supportedValuesOf('timeZone').map((zone) => {
    const option = document.createElement('option');
    option.value = zone;
    return option;
  }));
}

async function refresh() {
  const bot = await fetchBot();
  if (!bot) return;

  $('bot-account').textContent = bot.botAccount || 'not set up yet';
  setStatus($('bot-status'), bot.status);
  for (const el of document.querySelectorAll('.bot-name')) el.textContent = bot.botAccount || 'botname';

  applyAccess(bot.access);
  const mine = bot.myChannel;
  showPermissions(bot.streamerPermissions);
  showTimezone(bot, mine);
  $('channel-off').hidden = Boolean(mine);
  $('channel-on').hidden = !mine;
  $('channel-add').disabled = !bot.botAccount;
  $('shared-chat').hidden = !mine || 'denied' in $('shared-chat').dataset;
  if (mine) {
    const { status, label } = channelState(mine);
    setStatus($('channel-state'), status, label);
    $('shared-chat-own-only').checked = mine.sharedChatOwnOnly;
    $('shared-chat-warning').textContent = mine.sharedChatWarning || '';
    $('shared-chat-warning').hidden = !mine.sharedChatWarning;
    $('event-warning').textContent = mine.eventWarning || '';
    $('event-warning').hidden = !mine.eventWarning || 'denied' in $('event-warning').dataset;
  }
}

$('shared-chat-own-only').addEventListener('change', async (event) => {
  const ownOnly = event.target.checked;
  await send('PUT', api('/api/bot/channel'), { sharedChatOwnOnly: ownOnly },
    ownOnly ? 'The bot now only replies in the streamer\'s own chat.' : 'The bot now replies in every shared chat.');
  refresh();
});

$('timezone-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const timezone = $('timezone').value.trim();
  await send('PUT', api('/api/bot/channel'), { timezone },
    timezone ? `Time zone set to ${timezone}.` : 'Using the server\'s time zone.');
});

$('channel-add').addEventListener('click', async () => {
  await send('POST', api('/api/bot/channel'), {}, 'The bot was added to your channel.');
  refresh();
});

$('channel-remove').addEventListener('click', async () => {
  if (!confirm('Remove the bot from this channel?')) return;
  await send('DELETE', api('/api/bot/channel'), {}, 'The bot was removed from the channel.');
  refresh();
});

every(5000, refresh);
