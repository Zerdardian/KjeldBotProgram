// The hamburger menu in the header (see navHtml in src/layout.js). It is a <details>
// element, so it opens and closes without this script; this adds closing it with
// Escape or by clicking anywhere else on the page. Loaded on every page.

document.addEventListener('DOMContentLoaded', () => {
  const menu = document.querySelector('.menu');
  if (!menu) return; // Logged out: no menu.

  function close() {
    menu.open = false;
  }

  document.addEventListener('click', (event) => {
    if (menu.open && !menu.contains(event.target)) close();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      close();
      menu.querySelector('summary').focus(); // Back to the button, for keyboard users.
    }
  });
});
