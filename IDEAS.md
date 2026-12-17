# Idea list

Ideas for KjeldBot after v0.5.0. Tick an idea off (`[x]`) when it is done, and add new ones
where they fit.

Size is a rough guess: **S** is about an hour, **M** an evening, **L** several sessions.

## Quick wins

- [ ] **Update the README intro**: it still says "Early stage" and lists features as planned that are already built. (S)
- [ ] **More variables in command text**: `{touser}` (the name after the command), `{random:1-100}`, `{uptime}`, `{game}`, `{title}`. (S–M)
- [ ] **Built-in commands**: `!uptime`, `!game`, `!title`, `!followage`. (M)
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

- [ ] **Messages on follow, sub, raid or bits** ("Thanks for the raid, X!"). (M–L)
- [ ] **"Stream started" notification** to Discord through a webhook. (M)

## Dashboard

- [ ] **Moderator access**: a streamer's mods can manage commands on the dashboard too. (M)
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
