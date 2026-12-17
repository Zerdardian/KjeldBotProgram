// Two pages:
// - /<username>/moderation: every filter at a glance (on or off, its main settings and
//   punishments, a link to its page), and what the bot did lately.
// - /<username>/moderation/<filter>: one filter's settings (element #filter-page,
//   data-type says which), with its punishment ladders and lists, and what it did lately.
//
// A punishment ladder: what someone gets the 1st time, the 2nd time, ...; after the last
// step the last one repeats. A step is a warning, a timeout (seconds) or a ban.

const GROUP_LABELS = { vip: 'VIPs', subscriber: 'Subscribers', regular: 'Regulars' };
const ACTION_LABELS = { warn: 'Warning', timeout: 'Timeout', ban: 'Ban' };
const MAX_STEPS = 10;
const MAX_LISTS = 20;
const FILTER_PAGE = $('filter-page'); // null on the overview.
const PAGE_TYPE = FILTER_PAGE ? FILTER_PAGE.dataset.type : null;
const filterHref = (type) => `/${encodeURIComponent(CHANNEL)}/moderation/${encodeURIComponent(type)}`;

let uid = 0; // For unique element ids.
const nextId = (name) => `${name}-${++uid}`;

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

function checkbox(text, checked) {
  const box = el('input', { type: 'checkbox' });
  box.checked = checked;
  const label = el('label', { className: 'checkbox' });
  label.append(box, ` ${text}`);
  return [label, box];
}

