// Live reload for development: refreshes the browser after the server restarts.
//
// How it works:
// 1. The page opens a connection to /dev/reload that stays open (Server-Sent Events).
// 2. When `node --watch` restarts the server, that connection drops.
// 3. The browser keeps trying to reconnect. When it reaches the new server,
//    it knows the code changed and reloads the page.

// Only active when the server is started with `--dev` (see `npm run dev`).
const isDev = process.argv.includes('--dev');

// The script that is added to the page. It reloads on every reconnect after the first.
const clientScript = `<script>
  (() => {
    let connectedBefore = false;
    const events = new EventSource('/dev/reload');
    events.onopen = () => {
      if (connectedBefore) location.reload();
      connectedBefore = true;
    };
  })();
</script>`;

// Adds the /dev/reload route to the app and returns the script to put in pages.
// Outside dev mode it does nothing and returns an empty string.
function setupLiveReload(app) {
  if (!isDev) return '';

  app.get('/dev/reload', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    // Tell the browser to retry quickly (300 ms) while the server restarts.
    res.write('retry: 300\n\n');
  });

  return clientScript;
}

module.exports = { setupLiveReload };
