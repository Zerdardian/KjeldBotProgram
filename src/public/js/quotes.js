// /<username>/quotes: adding, changing and removing quotes. Each quote has an Edit row
// (text and game) below it.

const quoteUrl = (number) => api(`/api/quotes/${number}`);
let openEditor = null; // Number of the quote whose Edit row is open: no reloading then.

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

// "2026-12-17 20:00:00" (UTC, from the database) -> "17 December 2026".
const formatDay = (sqlTime) => new Date(`${sqlTime.replace(' ', 'T')}Z`)
  .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

function editorRow(quote) {
  const tr = el('tr', { className: 'edit-row' });
  const td = el('td');
  td.colSpan = 5;
  const form = el('form', { className: 'form-row' });

  const textField = el('div', { className: 'field field--grow' });
  const text = el('input', { id: `quote-text-${quote.number}`, maxlength: '400', required: '' });
  text.value = quote.text;
  textField.append(el('label', { text: 'Quote', for: text.id }), text);

  const gameField = el('div', { className: 'field' });
  const game = el('input', { id: `quote-game-${quote.number}`, maxlength: '100' });
  game.value = quote.game;
  gameField.append(el('label', { text: 'Game', for: game.id }), game);

  form.append(textField, gameField, el('button', { text: 'Save', type: 'submit' }), button('Cancel', 'button--secondary', () => {
    openEditor = null;
    load();
  }));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (await send('PUT', quoteUrl(quote.number), { text: text.value, game: game.value }, `Quote #${quote.number} saved.`)) {
      openEditor = null;
      load();
    }
  });
  td.append(form);
  tr.append(td);
  return tr;
}

function render(quotes) {
  const rows = [];
  for (const quote of quotes) {
    const tr = el('tr');
    const actions = el('div', { className: 'actions' });
    actions.append(
      button('Edit', 'button--secondary button--small', () => {
        openEditor = openEditor === quote.number ? null : quote.number;
        render(quotes);
      }),
      button('Remove', 'button--danger button--small', async () => {
        if (!confirm(`Remove quote #${quote.number}?`)) return;
        if (await send('DELETE', quoteUrl(quote.number), {}, `Quote #${quote.number} removed.`)) load();
      }),
    );
    const actionsCell = el('td');
    actionsCell.append(actions);
    tr.append(
      el('td', { text: `#${quote.number}` }),
      el('td', { text: `"${quote.text}"` }),
      el('td', { text: quote.game || '-' }),
      el('td', { className: 'muted', text: `${formatDay(quote.addedAt)} by ${quote.addedBy}` }),
      actionsCell,
    );
    rows.push(tr);
    if (openEditor === quote.number) rows.push(editorRow(quote));
  }
  if (rows.length === 0) {
    const td = el('td', { className: 'muted', text: 'No quotes yet. Add one above, or with !quote add in your chat.' });
    td.colSpan = 5;
    const tr = el('tr');
    tr.append(td);
    rows.push(tr);
  }
  $('quote-list').replaceChildren(...rows);
}

async function load() {
  const response = await fetch(api('/api/quotes'));
  if (response.ok) render((await response.json()).quotes);
}

$('quote-add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const body = { text: form.elements.text.value, game: form.elements.game.value };
  if (await send('POST', api('/api/quotes'), body, 'Quote added.')) {
    form.reset();
    load();
  }
});

// Quotes are also added from chat: reload now and then, but not while editing or typing.
every(10000, () => {
  if (openEditor === null && !$('quote-add').contains(document.activeElement)) load();
});