const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${(!teen && { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10]) || 'th'}`;
}

function formatSeconds(seconds) {
  for (const [size, name] of [[86400, 'day'], [3600, 'hour'], [60, 'minute']]) {
    if (seconds % size === 0) return plural(seconds / size, name, `${name}s`);
  }
  return plural(seconds, 'second', 'seconds');
}

// "Warning → 10 minutes timeout → Ban".
function ladderText(punishments) {
  // "10 minute timeout", not "10 minutes timeout".
  const unit = (seconds) => formatSeconds(seconds).replace(/s$/, '');
  return punishments.map((step) => (step.action === 'timeout' ? `${unit(step.seconds)} timeout` : ACTION_LABELS[step.action]))
    .join(' → ');
}

// ---------- Overview ----------

// The main settings of a filter in a few lines, for its card on the overview.
function summary(filter) {
  const listLines = (filter.lists || []).map((list) => {
    const items = filter.type === 'links' ? plural(list.domains.length, 'site', 'sites') : plural(list.words.length, 'word', 'words');
    return `${list.name} (${items}${list.strict ? ', strict' : ''}): ${ladderText(list.punishments)}`;
  });
  switch (filter.type) {
    case 'links':
      return [`Other links: ${ladderText(filter.other.punishments)}`, ...listLines,
        plural(filter.allowedDomains.length, 'allowed site', 'allowed sites')];
    case 'words':
      return listLines.length ? listLines : ['No lists yet'];
    case 'caps':
      return [`From ${filter.percent}% capitals, in messages of ${filter.minLength}+ letters`, ladderText(filter.punishments)];
    default:
      return [`More than ${plural(filter.max, 'emote', 'emotes')}`, ladderText(filter.punishments)];
  }
}

function overviewCard(filter) {
  const card = el('article', { className: 'card filter-card' });
  const title = el('h3', { className: 'filter-card__title' });
  title.append(el('a', { href: filterHref(filter.type), text: filter.label }));
  const state = el('span', { className: 'status', text: filter.enabled ? 'On' : 'Off' });
  state.dataset.status = filter.enabled ? 'joined' : 'waiting';
  title.append(' ', state);

  const details = el('ul', { className: 'filter-card__details muted' });
  for (const line of summary(filter)) details.append(el('li', { text: line }));
  if (!filter.enabled && (filter.lists || []).some((list) => list.strict)) {
    details.append(el('li', { text: 'Strict lists are checked even while this filter is off' }));
  }

  const open = el('a', { className: 'button button--secondary button--small', href: filterHref(filter.type), text: 'Settings' });
  card.append(title, el('p', { text: filter.does }), details, open);
  return card;
}

// ---------- Editing a punishment ladder ----------

// Returns { element, read() }: read() gives [{ action, seconds? }, ...].
function ladderEditor(punishments) {
  const wrap = el('fieldset', { className: 'fieldset ladder' });
  wrap.append(el('legend', { text: 'Punishments' }));
  const list = el('ol', { className: 'ladder__steps' });
  const add = el('button', { type: 'button', className: 'button--secondary button--small', text: 'Add punishment' });
  const steps = [];

  function renumber() {
    steps.forEach((step, i) => {
      const last = i === steps.length - 1 && steps.length > 1;
      step.label.textContent = last ? `${ordinal(i + 1)} time and after` : `${ordinal(i + 1)} time`;
      if (steps.length === 1) step.label.textContent = 'Every time';
      step.remove.hidden = steps.length === 1;
    });
    add.hidden = steps.length >= MAX_STEPS;
  }

  function addStep(step) {
    const row = el('li', { className: 'ladder__step' });
    const labelId = nextId('step');
    const label = el('span', { className: 'ladder__label', id: labelId });
    const action = el('select', { 'aria-labelledby': labelId });
    for (const [value, text] of Object.entries(ACTION_LABELS)) {
      const option = el('option', { value, text });
      option.selected = step.action === value;
      action.append(option);
    }
    const seconds = numberInput(nextId('seconds'), step.seconds || 600, 1, 1209600);
    seconds.setAttribute('aria-label', 'Timeout in seconds');
    const unit = el('span', { className: 'muted', text: 'seconds' });
    const showSeconds = () => { seconds.hidden = action.value !== 'timeout'; unit.hidden = seconds.hidden; };
    action.addEventListener('change', showSeconds);
    showSeconds();
    const remove = el('button', { type: 'button', className: 'button--secondary button--small', text: 'Remove', 'aria-label': 'Remove this punishment' });
    const entry = { row, label, action, seconds, remove };
    remove.addEventListener('click', () => {
      steps.splice(steps.indexOf(entry), 1);
      row.remove();
      renumber();
    });
    row.append(label, action, seconds, unit, remove);
    list.append(row);
    steps.push(entry);
    renumber();
  }

  punishments.forEach(addStep);
  add.addEventListener('click', () => {
    const last = steps.at(-1);
    addStep({ action: last && last.action.value === 'warn' ? 'timeout' : 'ban', seconds: 600 });
  });
  wrap.append(list, add, el('p', { className: 'muted', text: 'After the last punishment, it repeats. 600 seconds = 10 minutes, 86400 = a day.' }));
  return {
    element: wrap,
    read: () => steps.map((step) => (step.action.value === 'timeout'
      ? { action: 'timeout', seconds: Number(step.seconds.value) }
      : { action: step.action.value })),
  };
}

// A rule: what the bot says, and the punishment ladder. Returns { elements, read() }.
function ruleEditor(rule) {
  const message = el('input', { id: nextId('message'), maxlength: '300' });
  message.value = rule.message;
  const ladder = ladderEditor(rule.punishments);
  return {
    elements: [ladder.element, field('What the bot says', message,
      '{user} is the chatter, {punishment} what they get ("a warning", "a 10 minute timeout", "a ban"). Empty: say nothing.')],
    read: () => ({ punishments: ladder.read(), message: message.value }),
  };
}

// ---------- One filter's page ----------

// One list of sites or words, with its own punishments. Returns { element, read() }.
function listEditor(list, kind, onRemove) {
  const card = el('section', { className: 'card stack list-card' });
  const name = el('input', { id: nextId('list-name'), maxlength: '40', required: '' });
  name.value = list.name;
  const items = listInput(nextId('list-items'), kind === 'links' ? list.domains : list.words,
    kind === 'links' ? 'scam-site.xyz' : 'one word or phrase per line');
  const [strictLabel, strict] = checkbox('Strict: also VIPs, subscribers, regulars and !permit, and also while the filter is off', list.strict);
  const rule = ruleEditor(list);
  const remove = el('button', { type: 'button', className: 'button--danger button--small', text: 'Remove list' });
  remove.addEventListener('click', () => {
    if (!confirm(`Remove the list "${name.value}"? It is gone after you save.`)) return;
    card.remove();
    onRemove();
  });
  card.append(
    field('List name', name),
    field(kind === 'links' ? 'Sites (one per line)' : 'Words or phrases (one per line)', items,
      kind === 'links' ? 'Also their subdomains. A site here is caught even if it is also allowed.' : 'Whole words: "cat" does not catch "category".'),
    strictLabel,
    ...rule.elements,
    remove,
  );
  return {
    element: card,
    read: () => ({
      ...(list.id && { id: list.id }),
      name: name.value,
      [kind === 'links' ? 'domains' : 'words']: lines(items.value),
      strict: strict.checked,
      ...rule.read(),
    }),
  };
}

function filterPage(filter, exemptGroups) {
  const form = el('form', { className: 'stack' });
  const readers = []; // Functions that each return part of the PUT body.

  // The filter itself: on/off, its own settings, who it skips, when offences are forgotten.
  const main = el('section', { className: 'card stack' });
  const [onLabel, enabled] = checkbox('On', filter.enabled);
  main.append(el('h2', { text: 'Filter' }), onLabel);
  readers.push(() => ({ enabled: enabled.checked }));

  if (filter.type === 'links') {
    const domains = listInput(nextId('allowed'), filter.allowedDomains, 'clips.twitch.tv');
    main.append(field('Allowed sites (one per line)', domains, 'Also their subdomains: youtube.com allows www.youtube.com.'));
    readers.push(() => ({ allowedDomains: lines(domains.value) }));
  } else if (filter.type === 'caps') {
    const minLength = numberInput(nextId('min'), filter.minLength, 1, 500);
    const percent = numberInput(nextId('percent'), filter.percent, 1, 100);
    main.append(field('Only messages with at least ... letters', minLength, 'So "OK" or "GG" are fine.'),
      field('Caught from ... % capitals', percent));
    readers.push(() => ({ minLength: Number(minLength.value), percent: Number(percent.value) }));
  } else if (filter.type === 'emotes') {
    const max = numberInput(nextId('max'), filter.max, 1, 500);
    main.append(field('Caught above ... emotes', max));
    readers.push(() => ({ max: Number(max.value) }));
  }

  const exempt = el('fieldset', { className: 'fieldset' });
  exempt.append(el('legend', { text: 'Skip these' }));
  const choices = el('div', { className: 'choices' });
  const boxes = exemptGroups.map((group) => {
    const [label, box] = checkbox(GROUP_LABELS[group] || group, filter.exempt.includes(group));
    box.value = group;
    choices.append(label);
    return box;
  });
  exempt.append(choices, el('p', { className: 'muted', text: 'You and your moderators are always skipped.' }));
  // Shown in the biggest unit that fits (10080 minutes: 7 days); saved in minutes.
  const UNITS = { minutes: 1, hours: 60, days: 1440 };
  const unitName = ['days', 'hours'].find((u) => filter.forgetAfter % UNITS[u] === 0) || 'minutes';
  const forget = numberInput(nextId('forget'), filter.forgetAfter / UNITS[unitName], 1, 525600);
  const forgetUnit = el('select', { 'aria-label': 'Unit' });
  for (const name of Object.keys(UNITS)) {
    const option = el('option', { value: name, text: name });
    option.selected = name === unitName;
    forgetUnit.append(option);
  }
  const forgetField = field('Forget offences after this long without one', forget,
    'Then someone starts at the first punishment again. At most a year.');
  const row = el('div', { className: 'inline-inputs' });
  forget.replaceWith(row);
  row.append(forget, forgetUnit);
  main.append(exempt, forgetField);
  readers.push(() => ({
    exempt: boxes.filter((box) => box.checked).map((box) => box.value),
    forgetAfter: Math.round(Number(forget.value) * UNITS[forgetUnit.value]),
  }));

  // Caps and emotes: one ladder, in the same card.
  if (filter.type === 'caps' || filter.type === 'emotes') {
    const rule = ruleEditor(filter);
    main.append(...rule.elements);
    readers.push(rule.read);
  }
  form.append(main);

  // Links: the ladder for every other link.
  if (filter.type === 'links') {
    const other = el('section', { className: 'card stack' });
    const rule = ruleEditor(filter.other);
    other.append(el('h2', { text: 'Other links' }),
      el('p', { className: 'muted', text: 'Links that are not allowed and are on none of the lists below.' }), ...rule.elements);
    readers.push(() => ({ other: rule.read() }));
    form.append(other);
  }

  // Links and words: lists, each with its own punishments.
  if (filter.lists) {
    const kind = filter.type;
    const section = el('section', { className: 'stack' });
    const title = kind === 'links' ? 'Link lists' : 'Word lists';
    const intro = kind === 'links'
      ? 'Sites that get their own punishments, like "Blocked sites" with a ban right away. Checked before "Other links".'
      : 'Each list has its own punishments, like "Mild" with a warning first and "Severe" with a ban right away. The first list with a match counts.';
    const holder = el('div', { className: 'stack' });
    const editors = [];
    const addButton = el('button', { type: 'button', className: 'button--secondary add-list', text: 'Add list' });
    const update = () => { addButton.hidden = holder.children.length >= MAX_LISTS; };
    const addList = (list) => {
      const editor = listEditor(list, kind, () => { editors.splice(editors.indexOf(editor), 1); update(); });
      editors.push(editor);
      holder.append(editor.element);
      update();
      return editor;
    };
    filter.lists.forEach(addList);
    addButton.addEventListener('click', () => {
      const editor = addList({
        name: kind === 'links' ? 'Blocked sites' : 'New list', domains: [], words: [], strict: kind === 'links',
        punishments: kind === 'links' ? [{ action: 'ban' }] : [{ action: 'warn' }, { action: 'timeout', seconds: 600 }],
        message: kind === 'links' ? '{user}, that site is not allowed here.' : '{user}, that word is not allowed here.',
      });
      editor.element.querySelector('input').focus();
    });
    section.append(el('h2', { text: title }), el('p', { className: 'muted', text: intro }), holder, addButton);
    readers.push(() => ({ lists: editors.map((editor) => editor.read()) }));
    form.append(section);
  }

  const actions = el('div', { className: 'actions save-bar' });
  actions.append(el('button', { text: 'Save', type: 'submit' }));
  form.append(actions);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = Object.assign({}, ...readers.map((read) => read()));
    const bans = JSON.stringify(body).includes('"ban"');
    if (bans && !JSON.stringify(filter).includes('"ban"')
      && !confirm('A ban lasts until you or a moderator unbans them. Save these punishments?')) return;
    const response = await fetch(api(`/api/moderation/${filter.type}`), {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) return showNotice(result.error || 'Something went wrong.', 'error');
    showNotice(`${filter.label} filter saved${body.enabled ? '' : ' (off)'}.`);
    // Rebuild with what the server saved (new lists got their ids).
    FILTER_PAGE.replaceChildren(filterPage(result.filter, exemptGroups));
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
      : `Allowed with the streamer's login: delete messages ${deleteMessages ? 'yes' : 'no'}, timeouts and bans ${timeouts ? 'yes' : 'no'}.`;
  }
  const recent = PAGE_TYPE ? result.recent.filter((entry) => entry.type === PAGE_TYPE) : result.recent;
  const items = recent.map((entry) => {
    const time = new Date(entry.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const fragment = document.createDocumentFragment();
    fragment.append(el('span', { className: 'muted', text: `${time} ` }), el('strong', { text: entry.user }),
      ` ${entry.filter}, ${entry.action} `, el('span', { className: 'muted', text: `"${entry.text}"` }));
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
  if (fresh) showStatus(fresh);
}

// The forms are built once (so refreshing never overwrites what you are typing); the
// status and recent actions often.
(async () => {
  const result = await fetchModeration();
  if (!result) return showNotice('Could not load the filters.', 'error');
  if (FILTER_PAGE) {
    FILTER_PAGE.replaceChildren(filterPage(result.filters.find((f) => f.type === PAGE_TYPE), result.exemptGroups));
  } else {
    $('filters').replaceChildren(...result.filters.map(overviewCard));
  }
  showStatus(result);
  setInterval(refreshStatus, 5000);
})();
