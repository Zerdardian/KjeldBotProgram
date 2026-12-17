# Idea list

Ideas for KjeldBot after v0.5.0. Tick an idea off (`[x]`) when it is done, and add new ones
where they fit.

Size is a rough guess: **S** is about an hour, **M** an evening, **L** several sessions.

## Top priority

- [ ] **Hosting: put it online** (a VPS or hosting service), so the bot also runs when your PC is off. Needs: a server with Node 22, the app kept running (pm2 or systemd), HTTPS with a domain (also for the Twitch login redirect), `.env` on the server, and backups copied off the server. (M–L)
- [ ] **API keys**: a safe way for other programs (Stream Deck, scripts, a future app) to use the API without logging in. The streamer makes keys on the dashboard, each with a name, the channel it is for and what it may do (for example only "run commands" and "counters"), like the moderator permissions. The key is shown once and only a hash of it is stored; keys can be removed at any time and show when they were last used. Sent as `Authorization: Bearer <key>`, only over HTTPS, with a rate limit per key. Every action with a key is logged. (M)
- [ ] **Stream Deck support**: buttons on an Elgato Stream Deck that make the bot do things: run a command, post a message, start a timer, raise a counter, shoutout, panic button, switch a title preset. First step: web requests with an API key (see below), which work with a Stream Deck plugin that sends web requests. Later maybe our own Stream Deck plugin that shows live state (counter value, bot on or off). (M, plugin L)

## Quick wins

- [x] **Update the README intro**: it still says "Early stage" and lists features as planned that are already built. (S)
- [x] **More variables in command text**: `{touser}` (the name after the command), `{random:1-100}`, `{uptime}`, `{game}`, `{title}`. (S–M)
- [x] **Built-in commands**: `!uptime`, `!game`, `!title`, `!followage`. (M)
- [x] **Command aliases**: `!dc` does the same as `!discord`. (S)

## Chat features

