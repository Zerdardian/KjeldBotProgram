// Load the Express library (installed with `npm install express`).
const express = require('express');
const { setupLiveReload } = require('./liveReload');

// The version number lives in package.json; read it from there so it is set in one place.
const { version } = require('../package.json');

// Create the app. Routes and middleware are attached to this object.
const app = express();

// In dev mode, this returns a <script> that refreshes the browser; otherwise ''.
const liveReloadScript = setupLiveReload(app);

// Use the PORT environment variable if it is set, otherwise 3000.
const PORT = process.env.PORT || 3000;

// Route: when a browser asks for "/", send back a small HTML page.
app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>KjeldBot dashboard</title>
  </head>
  <body>
    <h1>KjeldBot dashboard</h1>
    <p>The bot is not connected to Twitch yet.</p>
    <footer>KjeldBot v${version}</footer>
    ${liveReloadScript}
  </body>
</html>`);
});

// Start listening for requests on the chosen port.
app.listen(PORT, () => {
  console.log(`KjeldBot v${version} dashboard running at http://localhost:${PORT}`);
});
