// Dashboard (/<username>/): adding and removing the bot in a channel, and its Shared
// Chat setting. Moderators only see the buttons they may use: elements with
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

async function refresh() {
  const bot = await fetchBot();
  if (!bot) return;

  $('bot-account').textContent = bot.botAccount || 'not set up yet';
  setStatus($('bot-status'), bot.status);
  for (const el of document.querySelectorAll('.bot-name')) el.textContent = bot.botAccount || 'botname';

  applyAccess(bot.access);
  const mine = bot.myChannel;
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
