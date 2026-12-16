// Shared by every page's script (loaded first). Puts text on the page with textContent
// (never innerHTML), so names and chat messages stay plain text: nobody can put HTML
// on your dashboard through chat.

const $ = (id) => document.getElementById(id);

const STATUS_LABELS = {
  stopped: 'Stopped',
  idle: 'On, waiting for a channel',
  connecting: 'Connecting...',
  connected: 'Online',
  error: 'Error',
};
const statusLabel = (status) => STATUS_LABELS[status] || status;

// What the bot is doing in one channel.
function channelState(channel) {
  if (channel.joined) return 'reading chat';
  if (channel.error) return `problem: ${channel.error}`;
  return 'waiting for the bot to connect';
}

// Fills a <ul> with one <li> per text, or one <li> with emptyText if there are none.
function listItems(list, texts, emptyText) {
  const items = (texts.length ? texts : [emptyText]).map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  });
  list.replaceChildren(...items);
}

// GET /api/bot: the bot's status as you may see it. null if it failed.
async function fetchBot() {
  const response = await fetch('/api/bot');
  return response.ok ? response.json() : null;
}

// Sends a request to the API. Shows the error message if something goes wrong.
// Returns true when it worked.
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
  return response.ok;
}

// Runs fn now and then every `ms` milliseconds.
function every(ms, fn) {
  fn();
  setInterval(fn, ms);
}
