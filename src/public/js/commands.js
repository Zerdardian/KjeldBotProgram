// /<username>/commands: the custom commands of your channel.

// Builds one table cell. text goes in with textContent, so it stays plain text.
function cell(text) {
  const td = document.createElement('td');
  if (text !== undefined) td.textContent = text;
  return td;
}

function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

const commandUrl = (name) => `/api/commands/${encodeURIComponent(name)}`;

function renderCommands(commands) {
  const rows = commands.map((command) => {
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.checked = command.enabled;
    toggle.title = command.enabled ? 'On: click to turn off' : 'Off: click to turn on';
    toggle.addEventListener('change', () => commandAction('PUT', commandUrl(command.name), { enabled: toggle.checked }));

    const onCell = cell();
    onCell.append(toggle);

    const actions = cell();
    actions.append(
      button('Edit', () => {
        const response = prompt(`New text for !${command.name}:`, command.response);
        if (response !== null) commandAction('PUT', commandUrl(command.name), { response });
      }),
      button('Remove', () => {
        if (confirm(`Remove !${command.name}?`)) commandAction('DELETE', commandUrl(command.name));
      }),
    );

    const tr = document.createElement('tr');
    tr.append(cell(`!${command.name}`), cell(command.response), cell(String(command.useCount)), onCell, actions);
    return tr;
  });

  if (rows.length === 0) {
    const td = cell('No commands yet. Add one above, or with !command add in your chat.');
    td.colSpan = 5;
    const tr = document.createElement('tr');
    tr.append(td);
    rows.push(tr);
  }
  $('command-list').replaceChildren(...rows);
}

async function loadCommands() {
  const response = await fetch('/api/commands');
  if (response.ok) renderCommands((await response.json()).commands);
}

async function commandAction(method, path, body) {
  const ok = await send(method, path, body);
  await loadCommands();
  return ok;
}

$('command-add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const ok = await commandAction('POST', '/api/commands', {
    name: form.elements.name.value,
    response: form.elements.response.value,
  });
  if (ok) form.reset();
});

// Commands also change from chat (!command add ...), so reload them now and then.
// Not while you are typing in the add form, so nothing jumps around.
every(10000, () => {
  if (!$('command-add').contains(document.activeElement)) loadCommands();
});
