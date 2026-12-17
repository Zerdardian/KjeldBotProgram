// /<username>/commands/<name>: the settings of one command.

const form = $('command-edit');
const commandName = form.dataset.name;
const apiUrl = api(`/api/commands/${encodeURIComponent(commandName)}`);
const listUrl = document.querySelector('a[href$="/commands"]').getAttribute('href');

// The group checkboxes only count when "Only these groups" is picked.
function updateGroups() {
  const groupsOnly = form.elements.who.value === 'groups';
  for (const box of form.elements.group) box.disabled = !groupsOnly;
}

function updateLength() {
  $('response-length').textContent = form.elements.response.value.length;
}

// Puts a command's settings in the form.
function fill(command) {
  form.elements.response.value = command.response;
  form.elements.enabled.checked = command.enabled;
  form.elements.cooldown.value = command.cooldown;
  const everyone = command.allowed.includes('everyone');
  form.elements.who.value = everyone ? 'everyone' : 'groups';
  for (const box of form.elements.group) box.checked = command.allowed.includes(box.value);
  form.elements.keywords.value = command.keywords.join('\n');
  updateGroups();
  updateLength();

  const made = command.createdBy ? ` Made by ${command.createdBy}.` : '';
  $('command-stats').textContent = `Used ${command.useCount} ${command.useCount === 1 ? 'time' : 'times'}.${made}`;
}

async function load() {
  const response = await fetch(apiUrl);
  if (response.ok) fill((await response.json()).command);
  else showNotice('Could not load this command.', 'error');
}

form.elements.who.forEach((radio) => radio.addEventListener('change', updateGroups));
form.elements.response.addEventListener('input', updateLength);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const allowed = form.elements.who.value === 'everyone'
    ? ['everyone']
    : [...form.elements.group].filter((box) => box.checked).map((box) => box.value);
  const ok = await send('PUT', apiUrl, {
    response: form.elements.response.value,
    enabled: form.elements.enabled.checked,
    cooldown: Number(form.elements.cooldown.value),
    allowed,
    keywords: form.elements.keywords.value.split('\n'),
  }, `!${commandName} saved.`);
  if (ok) load(); // Show the settings as they were saved (e.g. keywords in lowercase).
});

$('command-remove').addEventListener('click', async () => {
  if (!confirm(`Remove !${commandName}? This cannot be undone.`)) return;
  if (await send('DELETE', apiUrl, {})) window.location.href = listUrl;
});

load();
