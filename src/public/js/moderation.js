// Two pages:
// - /<username>/moderation: every filter at a glance (on or off, its main settings, a
//   link to its page), and what the bot did lately.
// - /<username>/moderation/<filter>: one filter's settings (element #filter-page,
//   data-type says which), and what that filter did lately. The Links filter also has
//   its blocked sites there.

const GROUP_LABELS = { vip: 'VIPs', subscriber: 'Subscribers', regular: 'Regulars' };
const FILTER_PAGE = $('filter-page'); // null on the overview.
const PAGE_TYPE = FILTER_PAGE ? FILTER_PAGE.dataset.type : null;
const filterHref = (type) => `/${encodeURIComponent(CHANNEL)}/moderation/${encodeURIComponent(type)}`;

function el(tag, { text, className, ...attributes } = {}) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

// A labelled field: { label, input, hint }.
function field(label, input, hint) {
  const wrap = el('div', { className: 'field' });
  wrap.append(el('label', { text: label, for: input.id }), input);
  if (hint) wrap.append(el('p', { className: 'muted', text: hint }));
  return wrap;
}

function numberInput(id, value, min, max) {
  const input = el('input', { id, type: 'number', min: String(min), max: String(max), step: '1' });
  input.value = value;
  return input;
}

function listInput(id, values, placeholder) {
  const input = el('textarea', { id, rows: '4', placeholder });
  input.value = values.join('\n');
  return input;
}

const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function formatSeconds(seconds) {
  if (seconds % 86400 === 0) return plural(seconds / 86400, 'day', 'days');
  if (seconds % 3600 === 0) return plural(seconds / 3600, 'hour', 'hours');
  if (seconds % 60 === 0) return plural(seconds / 60, 'minute', 'minutes');
  return plural(seconds, 'second', 'seconds');
}

// ---------- Overview ----------

// The main settings of a filter in a few words, for its card on the overview.
function summary(filter) {
  const main = {
    links: () => `${plural(filter.allowedDomains.length, 'allowed site', 'allowed sites')}, `
      + `${plural(filter.blockedDomains.length, 'blocked site', 'blocked sites')}`,
    caps: () => `From ${filter.percent}% capitals, in messages of ${filter.minLength}+ letters`,
    words: () => plural(filter.words.length, 'banned word', 'banned words'),
    emotes: () => `More than ${plural(filter.max, 'emote', 'emotes')}`,
  }[filter.type];
  const punish = filter.timeout > 0 ? `then a ${formatSeconds(filter.timeout)} timeout` : 'never a timeout';
  return [main ? main() : '', `Warning first, ${punish}`];
}

function overviewCard(filter) {
  const card = el('article', { className: 'card filter-card' });
  const title = el('h3', { className: 'filter-card__title' });
  title.append(el('a', { href: filterHref(filter.type), text: filter.label }));
  const state = el('span', { className: 'status', text: filter.enabled ? 'On' : 'Off' });
  state.dataset.status = filter.enabled ? 'joined' : 'waiting';
  title.append(' ', state);

  const details = el('ul', { className: 'filter-card__details muted' });
  for (const line of summary(filter)) if (line) details.append(el('li', { text: line }));
  if (filter.type === 'links' && filter.blockedDomains.length && !filter.enabled) {
    details.append(el('li', { text: 'Blocked sites are caught even while this filter is off' }));
  }

  const open = el('a', { className: 'button button--secondary button--small', href: filterHref(filter.type), text: 'Settings' });
  card.append(title, el('p', { text: filter.does }), details, open);
  return card;
}

// ---------- One filter's page ----------

