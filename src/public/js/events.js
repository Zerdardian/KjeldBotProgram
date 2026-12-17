// /<username>/events: what the bot says on follows, subs, gifted subs, raids and bits,
// and the "stream started" post on Discord.

const eventUrl = (type, rest = '') => api(`/api/events/${encodeURIComponent(type)}${rest}`);

// One field with a label: <div class="field"><label>...</label>{input}{hint}</div>.
function field(labelText, input, hintText) {
  const div = document.createElement('div');
  div.className = 'field';
  const label = document.createElement('label');
  label.textContent = labelText;
  label.htmlFor = input.id;
  div.append(label, input);
  if (hintText) {
    const hint = document.createElement('p');
    hint.className = 'muted';
    hint.textContent = hintText;
    div.append(hint);
  }
  return div;
}

function button(text, className, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  if (className) b.className = className;
  b.addEventListener('click', onClick);
  return b;
}

// One card per event type, with its own Save and Send test buttons.
function eventCard(event) {
  const form = document.createElement('form');
  form.className = 'card stack';
  form.id = `event-${event.type}`;

  const title = document.createElement('h2');
  title.textContent = event.label;

  const onLabel = document.createElement('label');
  onLabel.className = 'checkbox';
  const on = document.createElement('input');
  on.type = 'checkbox';
  on.name = 'enabled';
  on.checked = event.enabled;
  onLabel.append(on, event.type === 'online' ? ' On: post to Discord when the stream starts' : ' On: the bot says this in chat');

  const message = document.createElement('textarea');
  message.id = `event-${event.type}-message`;
  message.name = 'message';
  message.rows = 2;
  message.maxLength = event.type === 'online' ? 2000 : 500;
  message.required = true;
  message.value = event.message;
  const variables = event.variables.map((v) => `{${v}}`).join(' ');
  const parts = [title, onLabel, field(event.type === 'online' ? 'What to post' : 'What the bot says', message,
    `You can use: ${variables}`)];

  let minAmount = null;
  if (event.minLabel) {
    minAmount = document.createElement('input');
    minAmount.id = `event-${event.type}-min`;
    minAmount.type = 'number';
    minAmount.min = '0';
    minAmount.max = '1000000';
    minAmount.step = '1';
    minAmount.value = event.minAmount;
    parts.push(field(event.minLabel, minAmount, '0 = always.'));
  }

  let webhook = null;
  if (event.type === 'online') {
    webhook = document.createElement('input');
    webhook.id = 'event-online-webhook';
    webhook.type = 'url';
    webhook.autocomplete = 'off';
    webhook.placeholder = event.hasWebhook ? 'Saved (paste a new one to replace it)' : 'https://discord.com/api/webhooks/...';
    parts.push(field('Discord webhook address', webhook,
      'In Discord: Server Settings, Integrations, Webhooks, New Webhook, Copy Webhook URL. '
      + 'It is stored encrypted and never shown again. @everyone in the text pings everyone.'));
  }

  const actions = document.createElement('div');
  actions.className = 'actions';
  const save = document.createElement('button');
  save.type = 'submit';
  save.textContent = 'Save';
  actions.append(
    save,
    button('Send test', 'button--secondary', () => sendTest(event)),
    button('Default text', 'button--secondary button--small', () => { message.value = event.defaultMessage; }),
  );
  if (event.type === 'online' && event.hasWebhook) {
    actions.append(button('Remove webhook', 'button--danger button--small', async () => {
      if (!confirm('Remove the Discord webhook? Going live is then no longer posted.')) return;
      if (await send('PUT', eventUrl('online'), { enabled: false, discordWebhook: '' }, 'Webhook removed.')) loadEvents();
    }));
  }
  parts.push(actions);
  form.append(...parts);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { enabled: on.checked, message: message.value };
    if (minAmount) body.minAmount = Number(minAmount.value);
    if (webhook && webhook.value.trim()) body.discordWebhook = webhook.value.trim();
    if (await send('PUT', eventUrl(event.type), body, `${event.label}: saved.`)) loadEvents();
  });
  return form;
}

async function sendTest(event) {
  const response = await fetch(eventUrl(event.type, '/test'), { method: 'POST' });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) showNotice(result.error || 'Something went wrong.', 'error');
  else if (result.skipped) showNotice(result.skipped, 'error');
  else showNotice(result.posted ? 'Posted to Discord.' : 'Sent in chat.');
  loadEvents(false);
}

// "Raid by Kjeld (42 viewers)": one line about a recent event.
function describe(event, labels) {
  const extra = {
    sub: event.tier,
    resub: event.months && `${event.months} months, ${event.tier}`,
    giftsub: event.recipient && `to ${event.recipient}`,
    communitygift: event.count && `${event.count} subs`,
    raid: event.viewers !== undefined && `${event.viewers} viewers`,
    cheer: event.bits && `${event.bits} bits`,
  }[event.type];
  const time = new Date(event.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${time} · ${labels[event.type] || event.type}: ${event.user}${extra ? ` (${extra})` : ''}${event.test ? ' [test]' : ''}`;
}

// rebuild: false only refreshes the recent events, so typing is not lost.
async function loadEvents(rebuild = true) {
  const response = await fetch(api('/api/events'));
  if (!response.ok) return;
  const { events, recent } = await response.json();
  if (rebuild) $('event-list').replaceChildren(...events.map(eventCard));
  const labels = Object.fromEntries(events.map((e) => [e.type, e.label]));
  listItems($('event-recent'), recent.map((e) => describe(e, labels)), 'Nothing yet.');
}

async function loadBot() {
  const bot = await fetchBot();
  const mine = bot?.myChannel;
  $('event-warning').textContent = mine?.eventWarning || '';
  $('event-warning').hidden = !mine?.eventWarning;
  const state = !mine ? 'The bot is not in this channel yet: chat messages only work once it is.'
    : !mine.joined ? 'The bot is not reading this chat right now: events come in once it is.' : '';
  $('event-bot-state').textContent = state;
  $('event-bot-state').hidden = !state;
}

loadEvents();
every(15000, () => { loadEvents(false); loadBot(); });
