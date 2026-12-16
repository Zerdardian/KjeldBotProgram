// Dashboard (/<username>/): adding and removing the bot in your own channel, and its
// Shared Chat setting.

async function refresh() {
  const bot = await fetchBot();
  if (!bot) return;

  $('bot-account').textContent = bot.botAccount || 'not set up yet';
  setStatus($('bot-status'), bot.status);
  for (const el of document.querySelectorAll('.bot-name')) el.textContent = bot.botAccount || 'botname';

  const mine = bot.myChannel;
  $('channel-off').hidden = Boolean(mine);
  $('channel-on').hidden = !mine;
  $('channel-add').disabled = !bot.botAccount;
  $('shared-chat').hidden = !mine;
  if (mine) {
    const { status, label } = channelState(mine);
    setStatus($('channel-state'), status, label);
    $('shared-chat-own-only').checked = mine.sharedChatOwnOnly;
    $('shared-chat-warning').textContent = mine.sharedChatWarning || '';
    $('shared-chat-warning').hidden = !mine.sharedChatWarning;
  }
}

$('shared-chat-own-only').addEventListener('change', async (event) => {
  const ownOnly = event.target.checked;
  await send('PUT', '/api/bot/channel', { sharedChatOwnOnly: ownOnly },
    ownOnly ? 'The bot now only replies in your own chat.' : 'The bot now replies in every shared chat.');
  refresh();
});

$('channel-add').addEventListener('click', async () => {
  await send('POST', '/api/bot/channel', {}, 'The bot was added to your channel.');
  refresh();
});

$('channel-remove').addEventListener('click', async () => {
  if (!confirm('Remove the bot from your channel?')) return;
  await send('DELETE', '/api/bot/channel', {}, 'The bot was removed from your channel.');
  refresh();
});

every(5000, refresh);
