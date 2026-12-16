// Runs in the browser on the dashboard: shows the bot's status and sends the
// buttons' actions to the API (src/api.js). Refreshes every 3 seconds.
// Everything is put on the page with textContent (not innerHTML), so names and chat
// messages stay plain text: nobody can put HTML on your dashboard through chat.

const $ = (id) => document.getElementById(id);

const STATUS_LABELS = {
  stopped: 'Stopped',
  idle: 'On, waiting for a channel',
  connecting: 'Connecting...',
  connected: 'Online',
  error: 'Error',
};

function listItems(list, items, emptyText) {
  list.replaceChildren(...items.map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
  if (items.length === 0) {
    const item = document.createElement('li');
    item.textContent = emptyText;
    list.append(item);
  }
}

function channelState(channel) {
  if (channel.joined) return 'reading chat';
  if (channel.error) return `problem: ${channel.error}`;
  return 'waiting for the bot to connect';
}

// The "KjeldBot in your channel" panel, for every logged-in user.
function renderUser(bot) {
  $('bot-account').textContent = bot.botAccount || 'not set up yet';
  $('bot-status').textContent = STATUS_LABELS[bot.status] || bot.status;
  for (const el of document.querySelectorAll('.bot-name')) el.textContent = bot.botAccount || 'botname';

  const mine = bot.myChannel;
  $('channel-off').hidden = Boolean(mine);
  $('channel-on').hidden = !mine;
  $('channel-add').disabled = !bot.botAccount;
  if (!mine) return;

  $('channel-state').textContent = channelState(mine);
  $('bot-say').querySelector('button').disabled = !mine.joined;
  listItems(
    $('bot-messages'),
    mine.messages.slice().reverse().map((m) => `[${new Date(m.time).toLocaleTimeString()}] ${m.user}: ${m.text}`),
    'No messages yet.',
  );
}

// The "Bot admin" panel, only on the page for admins.
function renderAdmin(bot) {
  if (!$('admin-panel') || !bot.isAdmin) return;
  const running = ['idle', 'connecting', 'connected'].includes(bot.status);
  $('admin-status').textContent = STATUS_LABELS[bot.status] || bot.status;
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

async function refresh() {
  const response = await fetch('/api/bot');
  if (!response.ok) return;
  const bot = await response.json();
  renderUser(bot);
  renderAdmin(bot);
}

// Sends a request to the API. Shows the error message if something goes wrong.
async function send(method, path, body = {}) {
  const response = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    alert(result.error || 'Something went wrong.');
  }
  await refresh();
  return response.ok;
}

$('channel-add').addEventListener('click', () => send('POST', '/api/bot/channel'));
$('channel-remove').addEventListener('click', () => {
  if (confirm('Remove the bot from your channel?')) send('DELETE', '/api/bot/channel');
});
$('bot-say').addEventListener('submit', async (event) => {
  event.preventDefault(); // Stay on the page instead of submitting the form normally.
  const input = event.target.elements.message;
  if (await send('POST', '/api/bot/say', { message: input.value })) input.value = '';
});
if ($('admin-panel')) {
  $('admin-start').addEventListener('click', () => send('POST', '/api/bot/start'));
  $('admin-stop').addEventListener('click', () => send('POST', '/api/bot/stop'));
}

refresh();
setInterval(refresh, 3000);