// The filter's own settings: [fields to show, function that reads them back].
function ownSettings(filter) {
  const id = (name) => `filter-${filter.type}-${name}`;
  if (filter.type === 'links') {
    const domains = listInput(id('domains'), filter.allowedDomains, 'clips.twitch.tv');
    return [[field('Allowed sites (one per line)', domains, 'Also their subdomains: youtube.com allows www.youtube.com.')],
      () => ({ allowedDomains: lines(domains.value) })];
  }
  if (filter.type === 'caps') {
    const minLength = numberInput(id('min'), filter.minLength, 1, 500);
    const percent = numberInput(id('percent'), filter.percent, 1, 100);
    return [[field('Only messages with at least ... letters', minLength, 'So "OK" or "GG" are fine.'),
      field('Caught from ... % capitals', percent)],
    () => ({ minLength: Number(minLength.value), percent: Number(percent.value) })];
  }
  if (filter.type === 'words') {
    const words = listInput(id('words'), filter.words, 'one word or phrase per line');
    return [[field('Banned words (one per line)', words, 'Whole words: "cat" does not catch "category".')],
      () => ({ words: lines(words.value) })];
  }
  const max = numberInput(id('max'), filter.max, 1, 500);
  return [[field('Caught above ... emotes', max)], () => ({ max: Number(max.value) })];
}

function filterForm(filter, exemptGroups) {
  const form = el('form', { className: 'card stack' });
  const id = (name) => `filter-${filter.type}-${name}`;

  const enabled = el('input', { type: 'checkbox', id: id('enabled') });
  enabled.checked = filter.enabled;
  const onLabel = el('label', { className: 'checkbox' });
  onLabel.append(enabled, ' On');

  const [ownFields, readOwn] = ownSettings(filter);

  const message = el('input', { id: id('message'), maxlength: '300', required: '' });
  message.value = filter.message;
  const timeout = numberInput(id('timeout'), filter.timeout, 0, 1209600);

  const exempt = el('fieldset', { className: 'fieldset' });
  exempt.append(el('legend', { text: 'Skip these' }));
  const choices = el('div', { className: 'choices' });
  const boxes = exemptGroups.map((group) => {
    const box = el('input', { type: 'checkbox', value: group });
    box.checked = filter.exempt.includes(group);
    const label = el('label', { className: 'checkbox' });
    label.append(box, ` ${GROUP_LABELS[group] || group}`);
    choices.append(label);
    return box;
  });
  exempt.append(choices, el('p', { className: 'muted', text: 'You and your moderators are always skipped.' }));

  const actions = el('div', { className: 'actions' });
  actions.append(el('button', { text: 'Save', type: 'submit' }));

  form.append(
    el('h2', { text: 'Filter' }),
    onLabel,
    ...ownFields,
    field('What the bot says', message, '{user} is the chatter.'),
    field('Timeout in seconds, the second time within 10 minutes', timeout, '0 = only delete the message, never a timeout. 600 = 10 minutes.'),
    exempt,
    actions,
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = {
      enabled: enabled.checked,
      message: message.value,
      timeout: Number(timeout.value),
      exempt: boxes.filter((box) => box.checked).map((box) => box.value),
      ...readOwn(),
    };
    if (await send('PUT', api(`/api/moderation/${filter.type}`), body, `${filter.label} filter saved${body.enabled ? '' : ' (off)'}.`)) {
      refreshStatus();
    }
  });
  return form;
}

