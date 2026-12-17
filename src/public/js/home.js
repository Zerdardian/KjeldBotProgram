// Dashboard (/<username>/): the stream, the bot, totals, counters with -1 / +1, recent
// events, moderation and chat. Everything comes from /api/dashboard, which only sends
// the parts this user may see; a card without data stays hidden.

const LOGIN = window.location.pathname.split('/')[1];
const page = (sub) => `/${LOGIN}/${sub}`;

function el(tag, { text, className, ...attributes } = {}) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

// "2 h 15 min" since an ISO time.
function since(iso) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// Hides what this user may not use (elements with data-needs="settings", ...).
function applyAccess(access) {
  for (const item of document.querySelectorAll('[data-needs]')) {
    const need = item.dataset.needs;
    item.hidden = !(need === 'owner' ? access.isOwner : access.isOwner || access.permissions.includes(need));
  }
}

function showStream(stream) {
  if (!stream) {
    setStatus($('stream-state'), 'stopped', 'unknown (bot not set up)');
    return;
  }
  setStatus($('stream-state'), stream.live ? 'connected' : 'stopped', stream.live ? 'Live' : 'Offline');
  $('stream-uptime').textContent = stream.live ? `for ${since(stream.startedAt)}` : '';
  $('stream-viewers').textContent = stream.live ? String(stream.viewers) : '-';
  $('stream-game').textContent = stream.game || '-';
  $('stream-title').textContent = stream.title || '-';
}

function showBot(bot, moderation) {
  $('bot-account').textContent = bot.botAccount || 'not set up yet';
  setStatus($('bot-status'), bot.status);
  const mine = bot.myChannel;
  if (mine) {
    const { status, label } = channelState(mine);
    setStatus($('channel-state'), status, label);
  } else {
    setStatus($('channel-state'), 'stopped', 'not added');
  }
  // First time: send the streamer to Settings to add the bot.
  $('setup').hidden = Boolean(mine) || !bot.access.isOwner;

  const warnings = [mine?.eventWarning, mine?.sharedChatWarning, moderation?.problem].filter(Boolean);
  $('warnings').replaceChildren(...warnings.map((text) => el('li', { className: 'notice notice--error notice--inline', text })));
}

const TOTALS = [
  ['commands', 'commands', 'Commands'],
  ['timers', 'commands', 'Timers on'],
  ['counters', 'counters', 'Counters'],
  ['quotes', 'quotes', 'Quotes'],
  ['regulars', 'commands', 'Regulars'],
  ['filters', 'moderation', 'Filters on'],
];

function showTotals(totals) {
  const items = TOTALS.filter(([key]) => key in totals).map(([key, sub, label]) => {
    const li = el('li', { className: 'stat' });
    const link = el('a', { href: page(sub) });
    link.append(el('span', { className: 'stat__value', text: String(totals[key]) }), el('span', { className: 'stat__label', text: label }));
    li.append(link);
    return li;
  });
  $('totals-card').hidden = items.length === 0;
  $('totals').replaceChildren(...items);
}

function showCounters(counters) {
  $('counters-card').hidden = !counters;
  if (!counters) return;
  const items = counters.map((counter) => {
    const fragment = document.createDocumentFragment();
    const change = (amount, label, className) => {
      const b = el('button', { type: 'button', className, text: label });
      b.addEventListener('click', async () => {
        await send('POST', api(`/api/counters/${encodeURIComponent(counter.name)}/add`), { amount });
        refresh();
      });
      return b;
    };
    fragment.append(
      el('strong', { text: `!${counter.name} ` }),
      el('span', { className: 'counter-value', text: String(counter.value) }),
      ' ',
      change(-1, '-1', 'button--secondary button--small'),
      ' ',
      change(1, '+1', 'button--small'),
    );
    return fragment;
  });
  listItems($('dashboard-counters'), items, 'No counters yet.');
}

// One event as text: "Raider raided with 12 viewers".
function eventText(event) {
  switch (event.type) {
    case 'follow': return `${event.user} followed`;
    case 'sub': return `${event.user} subscribed (${event.tier || 'Tier 1'})`;
    case 'resub': return `${event.user} resubscribed for ${event.months} months`;
    case 'giftsub': return `${event.user} gifted a sub to ${event.recipient}`;
    case 'communitygift': return `${event.user} gifted ${event.count} subs`;
    case 'raid': return `${event.user} raided with ${event.viewers} viewers`;
    case 'cheer': return `${event.user} cheered ${event.bits} bits`;
    case 'online': return 'The stream started';
    default: return `${event.user}: ${event.type}`;
  }
}

function showList(cardId, listId, entries, toItem, emptyText) {
  $(cardId).hidden = !entries;
  if (entries) listItems($(listId), entries.map(toItem), emptyText);
}

function timed(iso, ...parts) {
  const fragment = document.createDocumentFragment();
  fragment.append(el('span', { className: 'muted', text: `${clock(iso)} ` }), ...parts);
  return fragment;
}

async function refresh() {
  const response = await fetch(api('/api/dashboard'));
  if (!response.ok) return;
  const data = await response.json();
  applyAccess(data.bot.access);
  showStream(data.stream);
  showBot(data.bot, data.moderation);
  showTotals(data.totals);
  showCounters(data.counters);
  showList('events-card', 'dashboard-events', data.events, (e) => timed(e.time, eventText(e)), 'Nothing yet.');
  showList('moderation-card', 'dashboard-moderation', data.moderation?.recent,
    (m) => timed(m.time, el('strong', { text: m.user }), ` ${m.filter}: ${m.action}`), 'Nothing yet.');
  showList('chat-card', 'dashboard-chat', data.chat,
    (m) => timed(m.time, el('strong', { text: `${m.user}: ` }), m.text), 'No messages yet.');
}

every(10000, refresh);
