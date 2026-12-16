// /admin: the bot account, starting/stopping the bot, and every channel it is in.

async function refresh() {
  const bot = await fetchBot();
  if (!bot || !bot.isAdmin) return;

  const running = ['idle', 'connecting', 'connected'].includes(bot.status);
  $('admin-status').textContent = statusLabel(bot.status);
  $('admin-error').textContent = bot.lastError ? `(${bot.lastError})` : '';
  $('admin-account').textContent = bot.botAccount || 'not connected';
  $('admin-connect').textContent = bot.botAccount ? 'Connect a different bot account' : 'Connect bot account';
  $('admin-disconnect').hidden = !bot.botAccount;
  $('admin-start').disabled = running || !bot.botAccount;
  $('admin-stop').disabled = !running;
  listItems(
    $('admin-channels'),
    bot.channels.map((c) => `${c.displayName} (twitch.tv/${c.login}): ${channelState(c)}`),
    'The bot has not been added to any channel yet.',
  );
}

$('admin-start').addEventListener('click', async () => {
  await send('POST', '/api/bot/start');
  refresh();
});

$('admin-stop').addEventListener('click', async () => {
  await send('POST', '/api/bot/stop');
  refresh();
});

every(3000, refresh);
