# Idea list

Ideas for KjeldBot after v0.5.0. Tick an idea off (`[x]`) when it is done, and add new ones
where they fit.

Size is a rough guess: **S** is about an hour, **M** an evening, **L** several sessions.

## Quick wins

- [ ] **Update the README intro**: it still says "Early stage" and lists features as planned that are already built. (S)
- [x] **More variables in command text**: `{touser}` (the name after the command), `{random:1-100}`, `{uptime}`, `{game}`, `{title}`. (S–M)
- [x] **Built-in commands**: `!uptime`, `!game`, `!title`, `!followage`. (M)
- [ ] **Command aliases**: `!dc` does the same as `!discord`. (S)

## Chat features

- [ ] **Timers**: post a message every X minutes, but only when chat is active (socials, Discord link). (M)
- [ ] **Counters**: `!deaths+` adds one, `!deaths` shows the count. (S–M)
- [ ] **Quotes**: `!quote add …`, `!quote 12`, `!quote` for a random one. (M)
- [ ] **Shoutout**: `!so <name>` says "Check out X, last seen playing Y". (M)
- [ ] **Giveaways**: viewers type `!join`, the dashboard picks a winner. (M)
- [ ] **Points system**: viewers earn points by watching. (L)

## Moderation

- [ ] **Link protection**, with `!permit <name>` to allow one link. (M)
- [ ] **Filters**: banned words list, too many capitals, spam. (M)
- [ ] **Log of bot actions**: what the bot deleted or timed out, and why. (M)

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

## Dashboard

- [x] **Moderator access**: a streamer's mods can manage commands on the dashboard too. (M)
- [ ] **Statistics**: most-used commands, chat activity per stream. (M)
- [ ] **Import and export** a channel's commands as a file. (S)

## Technical

- [ ] **GitHub Actions**: run `npm test` automatically on every push. (S)
- [ ] **Put it online** (a VPS or hosting service), so the bot also runs when your PC is off. (M–L)
- [ ] **Automatic database backups**. (S)

## Suggested order

1. README intro update and GitHub Actions
2. Timers and counters
3. Link protection
4. Putting the bot online
