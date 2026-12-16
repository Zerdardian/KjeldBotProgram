// Dashboard (/): adding and removing the bot in your own channel.

async function refresh() {
  const bot = await fetchBot();
  if (!bot) return;

  $('bot-account').textContent = bot.botAccount || 'not set up yet';
  $('bot-status').textContent = statusLabel(bot.status);
  for (const el of document.querySelectorAll('.bot-name')) el.textContent = bot.botAccount || 'botname';

  const mine = bot.myChannel;
  $('channel-off').hidden = Boolean(mine);
  $('channel-on').hidden = !mine;
  $('channel-add').disabled = !bot.botAccount;
  if (mine) $('channel-state').textContent = channelState(mine);
}

$('channel-add').addEventListener('click', async () => {
  await send('POST', '/api/bot/channel');
  refresh();
});

$('channel-remove').addEventListener('click', async () => {
  if (!confirm('Remove the bot from your channel?')) return;
  await send('DELETE', '/api/bot/channel');
  refresh();
});

every(5000, refresh);
