// /<username>/commands: the custom commands of a channel, the built-in commands (fixed
// texts; settings on their own page), and its regulars. A moderator only gets the parts
// they may use: the other sections are hidden by the server.

// Builds one table cell. text goes in with textContent, so it stays plain text.
function cell(text, className) {
  const td = document.createElement('td');
  if (text !== undefined) td.textContent = text;
  if (className) td.className = className;
  return td;
}

function button(label, className, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

function link(label, href, className) {
  const a = document.createElement('a');
  a.href = href;
  a.textContent = label;
  if (className) a.className = className;
  return a;
}

const commandUrl = (name) => api(`/api/commands/${encodeURIComponent(name)}`);
// The edit page of a command: this page's address + /<name> (without "!").
const editPage = (name) => `${window.location.pathname.replace(/\/+$/, '')}/${encodeURIComponent(name)}`;

// The command's name, linking to its own page, with "off" behind it when it is off.
// (On/off, who can use it and how often it was used: on that page.)
// timer: a custom command's timer, to show "every 15 min" next to its name.
// aliases: its other names, shown under it ("also !dc").
function nameCell(name, enabled, timer, aliases = []) {
  const td = cell(undefined, 'command-name');
  td.append(link(`!${name}`, editPage(name)));
  if (aliases.length) {
    const also = document.createElement('span');
    also.className = 'command-aliases';
    also.textContent = `also ${aliases.map((a) => `!${a}`).join(', ')}`;
    td.append(also);
  }
  if (enabled && timer?.minutes > 0) {
    const every = document.createElement('span');
    every.className = 'badge badge--timer';
    every.textContent = `every ${timer.minutes} min`;
    td.append(' ', every);
  }
  if (!enabled) {
    const off = document.createElement('span');
    off.className = 'badge';
    off.textContent = 'off';
    td.append(' ', off);
  }
  return td;
}

// ---------- Commands ----------

function renderCommands(commands) {
  const rows = commands.map((command) => {
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(
      link('Edit', editPage(command.name), 'button button--secondary button--small'),
      button('Remove', 'button--danger button--small', () => {
        if (confirm(`Remove !${command.name}?`)) {
          commandAction('DELETE', commandUrl(command.name), {}, `!${command.name} removed.`);
        }
      }),
    );
    const actionsCell = cell();
    actionsCell.append(actions);

    const tr = document.createElement('tr');
    tr.append(nameCell(command.name, command.enabled, command.timer, command.aliases), cell(command.response), actionsCell);
    return tr;
  });

  if (rows.length === 0) {
    const td = cell('No commands yet. Add one above, or with !command add in your chat.', 'muted');
    td.colSpan = 3;
    const tr = document.createElement('tr');
    tr.append(td);
    rows.push(tr);
  }
  $('command-list').replaceChildren(...rows);
}

async function loadCommands() {
  if ($('commands').hidden) return; // No permission for commands.
  const response = await fetch(api('/api/commands'));
  if (response.ok) renderCommands((await response.json()).commands);
}

async function commandAction(method, path, body, successMessage) {
  const ok = await send(method, path, body, successMessage);
  await loadCommands();
  return ok;
}

// The "!" is shown in front of the field, so it cannot be typed in the name itself.
$('command-name').addEventListener('input', (event) => {
  event.target.value = event.target.value.replace(/[!\s]/g, '');
});

$('command-add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const name = form.elements.name.value.trim().toLowerCase();
  const ok = await commandAction('POST', api('/api/commands'), {
    name,
    response: form.elements.response.value,
  }, `Command !${name} added. Click Edit for more settings.`);
  if (ok) form.reset();
});

// ---------- Built-in commands (fixed texts; settings on their own page) ----------

async function loadBuiltins() {
  const response = await fetch(api('/api/builtins'));
  if (!response.ok) return;
  const { builtins } = await response.json();
  const rows = builtins.map((builtin) => {
    const editCell = cell();
    editCell.append(link('Edit', editPage(builtin.name), 'button button--secondary button--small'));
    const tr = document.createElement('tr');
    tr.append(nameCell(builtin.name, builtin.enabled, null, builtin.aliases), cell(builtin.does), editCell);
    return tr;
  });
  $('builtin-list').replaceChildren(...rows);
}

// ---------- Regulars ----------

async function loadRegulars() {
  if ($('regulars').hidden) return; // No permission for regulars.
  const response = await fetch(api('/api/regulars'));
  if (!response.ok) return;
  const { regulars } = await response.json();
  const items = regulars.map((regular) => {
    const fragment = document.createDocumentFragment();
    const login = document.createElement('strong');
    login.textContent = regular.login;
    fragment.append(login, ' ', button('Remove', 'button--danger button--small', async () => {
      await send('DELETE', api(`/api/regulars/${encodeURIComponent(regular.login)}`), {}, `${regular.login} is no longer a regular.`);
      loadRegulars();
    }));
    return fragment;
  });
  listItems($('regular-list'), items, 'No regulars yet.');
}

$('regular-add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const login = form.elements.login.value.trim().replace(/^@/, '').toLowerCase();
  if (await send('POST', api('/api/regulars'), { login }, `${login} is now a regular.`)) form.reset();
  loadRegulars();
});

// Commands and regulars also change from chat (!command, !regular), so reload them now
// and then. Not while you are typing in a form, so nothing jumps around.
every(10000, () => {
  const typing = $('command-add').contains(document.activeElement) || $('regular-add').contains(document.activeElement);
  if (!typing) {
    loadCommands();
    loadBuiltins();
    loadRegulars();
  }
});
