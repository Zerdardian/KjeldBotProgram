// Shared by every page's script (loaded first). Puts text on the page with textContent
// (never innerHTML), so names and chat messages stay plain text: nobody can put HTML
// on your dashboard through chat.

const $ = (id) => document.getElementById(id);

// The channel this page is about (set by the server on channel pages, '' elsewhere).
// A moderator can open someone else's channel pages: API requests then name that channel.
const CHANNEL = document.body.dataset.channel || '';

// An API address for this page's channel: api('/api/commands') -> '/api/commands?channel=name'.
function api(path) {
  if (!CHANNEL) return path;
  return `${path}${path.includes('?') ? '&' : '?'}channel=${encodeURIComponent(CHANNEL)}`;
}

const STATUS_LABELS = {
  stopped: 'Stopped',
  idle: 'On, waiting for a channel',
  connecting: 'Connecting...',
  connected: 'Online',
  error: 'Error',
};

// Shows a status in an element with class="status". data-status picks the color
// in components.css (green for connected, red for error, ...).
function setStatus(element, status, label = STATUS_LABELS[status] || status) {
  element.textContent = label;
  element.dataset.status = status;
}

// What the bot is doing in one channel: { status, label } for setStatus().
function channelState(channel) {
  if (channel.joined) return { status: 'joined', label: 'reading chat' };
  if (channel.error) return { status: 'problem', label: `problem: ${channel.error}` };
  return { status: 'waiting', label: 'waiting for the bot to connect' };
}

// Fills a <ul> with one <li> per item, or one <li> with emptyText if there are none.
// An item is a text, or an element that is put in the <li> as it is.
function listItems(list, items, emptyText) {
  const lis = (items.length ? items : [emptyText]).map((item) => {
    const li = document.createElement('li');
    if (typeof item === 'string') li.textContent = item;
    else li.append(item);
    return li;
  });
  list.replaceChildren(...lis);
}

// Shows a short message at the bottom of the page, e.g. "Command added".
// type: 'success' or 'error'. It disappears by itself after a few seconds.
let noticeTimer;
function showNotice(message, type = 'success') {
  const notice = $('notice');
  notice.textContent = message;
  notice.classList.toggle('notice--error', type === 'error');
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, type === 'error' ? 8000 : 4000);
}

// GET /api/bot: the bot's status as you may see it. null if it failed.
async function fetchBot() {
  const response = await fetch(api('/api/bot'));
  return response.ok ? response.json() : null;
}

// Sends a request to the API. Shows the error as a notice if something goes wrong,
// or successMessage (if given) when it worked. Returns true when it worked.
async function send(method, path, body = {}, successMessage) {
  const response = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    showNotice(result.error || 'Something went wrong.', 'error');
  } else if (successMessage) {
    showNotice(successMessage);
  }
  return response.ok;
}

// Runs fn now and then every `ms` milliseconds.
function every(ms, fn) {
  fn();
  setInterval(fn, ms);
}
