// /<username>/moderators: who may help manage your channel on the dashboard, and what
// each of them may do.

let permissions = []; // From the API, in the order of the table columns.

const moderatorUrl = (login) => `/api/moderators/${encodeURIComponent(login)}`;

function textCell(text) {
  const td = document.createElement('td');
  td.textContent = text;
  return td;
}

function renderModerators(moderators) {
  const rows = moderators.map((moderator) => {
    const tr = document.createElement('tr');
    const name = document.createElement('td');
    const strong = document.createElement('strong');
    strong.textContent = moderator.login;
    name.append(strong);
    tr.append(name);

    // One checkbox per permission: changing it saves right away.
    for (const permission of permissions) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = moderator.permissions.includes(permission);
      box.setAttribute('aria-label', `${moderator.login} may use ${permission}`); // For screen readers.
      box.addEventListener('change', async () => {
        const row = [...tr.querySelectorAll('input[type="checkbox"]')];
        const chosen = permissions.filter((p, i) => row[i].checked);
        await send('PUT', moderatorUrl(moderator.login), { permissions: chosen }, `Saved for ${moderator.login}.`);
        loadModerators();
      });
      const td = document.createElement('td');
      td.append(box);
      tr.append(td);
    }

    tr.append(textCell(moderator.hasLoggedIn ? 'Yes' : 'Not yet'));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'button--danger button--small';
    remove.textContent = 'Remove';
    remove.addEventListener('click', async () => {
      if (!confirm(`Remove ${moderator.login} as moderator? They lose access right away.`)) return;
      await send('DELETE', moderatorUrl(moderator.login), {}, `${moderator.login} is no longer a moderator.`);
      loadModerators();
    });
    const actions = document.createElement('td');
    actions.append(remove);
    tr.append(actions);
    return tr;
  });

  if (rows.length === 0) {
    const td = textCell('No moderators yet. Add one above.');
    td.className = 'muted';
    td.colSpan = permissions.length + 3;
    const tr = document.createElement('tr');
    tr.append(td);
    rows.push(tr);
  }
  $('moderator-list').replaceChildren(...rows);
}

async function loadModerators() {
  const response = await fetch('/api/moderators');
  if (!response.ok) return;
  const result = await response.json();
  permissions = result.permissions;
  renderModerators(result.moderators);
}

$('moderator-add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const login = form.elements.login.value.trim().replace(/^@/, '').toLowerCase();
  const chosen = [...form.elements.permission].filter((box) => box.checked).map((box) => box.value);
  if (await send('POST', '/api/moderators', { login, permissions: chosen }, `${login} is now a moderator.`)) {
    form.elements.login.value = '';
  }
  loadModerators();
});

loadModerators();
