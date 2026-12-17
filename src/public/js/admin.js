// /admin: the bot account, starting/stopping the bot, every channel it is in, and
// which accounts may log in.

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

// ---------- Allowed accounts ----------

const SOURCE_LABELS = { admin: 'bot admin, .env', env: '.env' };

async function loadAllowed() {
  const response = await fetch('/api/admin/allowed');
  if (!response.ok) return;
  const { allowed } = await response.json();
  const items = allowed.map((entry) => {
    const fragment = document.createDocumentFragment();
    const login = document.createElement('strong');
    login.textContent = entry.login;
    fragment.append(login, ' ');
    if (entry.source === 'site') {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button--danger button--small';
      remove.textContent = 'Remove';
      remove.addEventListener('click', async () => {
        if (!confirm(`Take ${entry.login} off the allowed list? They are logged out on their next visit.`)) return;
        await send('DELETE', `/api/admin/allowed/${encodeURIComponent(entry.login)}`, {}, `${entry.login} can no longer log in.`);
        loadAllowed();
      });
      const by = document.createElement('span');
      by.className = 'muted';
      by.textContent = `added by ${entry.addedBy} `;
      fragment.append(by, remove);
    } else {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = SOURCE_LABELS[entry.source];
      fragment.append(badge);
    }
    return fragment;
  });
  listItems($('allowed-list'), items, 'Nobody is allowed yet.');
}

$('allowed-add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const login = form.elements.login.value.trim().replace(/^@/, '').toLowerCase();
  if (await send('POST', '/api/admin/allowed', { login }, `${login} can now log in and add the bot.`)) form.reset();
  loadAllowed();
});

every(3000, refresh);
loadAllowed();