// Links only: sites that are always caught, with a timeout or ban right away.
function blockedSitesForm(filter) {
  const form = el('form', { className: 'card stack', id: 'blocked-sites' });
  const domains = listInput('blocked-domains', filter.blockedDomains, 'scam-site.example');

  const choice = el('fieldset', { className: 'fieldset' });
  choice.append(el('legend', { text: 'What the bot does' }));
  const options = { delete: 'Only delete the message', timeout: 'Delete and a timeout', ban: 'Delete and ban (permanent)' };
  const radios = Object.entries(options).map(([value, text]) => {
    const radio = el('input', { type: 'radio', name: 'blockedAction', value });
    radio.checked = filter.blockedAction === value;
    const label = el('label', { className: 'checkbox' });
    label.append(radio, ` ${text}`);
    choice.append(label);
    return radio;
  });
  const seconds = numberInput('blocked-timeout', filter.blockedTimeout, 1, 1209600);
  const secondsField = field('Timeout in seconds', seconds, '600 = 10 minutes, 86400 = a day.');
  const showSeconds = () => { secondsField.hidden = !radios.find((r) => r.value === 'timeout').checked; };
  radios.forEach((radio) => radio.addEventListener('change', showSeconds));
  showSeconds();

  const message = el('input', { id: 'blocked-message', maxlength: '300' });
  message.value = filter.blockedMessage;

  const actions = el('div', { className: 'actions' });
  actions.append(el('button', { text: 'Save blocked sites', type: 'submit' }));

  form.append(
    el('h2', { text: 'Blocked sites' }),
    el('p', { text: 'Very bad links, like scams or shock sites. These are caught for everyone except you and your '
      + 'moderators: also for VIPs, subscribers, regulars and with !permit, and also while the filter above is off. '
      + 'There is no warning first: the bot acts right away.' }),
    field('Blocked sites (one per line)', domains, 'Also their subdomains. A site here is blocked even if it is also on the allowed list.'),
    choice,
    secondsField,
    field('What the bot says', message, '{user} is the chatter. Leave empty to say nothing.'),
    actions,
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = {
      blockedDomains: lines(domains.value),
      blockedAction: radios.find((r) => r.checked)?.value || 'timeout',
      blockedTimeout: Number(seconds.value),
      blockedMessage: message.value,
    };
    if (body.blockedAction === 'ban' && filter.blockedAction !== 'ban'
      && !confirm('Ban everyone who posts a blocked site? A ban lasts until you or a moderator unbans them.')) return;
    if (await send('PUT', api('/api/moderation/links'), body, 'Blocked sites saved.')) {
      filter.blockedAction = body.blockedAction;
      refreshStatus();
    }
  });
  return form;
}

// ---------- Both pages ----------

function showStatus(result) {
  $('moderation-problem').textContent = result.problem || '';
  $('moderation-problem').hidden = !result.problem;
  if ($('moderation-allowed')) {
    const { deleteMessages, timeouts } = result.streamerAllowed;
    $('moderation-allowed').textContent = deleteMessages && timeouts
      ? 'The streamer allowed both.'
      : `Allowed with the streamer's login: delete messages ${deleteMessages ? 'yes' : 'no'}, timeouts ${timeouts ? 'yes' : 'no'}.`;
  }
  const recent = PAGE_TYPE ? result.recent.filter((entry) => entry.type === PAGE_TYPE) : result.recent;
  const items = recent.map((entry) => {
    const time = new Date(entry.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const fragment = document.createDocumentFragment();
    fragment.append(el('span', { className: 'muted', text: `${time} ` }), el('strong', { text: entry.user }),
      ` ${entry.filter}: ${entry.action} `, el('span', { className: 'muted', text: `"${entry.text}"` }));
    return fragment;
  });
  listItems($('moderation-recent'), items, 'Nothing yet.');
}

async function fetchModeration() {
  const response = await fetch(api('/api/moderation'));
  return response.ok ? response.json() : null;
}

async function refreshStatus() {
  const fresh = await fetchModeration();
  if (!fresh) return;
  showStatus(fresh);
}

// The forms are built once (so refreshing never overwrites what you are typing); the
// status and recent actions often.
(async () => {
  const result = await fetchModeration();
  if (!result) return showNotice('Could not load the filters.', 'error');
  if (FILTER_PAGE) {
    const filter = result.filters.find((f) => f.type === PAGE_TYPE);
    const forms = [filterForm(filter, result.exemptGroups)];
    if (filter.type === 'links') forms.push(blockedSitesForm(filter));
    FILTER_PAGE.replaceChildren(...forms);
  } else {
    $('filters').replaceChildren(...result.filters.map(overviewCard));
  }
  showStatus(result);
  setInterval(refreshStatus, 5000);
})();
