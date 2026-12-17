// /<username>/counters: adding, changing and removing counters. Each counter has a row
// with -1 / +1, and an Edit row (text, value, who may change it in chat) below it.

const GROUP_LABELS = { moderator: 'Moderators', vip: 'VIPs', subscriber: 'Subscribers', regular: 'Regulars' };
const counterUrl = (name) => api(`/api/counters/${encodeURIComponent(name)}`);
let openEditor = null; // Name of the counter whose Edit row is open: no reloading then.

function el(tag, { text, className, ...attributes } = {}) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function button(label, className, onClick) {
  const b = el('button', { text: label, className, type: 'button' });
  b.addEventListener('click', onClick);
  return b;
}

// The Edit row: a form for the text, the value and who may change it in chat.
function editorRow(counter) {
  const tr = el('tr', { className: 'edit-row' });
  const td = el('td');
  td.colSpan = 4;
  const form = el('form', { className: 'stack' });

  const textField = el('div', { className: 'field' });
  const textId = `counter-text-${counter.name}`;
  const text = el('input', { id: textId, name: 'response', maxlength: '400', required: '' });
  text.value = counter.response;
  textField.append(el('label', { text: 'What the bot says', for: textId }), text,
    el('p', { className: 'muted', text: '{value} is the number, {name} the counter\'s name. Other variables like {user} work too.' }));

  const valueField = el('div', { className: 'field' });
  const valueId = `counter-value-${counter.name}`;
  const value = el('input', { id: valueId, name: 'value', type: 'number', step: '1' });
  value.value = counter.value;
  valueField.append(el('label', { text: 'Value', for: valueId }), value);

  const who = el('fieldset', { className: 'fieldset' });
  who.append(el('legend', { text: 'Who can change it in chat (you always can)' }));
  const choices = el('div', { className: 'choices' });
  for (const [group, label] of Object.entries(GROUP_LABELS)) {
    const box = el('input', { type: 'checkbox', name: 'group', value: group });
    box.checked = counter.allowed.includes(group);
    const boxLabel = el('label', { className: 'checkbox' });
    boxLabel.append(box, ` ${label}`);
    choices.append(boxLabel);
  }
  who.append(choices);

  const actions = el('div', { className: 'actions' });
  actions.append(el('button', { text: 'Save', type: 'submit' }), button('Cancel', 'button--secondary', () => {
    openEditor = null;
    load();
  }));
  form.append(textField, valueField, who, actions);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const allowed = [...form.elements.group].filter((box) => box.checked).map((box) => box.value);
    const ok = await send('PUT', counterUrl(counter.name),
      { response: text.value, value: Number(value.value), allowed }, `!${counter.name} saved.`);
    if (ok) {
      openEditor = null;
      load();
    }
  });
  td.append(form);
  tr.append(td);
  return tr;
}

async function change(counter, amount) {
  await send('POST', api(`/api/counters/${encodeURIComponent(counter.name)}/add`), { amount });
  load();
}

function render(counters) {
  const rows = [];
  for (const counter of counters) {
    const tr = el('tr');
    const actions = el('div', { className: 'actions' });
    actions.append(
      button('-1', 'button--secondary button--small', () => change(counter, -1)),
      button('+1', 'button--small', () => change(counter, 1)),
      button('Edit', 'button--secondary button--small', () => {
        openEditor = openEditor === counter.name ? null : counter.name;
        render(counters);
      }),
      button('Remove', 'button--danger button--small', async () => {
        if (!confirm(`Remove the counter !${counter.name}?`)) return;
        if (await send('DELETE', counterUrl(counter.name), {}, `!${counter.name} removed.`)) load();
      }),
    );
    const name = el('td', { className: 'command-name', text: `!${counter.name}` });
    const value = el('td', { className: 'counter-value', text: String(counter.value) });
    const text = el('td', { text: counter.response });
    const actionsCell = el('td');
    actionsCell.append(actions);
    tr.append(name, value, text, actionsCell);
    rows.push(tr);
    if (openEditor === counter.name) rows.push(editorRow(counter));
  }
  if (rows.length === 0) {
    const td = el('td', { className: 'muted', text: 'No counters yet. Add one above.' });
    td.colSpan = 4;
    const tr = el('tr');
    tr.append(td);
    rows.push(tr);
  }
  $('counter-list').replaceChildren(...rows);
}

async function load() {
  const response = await fetch(api('/api/counters'));
  if (response.ok) render((await response.json()).counters);
}

$('counter-add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const name = form.elements.name.value.trim().replace(/^!/, '').toLowerCase();
  const value = Number(form.elements.value.value || 0);
  if (await send('POST', api('/api/counters'), { name, value }, `Counter !${name} added.`)) {
    form.reset();
    load();
  }
});

// Counters also change from chat: reload now and then, but not while editing or typing.
every(5000, () => {
  if (openEditor === null && !$('counter-add').contains(document.activeElement)) load();
});
