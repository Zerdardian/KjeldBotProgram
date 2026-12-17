// /<username>/commands/<name>: the settings of one command. A custom command (all
// settings, can be removed) or a built-in one (fixed text, cannot be removed, and only
// the settings it has: see `editable` in src/bot/builtinCommands.js).

const form = $('command-edit');
const commandName = form.dataset.name;
const isBuiltin = form.dataset.kind === 'builtin';
const apiUrl = api(`/api/${isBuiltin ? 'builtins' : 'commands'}/${encodeURIComponent(commandName)}`);
const listUrl = document.querySelector('a[href$="/commands"]').getAttribute('href');
const SETTINGS = ['cooldown', 'allowed', 'keywords'];
let editable = SETTINGS; // What this command has; for a built-in it comes from the API.

// The group checkboxes only count when "Only these groups" is picked.
function updateGroups() {
  const groupsOnly = form.elements.who.value === 'groups';
  for (const box of form.elements.group) box.disabled = !groupsOnly;
}

// The timer's numbers only count when the timer is on.
function updateTimer() {
  $('timer-settings').hidden = !form.elements.timerOn.checked;
}

function updateLength() {
  $('response-length').textContent = form.elements.response.value.length;
}

// Shows the parts of the form that fit this command.
function showParts(command) {
  $('setting-response').hidden = isBuiltin;
  form.elements.response.required = !isBuiltin;
  $('setting-fixed').hidden = !isBuiltin;
  $('command-remove').hidden = isBuiltin;
  $('setting-timer').hidden = isBuiltin; // Timers are for custom commands only.
  for (const setting of SETTINGS) $(`setting-${setting}`).hidden = !editable.includes(setting);

  // A built-in without "who" setting: say who can use it.
  const note = $('setting-fixed-note');
  note.hidden = !isBuiltin || editable.includes('allowed');
  if (isBuiltin && !editable.includes('allowed')) {
    note.textContent = `Always for you and your moderators: who can use it, cooldown and keywords cannot change for !${command.name}.`;
  }
}

// Puts a command's settings in the form.
function fill(command) {
  if (isBuiltin) {
    editable = command.editable;
    $('command-does').textContent = command.does;
    $('command-usage').textContent = command.usage;
    $('command-says').textContent = command.says;
  } else {
    form.elements.response.value = command.response;
    updateLength();
    // A timer that is off still shows the usual numbers when it is turned on.
    form.elements.timerOn.checked = command.timer.minutes > 0;
    form.elements.timerMinutes.value = command.timer.minutes || 15;
    form.elements.timerMessages.value = command.timer.messages;
    form.elements.timerLiveOnly.checked = command.timer.liveOnly;
    updateTimer();
  }
  showParts(command);

  form.elements.enabled.checked = command.enabled;
  form.elements.cooldown.value = command.cooldown;
  form.elements.who.value = command.allowed.includes('everyone') ? 'everyone' : 'groups';
  for (const box of form.elements.group) box.checked = command.allowed.includes(box.value);
  form.elements.keywords.value = command.keywords.join('\n');
  form.elements.aliases.value = command.aliases.join('\n');
  updateGroups();

  const made = command.createdBy ? ` Made by ${command.createdBy}.` : '';
  const kind = isBuiltin ? ' Built-in command.' : '';
  $('command-stats').textContent = `Used ${command.useCount} ${command.useCount === 1 ? 'time' : 'times'}.${made}${kind}`;
}

async function load() {
  const response = await fetch(apiUrl);
  if (response.ok) {
    const result = await response.json();
    fill(result.builtin || result.command);
  } else {
    showNotice('Could not load this command.', 'error');
  }
}

form.elements.who.forEach((radio) => radio.addEventListener('change', updateGroups));
form.elements.response.addEventListener('input', updateLength);
form.elements.timerOn.addEventListener('change', updateTimer);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  // Only send what this command has: the API refuses the rest.
  const body = { enabled: form.elements.enabled.checked };
  if (!isBuiltin) {
    body.response = form.elements.response.value;
    body.timer = {
      minutes: form.elements.timerOn.checked ? Number(form.elements.timerMinutes.value) : 0,
      messages: Number(form.elements.timerMessages.value),
      liveOnly: form.elements.timerLiveOnly.checked,
    };
  }
  if (editable.includes('cooldown')) body.cooldown = Number(form.elements.cooldown.value);
  if (editable.includes('allowed')) {
    body.allowed = form.elements.who.value === 'everyone'
      ? ['everyone']
      : [...form.elements.group].filter((box) => box.checked).map((box) => box.value);
  }
  if (editable.includes('keywords')) body.keywords = form.elements.keywords.value.split('\n');
  body.aliases = form.elements.aliases.value.split('\n'); // Every command can have aliases.

  if (await send('PUT', apiUrl, body, `!${commandName} saved.`)) load(); // Show what was saved.
});

$('command-remove').addEventListener('click', async () => {
  if (!confirm(`Remove !${commandName}? This cannot be undone.`)) return;
  if (await send('DELETE', apiUrl, {})) window.location.href = listUrl;
});

load();
