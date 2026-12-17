// /<username>/moderation: one card per filter (on/off, its own settings, the message,
// the timeout and who it skips), and what the bot did lately.

const GROUP_LABELS = { vip: 'VIPs', subscriber: 'Subscribers', regular: 'Regulars' };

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

function filterCard(filter, exemptGroups) {
  const form = el('form', { className: 'card stack' });
  const id = (name) => `filter-${filter.type}-${name}`;

  const enabled = el('input', { type: 'checkbox' });
  enabled.checked = filter.enabled;
  const onLabel = el('label', { className: 'checkbox' });
  onLabel.append(enabled, ' On');

  const [ownFields, readOwn] = ownSettings(filter);

  const message = el('input', { id: id('message'), maxlength: '300', required: '' });
  message.value = filter.message;
  const timeout = numberInput(id('timeout'), filter.timeout, 0, 1209600);

  const exempt = el('fieldset', { className: 'fieldset' });
  exempt.append(el('legend', { text: 'Skip these (you and your moderators are always skipped)' }));
  const choices = el('div', { className: 'choices' });
  const boxes = exemptGroups.map((group) => {
    const box = el('input', { type: 'checkbox', value: group });
    box.checked = filter.exempt.includes(group);
    const label = el('label', { className: 'checkbox' });
    label.append(box, ` ${GROUP_LABELS[group] || group}`);
    choices.append(label);
    return box;
  });
  exempt.append(choices);

  const actions = el('div', { className: 'actions' });
  actions.append(el('button', { text: 'Save', type: 'submit' }));

  form.append(
    el('h2', { text: filter.label }),
    el('p', { className: 'muted', text: filter.does }),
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
    await send('PUT', api(`/api/moderation/${filter.type}`), body, `${filter.label} filter saved${body.enabled ? '' : ' (off)'}.`);
  });
  return form;
}

function showStatus(result) {
  $('moderation-problem').textContent = result.problem || '';
  $('moderation-problem').hidden = !result.problem;
  const { deleteMessages, timeouts } = result.streamerAllowed;
  $('moderation-allowed').textContent = deleteMessages && timeouts
    ? 'The streamer allowed both.'
    : `Allowed with the streamer's login: delete messages ${deleteMessages ? 'yes' : 'no'}, timeouts ${timeouts ? 'yes' : 'no'}.`;
  const items = result.recent.map((entry) => {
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

// The cards once (so refreshing never overwrites what you are typing), the status often.
(async () => {
  const result = await fetchModeration();
  if (!result) return showNotice('Could not load the filters.', 'error');
  $('filters').replaceChildren(...result.filters.map((filter) => filterCard(filter, result.exemptGroups)));
  showStatus(result);
  every(5000, async () => {
    const fresh = await fetchModeration();
    if (fresh) showStatus(fresh);
  });
})();
