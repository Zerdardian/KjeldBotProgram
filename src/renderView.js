const fs = require('fs');
const path = require('path');

// Folder that holds the HTML pages.
const viewsDir = path.join(__dirname, 'views');

// Makes text safe to put in HTML: <b> shows up as the text "<b>" instead of bold.
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Reads an HTML file from src/views and fills in placeholders with the given values.
//   {{name}}    is escaped: safe for any text, including things users typed.
//   {{{name}}}  is inserted as-is: only for HTML that we wrote ourselves.
// Example: renderView('layout.html', { version: '0.1.0' }) turns {{version}} into 0.1.0.
function renderView(name, values) {
  const html = fs.readFileSync(path.join(viewsDir, name), 'utf8');
  return html.replace(/{{{(\w+)}}}|{{(\w+)}}/g, (match, rawKey, key) => {
    if (rawKey) return values[rawKey] ?? '';
    return escapeHtml(values[key] ?? '');
  });
}

module.exports = { renderView, escapeHtml };
