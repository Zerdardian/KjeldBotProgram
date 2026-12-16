// /admin: the bot account, starting/stopping the bot, and every channel it is in.

// One channel line: "Name (twitch.tv/name)" and its status label.
function channelLine(channel) {
  const fragment = document.createDocumentFragment();
  const name = document.createElement('strong');
  name.textContent = channel.displayName;
  const state = document.createElement('span');
  state.className = 'status';
  const { status, label } = channelState(channel);
  setStatus(state, status, label);
  fragment.append(name, ` (twitch.tv/${channel.login}) `, state);
  return fragment;
}

async function refresh() {
  const bot = await fetchBot();
  if (!bot || !bot.isAdmin) return;

  const running = ['idle', 'connecting', 'connected'].includes(bot.status);
  setStatus($('admin-status'), bot.status);
  $('admin-error').textContent = bot.lastError || '';
  $('admin-account').textContent = bot.botAccount || 'not connected';
  $('admin-connect').textContent = bot.botAccount ? 'Connect a different bot account' : 'Connect bot account';
  $('admin-disconnect').hidden = !bot.botAccount;
  $('admin-start').disabled = running || !bot.botAccount;
  $('admin-stop').disabled = !running;
  listItems($('admin-channels'), bot.channels.map(channelLine), 'The bot has not been added to any channel yet.');
}

$('admin-start').addEventListener('click', async () => {
  await send('POST', '/api/bot/start', {}, 'Bot started.');
  refresh();
});

$('admin-stop').addEventListener('click', async () => {
  if (!confirm('Stop the bot in every channel?')) return;
  await send('POST', '/api/bot/stop', {}, 'Bot stopped.');
  refresh();
});

every(3000, refresh);