- [x] **Timers**: post a message every X minutes, but only when chat is active (socials, Discord link). (M)
- [x] **Counters**: `!deaths+` adds one, `!deaths` shows the count. (S–M)
- [x] **Quotes**: `!quote add …`, `!quote 12`, `!quote` for a random one. (M)
- [x] **Shoutout**: `!so <name>` says "Check out X, last seen playing Y". (M)
- [ ] **Giveaways**: viewers type `!join`, the dashboard picks a winner. (M)
- [ ] **Points system**: viewers earn points by watching. (L)
- [ ] **Polls and predictions from chat**: `!poll Pizza or pasta?` starts a Twitch poll; the dashboard shows the result. (M)
- [ ] **Song requests**: `!sr <YouTube link>` adds a song to a queue on the dashboard. (L)
- [ ] **First chatter of the stream**: a message (and a count per viewer) for the first to chat after going live. (S)
- [ ] **Welcome message**: the bot greets a viewer the first time they ever chat in the channel. (S)
- [ ] **Mini games**: `!8ball`, `!dice`, `!hug @user`: random replies. (S)
- [ ] **Birthday** (built-in command, global): viewers set their birthday once with `!birthday 12-03` (day-month, no year needed), and it counts in every channel that uses KjeldBot. On their birthday the bot congratulates them the first time they chat. `!birthday` alone shows yours; the streamer can turn the command and the message on or off. (S)
- [ ] **Watch time**: `!watchtime` shows how long a viewer has watched the streams (counted from chat's viewer list while live). Also on the dashboard: top watchers. (M)
- [ ] **Suggestions** (built-in command, global): `!suggestion <text>` sends an idea for KjeldBot itself to the bot's admins. They are listed on `/admin` (who, which channel, when), where an admin can mark them done or remove them. A limit per viewer stops spam. (S)
- [ ] **Own command in place of a built-in**: when the streamer turns a built-in off (for example `!suggestion`), they can make a custom command with that name, which then replaces it. Turning the built-in on again asks to remove or rename the custom one. Some built-ins cannot be replaced, for example `!command`, so the streamer can always manage commands from chat. Which ones: to decide. (S–M)
- [ ] **Channel points**: the bot reacts to channel point rewards. Per reward, choose what happens: a chat message (with variables such as `{user}` and `{input}`), a counter goes up, a quote is added, a song request, a timeout of the viewer (for "Timeout yourself"), or an alert on stream. Optionally create and edit rewards from the dashboard, and refund or complete redemptions. Needs the `channel:read:redemptions` / `channel:manage:redemptions` permission and the EventSub event `channel.channel_points_custom_reward_redemption.add`. (M)

## Moderation

- [x] **Link protection**, with `!permit <name>` to allow one link. (M)
- [x] **Filters**: banned words list, too many capitals, spam. (M)
- [x] **Punishment ladders**: per rule what the 1st, 2nd, 3rd time gets (warning, timeout, ban); lists of links and words, each with their own punishments; offences remembered (default a week). (L)
- [ ] **Log of bot actions**: what the bot deleted or timed out, and why. Partly done: "What the bot did" shows the last 50, but only since the bot started. Still to do: keep it in the database, and search it. (M)
- [ ] **Warning when the bot is not a moderator**: without moderator, the bot cannot delete messages or time out. The moderation pages (overview and each filter) show a warning when it is missing, with the bot moderator button right next to it. (S)
- [ ] **Unban requests on the dashboard**: see Twitch unban requests and accept or deny them, with a reply (Twitch API `GET` / `PATCH /moderation/unban_requests`, needs the streamer's `moderator:read:unban_requests` / `moderator:manage:unban_requests` permission; EventSub `channel.unban_request.create` for new ones). Next to each request: why the user was banned and what they said before it. (M)
  - **Keep the history of banned users ourselves**: when the bot (or a moderator) bans or times out someone, save their last chat messages and the reason in our database, and keep them for as long as the streamer chooses (default: forever, until the user is unbanned and a set time has passed). Twitch does not keep chat logs forever, so this way the reason for an old ban is still there when an unban request comes in years later. Show it on the user's page and in the unban request. (M)
- [ ] **Repeated messages filter**: catches someone who sends the same (or almost the same) message several times in a short time. Settings: how many times, within how many seconds; punishment ladder like the other filters. (S)
- [ ] **Banned names**: ban accounts whose name matches a pattern (for example `hateraid*` or `*_bot123`) when they chat or follow. A list of patterns with a punishment, like the word lists. (S–M)
- [ ] **Panic button**: one dashboard button for hate raids: followers-only and emote-only mode on, all timers stopped. (S)
- [ ] **Moderation log on Discord**: each timeout or ban the bot gives is posted in a private Discord channel. (S)

## Twitch events

- [x] **Messages on follow, sub, raid or bits** ("Thanks for the raid, X!"). (M–L)
- [x] **"Stream started" notification** to Discord through a webhook. (M)
- [ ] **Alerts on stream**: a browser source page for OBS (`/<name>/alerts`) that shows a
  follow, sub, gift, raid or bits as it happens: picture or animation, sound, text with the
  same variables, how long it stays, a queue so alerts never overlap, and a test button on the
  dashboard. Builds on the Twitch events: every event already goes through one place
  (`src/bot/channelEvents.js`), so the page only has to listen. Needs a secret link per
  channel (the page is opened by OBS, not logged in), uploads for pictures and sounds, and
  live updates to the page (server-sent events). (L)
  - **Channel point redemptions** in the same overlay: per reward its own alert, with custom extras: a picture or GIF, a sound, text with `{user}` and `{input}`, its own colors, or custom HTML/CSS for streamers who want to build something themselves. (M)
  - **Chat overlay** (maybe): chat as a browser source for OBS, in the streamer's own style. (M)

## Streamer tools

- [ ] **Stream schedule**: set stream days on the dashboard; `!schedule` tells chat when you are next live. (S–M)
- [ ] **Clip command**: `!clip` makes a Twitch clip and posts the link in chat. (S)
- [ ] **Ad break warning**: the bot warns chat a minute before an ad starts. (S)
- [ ] **Stream recap**: after the stream, a summary (new followers, subs, raids, most-used commands) on the dashboard or in Discord. (M)

## Dashboard

- [ ] **Undo after deleting**: a deleted command, quote, counter or timer can be restored for a few minutes ("Deleted. Undo"). (S)
- [ ] **Two-step confirm for dangerous actions**: removing the bot from a channel, removing a moderator, deleting lists. Includes **deleting your account**: a streamer can remove everything KjeldBot keeps about them from our database (commands, settings, tokens, logs), after typing their channel name to confirm. (S–M)
- [ ] **Title and game presets**: save sets of title, game and tags, and switch with one click on the dashboard (or `!preset <name>` in chat). How exactly it works: to decide (which fields, who may use it, also on a schedule?). (S–M)
- [ ] **Light and dark mode**: follows the system setting, with a toggle in the footer that is remembered. (S)
- [ ] **Translations (Dutch first)**: in the future, the whole app and the bot's chat messages in more languages. Every text in one place per language; the streamer chooses the bot's language, each user the dashboard's. (L)
- [ ] **Bot moderator button** in the channel settings: shows whether the bot is a moderator in the channel, with one button to make it a moderator, or to remove that if it is one. Uses Twitch's moderators API (`POST` / `DELETE /moderation/moderators`), which needs the streamer's `channel:manage:moderators` permission (an extra one in [bot permissions](README.md#bot-permissions)). (S)
- [x] **Moderator access**: a streamer's mods can manage commands on the dashboard too. (M)
- [x] **Account in the header and footer** with profile pictures, and a hamburger menu. (M)
- [x] **Admins allow accounts on /admin**, instead of only in `.env`. (S)
- [ ] **Statistics**: most-used commands, chat activity per stream. (M)
- [ ] **Import and export** a channel's commands as a file. (S)

## Technical

- [x] **GitHub Actions**: run `npm test` automatically on every push. (S)
- [x] **Automatic database backups**. (S)
- [ ] **Version check**: `/admin` shows the running version and says when a newer version is on GitHub, with what changed. (S)

## Suggested order

1. Hosting: put it online
2. API keys
3. Stream Deck support
4. Alerts on stream (with channel point redemptions)
5. The rest of the small (S) ideas
