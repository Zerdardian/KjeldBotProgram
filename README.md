# KjeldBotProgram

A Twitch chat bot built with Node.js, controlled through a web dashboard powered by Express.js.

![Tests](https://github.com/Zerdardian/KjeldBotProgram/actions/workflows/test.yml/badge.svg)

## Features

- **Twitch chat bot** for one or more channels, with a web dashboard to control it
- **Custom commands** with variables, cooldowns, permissions, timers and aliases (`!dc` for `!discord`)
- **Built-in commands** such as `!so`, `!uptime`, `!title` and `!game`, each one on/off per channel
- **Counters and quotes**
- **Moderation filters** for links, words, caps and emotes, with punishment ladders for repeat offenders
- **Twitch events**: chat messages on follows, subs, raids and bits; a Discord post when the stream starts
- **Moderators**: the streamer chooses who may edit what on the dashboard
- **Admin page**: allowed accounts and automatic database backups

See [IDEAS.md](IDEAS.md) for what is planned next.

## Requirements

- [Node.js](https://nodejs.org/) 22 or newer
- A Twitch account for the bot

## Getting started

```bash
git clone https://github.com/Zerdardian/KjeldBotProgram.git
cd KjeldBotProgram
npm install
```

## Twitch login setup

The dashboard uses "Log in with Twitch". This needs a Twitch app, created once:

1. Go to https://dev.twitch.tv/console/apps and click **Register Your Application**.
2. Name: anything (for example `KjeldBot Dashboard`).
   OAuth Redirect URL: `http://localhost:3000/auth/twitch/callback`.
   Category: `Website Integration`. Client type: `Confidential`.
3. Copy `.env.example` to `.env`.
4. Put the app's **Client ID** in `TWITCH_CLIENT_ID`, click **New Secret** and put it in `TWITCH_CLIENT_SECRET`.
5. Fill `SESSION_SECRET` and `TOKEN_ENCRYPTION_KEY` each with their own random string:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
6. Put your own Twitch name in `BOT_ADMINS`. Admins can log in and manage the bot itself.
7. Optional: put the Twitch names of streamers who may use the bot in
   `DASHBOARD_ALLOWED_USERS` (separate names with commas). You can also add them later
   on `/admin`, under **Allowed accounts**, without restarting. Only admins, these
   accounts, and the [moderators](#moderators) they pick can log in. Admins can only be
   set in `.env`.

Restart the server after changing `.env`.

## Pages

| Page | What is there |
| --- | --- |
| `/` | main page for everyone: what KjeldBot can do, how it works, and a log in or "go to your dashboard" button |
| `/<your name>/` | your dashboard while you stream: live or offline, viewers, game and title; the bot and its warnings; totals; counters with -1/+1; recent follows, subs and raids; moderation; the last chat messages |
| `/<your name>/settings` | add or remove the bot, Shared Chat, time zone, and the [bot permissions](#bot-permissions) |
| `/<your name>/commands` | your channel's custom commands (read-only for everyone else) |
| `/<your name>/counters` | your counters, like `!deaths` |
| `/<your name>/quotes` | your quotes (read-only for everyone else) |
| `/<your name>/moderation` | the moderation filters at a glance (on/off, main settings), and what the bot did |
| `/<your name>/moderation/<filter>` | one filter's settings, punishments and lists (`links`, `caps`, `words`, `emotes`), and what it did |
| `/<your name>/chat` | recent chat in your channel, and saying something as the bot |
| `/<your name>/events` | what the bot says on follows, subs, raids and bits, and the Discord post when you go live |
| `/<your name>/moderators` | who may help manage your channel, and what each of them may do |
| `/<your name>/profile` | your Twitch profile |
| `/admin` | bot admins only: bot account, start/stop, all channels, who may log in |

**Header and footer:** logged in, the top right shows your Twitch profile picture and name
(a link to your profile) with **Log out**; the footer shows your account again, with Profile
and Log out. On a channel you help manage, the top right has **Exit** (back to your own
dashboard) instead, and the footer shows that streamer's picture and name, what you may do
there, and Log out. Logged out, both have a **Log in with Twitch** button. Profile pictures
are saved at login: someone who logged in before v0.6.0 shows their initials until they
log in again.

Pages under `/<your name>/` are only visible to you and your [moderators](#moderators)
(as far as you allowed them), except the commands list: viewers see that one read-only
(the bot links to it with `!commands`).

## Styling

The look of the site comes from three files in `src/public/css/`:

| File | What is in it | Change it? |
| --- | --- | --- |
| `theme.css` | every color, font, size, spacing and corner radius, as variables; a dark version for dark mode | **yes: start here** |
| `base.css` | page layout, text, focus outlines, accessibility helpers | rarely |
| `components.css` | menu, cards, buttons, forms, tables, status labels, notices | when you want a building block to look different |

Change a variable in `theme.css` (for example `--color-primary`) and the whole site follows.
Your own extra rules can go at the bottom of `theme.css`. The pages are in
`src/views/pages/`, the shared header and footer in `src/views/layout.html`.

Useful classes: `card` (a block on a surface), `button` with `button--secondary`,
`button--danger` or `button--small`, `table`, `status` (colored by its `data-status`),
`muted` (grey small print), `visually-hidden` (only for screen readers).

## Bot setup

KjeldBot is one Twitch account that chats in every channel it has been added to. It runs
inside the dashboard server.

**Once, as admin:**

1. Log in to the dashboard and go to **Admin** (`/admin`). Click **Connect bot account**.
2. On Twitch, log in as the bot's account (use "Not you?" to switch from your own account).
   Twitch asks to allow reading and sending chat messages, chatting as a chat bot, reading
   followers, and deleting messages and timeouts (in channels where it is a moderator).

The bot then starts by itself. Admins can stop and start it, and see every channel it is in.

> Connected the bot account before v0.5.0? Click **Connect bot account** once more: the
> Shared Chat setting needs the new "chat as a chat bot" permission (`user:bot`).
>
> Connected it before the [moderation filters](#moderation-filters) existed? Connect it
> once more too, so the bot can delete messages and give timeouts itself.
> Until then it uses the streamers' own permission, when they gave it.

**Every streamer:**

1. Log in to the dashboard with your own Twitch account. The first time, Twitch then asks
   a second time, for the [bot permissions](#bot-permissions).
2. Go to **Settings** and click **Add the bot to my channel**. You can only add it to your
   own channel.
3. Recommended: type `/mod <botname>` in your chat, so the bot can always chat (and the
   Shared Chat setting below works).
4. Type `!ping` in your chat: the bot answers `Pong!`.

### Shared Chat

When streamers share their chat, Twitch normally shows the bot's replies in every channel
of the session. In **Settings**, **Only show the bot's replies in my own chat** (on by
default) keeps them in your chat only, and makes the bot ignore commands typed in your
partners' chats.

How: the bot then sends as a *chat bot* (with the app's own token), which Twitch lets
keep a message in one channel. Twitch only allows that when the bot account has the
`user:bot` permission and the bot is a moderator in your channel. If Twitch refuses, the
bot still answers the normal way (in every shared channel) and your dashboard shows a
warning; it tries again after 10 minutes. Messages sent as a chat bot get Twitch's
"Chat Bot" badge.

### Bot permissions

Some things Twitch only shows to the streamer (or a moderator). When someone with their
own channel logs in, the dashboard sends them to Twitch once more to allow these, with
their own account:

| Permission | Twitch scope | Used for |
| --- | --- | --- |
| Followers | `moderator:read:followers` | follow messages without making the bot a moderator, `{followage}` |
| Subscribers | `channel:read:subscriptions` | `{subs}`, `{subtier}` |
| Chatters | `moderator:read:chatters` | `{chatters}`, `{randomchatter}` |
| Goals | `channel:read:goals` | `{goal}` |
| Hype train | `channel:read:hype_train` | `{hypetrain}` |
| Bits leaderboard | `bits:read` | `{topbits}` |
| Delete messages | `moderator:manage:chat_messages` | [moderation filters](#moderation-filters), when the bot is no moderator |
| Timeouts | `moderator:manage:banned_users` | timeouts and bans of the [moderation filters](#moderation-filters), when the bot is no moderator |

- Asked again at login only when some are missing. Saying no keeps you logged in; the
  variables that need them then say `unknown`.
- Dashboard moderators (without a channel of their own here) are never asked.
- The **Bot permissions** card in Settings shows what was given, can ask for what is
  missing, and **Take permissions back** (also possible on Twitch: Settings, Connections).
- The tokens are stored encrypted (table `streamer_tokens`), like the bot account's.
- The update that added these logged everyone out once, so every streamer gets asked.

The **Time zone** card in Settings sets your time zone (like `Europe/Amsterdam`) for
`{time}`, `{date}`, `{countdown}` and `{schedule}`. Empty: the server's time zone.

## Moderators

A streamer can let other people help manage their channel on the dashboard. On
**Moderators** (`/<your name>/moderators`), add their Twitch name and tick what they may do:

| Permission | What they can do in your channel |
| --- | --- |
| Commands (on by default) | add, change, turn on/off and remove commands, and their settings |
| Regulars | add and remove regulars |
| Counters | add, change and remove counters |
| Quotes | add, change and remove quotes |
| Moderation | the moderation filters, and what the bot did |
| Chat | read your recent chat and send messages as the bot |
| Bot settings | the Shared Chat setting, and removing the bot from your channel |

Only the streamer can add the bot to their channel and manage the moderator list.
Changes count right away, also for a moderator who is logged in.

- Moderators can log in even when they are not in `DASHBOARD_ALLOWED_USERS`. Then they
  have no channel of their own: their dashboard only lists the channels they help manage.
  Someone in `DASHBOARD_ALLOWED_USERS` sees those channels below their own dashboard.
- On a channel they help manage, a bar at the top shows whose channel it is, with links
  to the pages they may open (`/<streamer>/`, `/<streamer>/commands`, `/<streamer>/chat`).
- Dashboard moderators are separate from Twitch moderators: being a mod in Twitch chat
  gives no dashboard access (Twitch mods can still use `!command` and `!regular` in chat).
- A moderator is added by name. The first time they log in, their Twitch account id is
  saved: from then on they keep access after a rename, and someone who later takes their
  old name does not get it.

## Custom commands

Every channel has its own commands. Manage them on the **Commands** page
(`/<your name>/commands`), or in Twitch chat as the broadcaster or a moderator:

| In chat | Does |
| --- | --- |
| `!command add <name> <text>` | adds `!name` |
| `!command edit <name> <text>` | changes the text |
| `!command disable <name>` / `enable <name>` | turns it off / on |
| `!command remove <name>` | deletes it (and its aliases) |
| `!command alias <alias> <name>` | makes `!alias` do the same as `!name` (also for built-ins) |
| `!command unalias <alias>` | removes an alias |
| `!regular add <name>` / `remove <name>` | adds or removes a regular (see below) |

Names are letters, numbers and `_`; the `!` is not part of the name, and the names of
built-in commands (below) cannot be used.

### Aliases

An alias is another name for a command: with alias `dc` for `!discord`, typing `!dc` does
exactly what `!discord` does, with the same text, cooldown, who can use it and use count.
Built-in commands can have aliases too (`!up` for `!uptime`). Set them on a command's page
(**Aliases**, at most 10 per command) or in chat with `!command alias dc discord` and
`!command unalias dc`. An alias cannot have the name of a command, a built-in, a counter or
another alias. The commands lists show them under the name ("also !dc"). Removing a
command removes its aliases.

### Built-in commands

These come with the bot. Their texts are fixed, and they cannot be added, renamed or
removed (not on the site, and not with `!command`). Like custom commands, each has its
own page (`/<your name>/commands/uptime`, or **Edit** on the Commands page) where you
can turn it on or off and change its settings:

| Command | Does | Default who | Default cooldown | Can change |
| --- | --- | --- | --- | --- |
| `!ping` | answers `Pong!` | everyone | 0 | on/off, cooldown, who, keywords |
| `!commands` | links to your commands page | everyone | 5 s | on/off, cooldown, who, keywords |
| `!uptime` | how long you have been live, or that you are offline | everyone | 5 s | on/off, cooldown, who, keywords |
| `!game` | the category you are streaming in | everyone | 5 s | on/off, cooldown, who, keywords |
| `!title` | your stream title | everyone | 5 s | on/off, cooldown, who, keywords |
| `!followage [name]` | how long you (or name) follow the channel | everyone | 5 s | on/off, cooldown, who, keywords |
| `!so <name>` | shoutout: "Go check out X at twitch.tv/x! They were last playing Y." | moderators | 5 s | on/off, cooldown, who |
| `!quote [number or word]` | a random quote, a numbered one, or one with that word ([quotes](#counters-and-quotes)) | everyone | 5 s | on/off, cooldown, who |
| `!permit <name>` | lets one viewer post links for 60 seconds ([links filter](#moderation-filters)) | moderators | 0 | on/off, who |
| `!command ...` | manage custom commands from chat (see above) | moderators | 0 | on/off only |
| `!regular ...` | manage regulars from chat (see below) | moderators | 0 | on/off only |

`!so` has no keywords because it needs a name after it. `!command` and `!regular` are
always for you and your Twitch moderators only: otherwise viewers could change your
commands. Dashboard moderators with the Commands permission can change the built-ins'
settings too.

`!uptime`, `!game`, `!title`, `!followage` and `!so` ask Twitch with the bot account's
token. `!followage` also needs the streamer's Followers permission, or the bot to be a
moderator in your channel. If you turn a
built-in off, an older custom command with the same name (made before that built-in
existed) is used instead.

**Variables** in the text are filled in when the command is used:

| Variable | Becomes |
| --- | --- |
| `{user}` | whoever used the command |
| `{touser}` | the name after the command (`!hug @Kjeld` gives `Kjeld`), or else whoever used it |
| `{1}` ... `{9}` | the first, second, ... word after the command, as typed (empty if missing) |
| `{args}` | everything after the command |
| `{channel}` | the streamer's name |
| `{count}` | how often the command was used |
| `{random}` | a number from 1 to 100; `{random:1-6}` from 1 to 6; `{random:heads\|tails}` one of the choices |
| `{time}`, `{date}` | now, in your time zone (`21:00`, `17 December 2026`) |
| `{countdown:2026-12-31 20:00}` | how long until then (`3 days 4 hours`), or `it already started` |
| `{subage}` | how long whoever used it is subscribed (`14 months`, from their sub badge), or `not subscribed` |
| `{uptime}` | how long the stream has been live (`2 hours 5 minutes`), or `offline` |
| `{viewers}` | viewers right now, or `offline` |
| `{game}` | the game (category) set on Twitch; `{game:name}` another channel's, `{game:{1}}` the channel named after the command |
| `{title}` | the stream title |
| `{followers}` | how many follow the channel |
| `{followage}` | how long whoever used it follows the channel (`1 year 2 months`), or `not following` |
| `{accountage}` | how old the Twitch account of whoever used it is |
| `{schedule}` | the next stream on your Twitch schedule, or `nothing planned` |
| `{lastclip}`, `{lastvod}` | a link to the newest clip (last 30 days) or the last broadcast |
| `{lastfollower}`, `{lastsub}`, `{lastraider}` | the newest one the bot saw since it started, or `nobody yet` |
| `{counter:deaths}` | the value of a [counter](#counters-and-quotes); `{countup:deaths}` adds 1 first |
| `{quote}` | a random [quote](#counters-and-quotes) |
| `{subs}` | how many subscribers the channel has (Subscribers permission) |
| `{subtier}` | the sub tier of whoever used it, or `not subscribed` (Subscribers permission) |
| `{chatters}`, `{randomchatter}` | how many are in chat, or a random one of them (Chatters permission) |
| `{goal}` | your creator goal, like `45/50 subs (New emote)` (Goals permission) |
| `{hypetrain}` | the hype train, like `level 2 (60%)` (Hype train permission) |
| `{topbits}` | the top 3 cheerers of all time (Bits leaderboard permission) |

The variables that ask Twitch keep the answers for 30 seconds. If Twitch does not answer,
or a [bot permission](#bot-permissions) is missing, they become `unknown`. Unknown
`{words}` stay as they are. Words typed after a command lose their `{` and `}`, so
viewers cannot add variables to the bot's answer.

`!followage` and `{followage}` need the streamer's Followers permission, or the bot to be
a **moderator** in the channel (Twitch only shows followers to moderators) with a bot
account connected with v0.6.0 or later.

> Connected the bot account before v0.6.0? Click **Connect bot account** on `/admin`
> once more: `!followage` needs the new "read followers" permission
> (`moderator:read:followers`).

**More settings per command:** click **Edit** on the Commands page, or go to
`/<your name>/commands/<name>` (without `!`, e.g. `/yourname/commands/discord`):

| Setting | What it does |
| --- | --- |
| Text | what the bot says |
| On | off: the bot ignores the command, but keeps it |
| Cooldown | seconds before it answers again in your chat (default 5, 0 = none, at most 3600) |
| Who can use it | everyone, or only some of: subscribers, regulars, VIPs, moderators. You (the streamer) can always use your own commands; no group ticked = only you |
| Keywords | words that also trigger it without `!`, as whole words: `discord` answers "what is your Discord?" too (at most 10) |
| Timer | the bot also posts it on its own (see below) |

**Timers:** a custom command can be posted by the bot on its own, for example
"Follow on Twitter!". Turn it on under **Timer** on the command's page and pick:

- **Every ... minutes** (1 to 1440).
- **After at least ... chat messages** since its last post (default 5, 0 = also in a
  quiet chat). This keeps it from spamming an empty chat.
- **Only while the stream is live** (on by default).

It posts once both the minutes and the messages are reached. With several timers, the
bot posts at most one per 30 seconds per channel, the longest waiting first. Only
messages in your own chat count, not the bot's own. In a timer post `{user}` is your own
name and `{count}` does not go up. After a restart of the bot every timer waits its full
time again. On the Commands page a command with a timer shows "every X min".

**Regulars** are viewers you mark yourself (Twitch has no such group). Add them at the
bottom of the Commands page, or let a moderator use `!regular add <name>` in chat. They
are saved by Twitch name: if a regular renames their account, add them again.

`!commands` posts a link to `/<channel>/commands`. There, everyone (no login needed) sees
a read-only list of the channel's commands that are on; only the channel owner, logged
in, gets the editor. The link uses `PUBLIC_URL` from `.env` (default
`http://localhost:3000`, which only works on your own computer: set it once the site is
online).

## Counters and quotes

**Counters** (`/<your name>/counters`) count things on stream, like deaths. A counter
answers to its own name in chat; for a counter called `deaths`:

| In chat | What happens |
| --- | --- |
| `!deaths` | shows it with the counter's text (default `Deaths: {value}`; at most once per 5 seconds) |
| `!deaths +1`, `-1`, `+5`, `+` | adds or takes away (`+` alone is +1) |
| `!deaths =10`, `!deaths reset` | sets it, or back to 0 |

- Changing it in chat is for moderators by default, and always for you; on the page,
  **Edit** changes who (VIPs, subscribers, regulars), the text and the value. The page also
  has -1 and +1 buttons.
- In the text, `{value}` is the number and `{name}` the counter's name; the other
  variables work too.
- `{counter:deaths}` shows it in any command text, `{countup:deaths}` adds 1 first. A
  command `!died` with "RIP! Death number {countup:deaths}" counts every time it is used
  (and works in [timers](#custom-commands) too).
- A counter cannot have the name of a command (or the other way around).

**Quotes** (`/<your name>/quotes`) are numbered per channel, with the game and the date:
`#12: "I meant to do that." [Minecraft, 3 March 2026]`.

| In chat | What happens |
| --- | --- |
| `!quote` | a random quote |
| `!quote 12` | quote #12 |
| `!quote castle` | a random quote with "castle" in it |
| `!quote add <text>` | moderators: adds one, with the game you are playing now |
| `!quote edit <number> <text>`, `!quote remove <number>` | moderators |

- Numbers stay the same when a quote is removed; a new quote gets the highest number + 1.
- Changing quotes in chat skips the cooldown of `!quote`.
- Viewers see a read-only list on `/<your name>/quotes`, linked from the commands list.
- `{quote}` in a command text gives a random quote.

Dashboard moderators need the **Counters** or **Quotes** permission for these pages.
Moderators who already had the Commands permission got both.

## Moderation filters

On **Moderation** (`/<your name>/moderation`) you see every filter at a glance: on or
off, its main settings and punishments, and a **Settings** button to its own page
(`/<your name>/moderation/links`, `.../caps`, `.../words`, `.../emotes`). All filters are
off until you turn them on.

| Filter | Catches | Own settings |
| --- | --- | --- |
| Links | links to websites (`youtube.com/...`, `https://...`, `www....`) | allowed sites (with their subdomains; default `clips.twitch.tv`), punishments for **other links**, and **link lists**. `!permit <name>` lets one viewer post links for 60 seconds |
| Capital letters | messages that are mostly capitals (emotes do not count) | from how many letters (default 15), from what percentage (default 70), punishments |
| Banned words | words or phrases, as whole words, any case | **word lists** (at most 200 words each) |
| Emote spam | too many emotes in one message | the maximum (default 15), punishments |

### Punishments

Every rule has a **punishment ladder**: what someone gets the 1st time, the 2nd time, and
so on (up to 10 steps). After the last step, the last one repeats. A step is one of:

- **Warning**: the message is deleted and the bot says the rule's message.
- **Timeout** for a number of seconds (up to 14 days), and the message is deleted.
- **Ban** (permanent, until someone unbans them), and the message is deleted.

The default is a warning, then a 1 minute timeout. Each rule also has its own message:
`{user}` is the chatter, `{punishment}` what they get ("a warning", "a 10 minute
timeout", "a ban"); empty = the bot says nothing.

**Repeat offenders:** offences are counted per chatter per rule (so per list), and saved
in the database: a restart of the bot does not forget them. **Forget offences after**
(per filter, in minutes, hours or days; default a week, at most a year) is how long someone must stay out of
trouble to start at the first punishment again.

### Lists

Links and banned words have **lists**, each with its own name, sites or words, message
and punishments. For example:

- Banned words "Mild" (warning, 1 minute, 10 minutes) and "Severe" (a day, then a ban).
- Link list "Blocked sites" (scams, IP grabbers, shock sites) with a ban right away.

The first list with a match counts; a site on a link list is caught even if it is also
allowed, and link lists come before "other links". A list can be **strict**: it then
also catches VIPs, subscribers, regulars and viewers with `!permit`, and it works while
the filter itself is off. You and your moderators are never checked, not even by strict
lists.

Settings saved before v0.8.0 are moved over by themselves: the old timeout becomes
"warning, then that timeout", the banned words become one list, and the blocked sites a
strict link list.

### More

- A caught message is not answered as a command.
- Per filter you can skip VIPs, subscribers or regulars.
- Messages typed in a Shared Chat partner's channel are not checked.
- **What the bot did** lists the last 50 actions since the bot started, with which time
  it was ("2nd time: 10 minute timeout"); on a filter's page only that filter's.

**Permission:** Twitch only lets a moderator delete messages and give timeouts. The bot
does it itself when it is a moderator in your channel (`/mod <botname>`) and the bot
account was connected with these permissions. Otherwise it uses your own login, if you
allowed "Delete messages" and "Timeouts" ([bot permissions](#bot-permissions)). Then
Twitch shows you as the one who did it. With neither, the page shows a warning, and the
bot only says the message.

## Twitch events

On **Events** (`/<your name>/events`) you choose what the bot says in chat when something
happens in your channel, per event:

| Event | On by default | Variables (besides `{channel}` and `{random}`) |
| --- | --- | --- |
| Follow | no (follow bots can flood a chat) | `{user}` |
| New sub | yes | `{user}`, `{tier}` (Tier 1/2/3 or Prime) |
| Resub | yes | `{user}`, `{months}`, `{streak}`, `{tier}`, `{message}` (what they wrote) |
| Gifted sub | yes | `{user}`, `{recipient}`, `{tier}`, `{total}` (gifts by them so far) |
| Gifted subs to the community | yes | `{user}`, `{count}`, `{tier}`, `{total}` |
| Raid | yes | `{user}`, `{viewers}`; optionally only from a number of viewers |
| Bits | yes | `{user}`, `{bits}`, `{message}`; optionally only from a number of bits |
| Stream started (Discord) | no | `{title}`, `{game}`, `{link}` |

- A community gift gets one message, not one per gifted sub. Anonymous gifts say
  "An anonymous gifter".
- During Shared Chat, events in the partner channels are ignored.
- At most one follow message per 5 seconds, so a follow bot attack does not make the bot spam.
- **Stream started** posts to a Discord channel through a webhook (in Discord: Server
  Settings, Integrations, Webhooks, New Webhook, Copy Webhook URL). The address is stored
  encrypted and never shown again. `@everyone` in the text pings everyone. Twitch may say
  "online" twice: the bot posts once per 10 minutes at most.
- **Send test** runs a made-up event through the same steps as a real one.
- Follows: Twitch only sends them to a **moderator** of the channel (with a bot account
  connected with the "read followers" permission, see `!followage`). Not a moderator? With
  the streamer's Followers [permission](#bot-permissions) the bot checks for new followers
  every 20 seconds instead, so a follow message can come up to 20 seconds later. With
  neither, the dashboard shows a warning; all other events still work.

The other events use the bot account's own token (`channel.chat.notification`,
`channel.follow`, `stream.online`, and the `cheer` of chat messages). Every event goes through `src/bot/channelEvents.js`, which also emits it
(`emitter.on('event', ...)`), so on-stream alerts can be built on top later (see IDEAS.md).

## Database

Everything is saved in one SQLite database: `data/kjeldbot.db` (ignored by git). Tables:
`channels` (where the bot is), `commands` (custom commands), `builtin_commands` (your
settings for the built-ins), `regulars`, `moderators` (dashboard moderators and their
permissions), `allowed_users` (accounts allowed on `/admin`), `streamer_tokens`
(streamers' own [bot permissions](#bot-permissions), encrypted), `counters`, `quotes`, `moderation_filters`, `bot_account` (the bot's
Twitch tokens) and `sessions` (dashboard logins, so a restart does not log you out).

The bot's tokens are encrypted (AES-256-GCM) with `TOKEN_ENCRYPTION_KEY` from `.env`, so
the database file alone is not enough to use them. Keep that key: if it is lost or
changed, an admin must connect the bot account again (nothing else is lost).

The database is created and updated automatically when the server starts, by the
numbered steps in `src/db/migrations.js`. To change the database, add a new step at the
end of that list; never change a step that was already released.

### Backups

While the server runs, it backs up the database by itself: every 24 hours (and shortly
after starting, if the last backup is older than that) it writes a complete copy to
`data/backups/kjeldbot-YYYY-MM-DD-HHMMSS.db` (UTC time) and keeps the newest 14. Admins
see the backups on `/admin` and can make one at any time with **Back up now**. Settings in
`.env`:

| Setting | Default | Meaning |
| --- | --- | --- |
| `BACKUP_EVERY_HOURS` | `24` | Hours between automatic backups; `0` turns them off. |
| `BACKUP_KEEP` | `14` | How many backups to keep; older ones are deleted. |
| `BACKUP_DIR` | `data/backups` | Folder for the backups (another disk is safer). |

A backup holds everything, also the encrypted tokens and logins: keep the folder private.
Keep a copy of `.env` too (somewhere safe): without `TOKEN_ENCRYPTION_KEY` the saved
tokens in a backup cannot be read.

To restore a backup:

1. Stop the server.
2. Copy the backup over `data/kjeldbot.db`.
3. Delete `data/kjeldbot.db-wal` and `data/kjeldbot.db-shm` if they are there.
4. Start the server again. An older backup is updated to the current version automatically.

## Running

```bash
npm start      # run the dashboard on http://localhost:3000
npm run dev    # same, but restarts on file changes and refreshes the browser
npm test       # run the automated tests
```

Stop the server with Ctrl+C: it leaves Twitch chat, finishes open requests and closes the
database properly.

## Tests

`npm test` runs every `test/*.test.js` file with Node's built-in test runner. Each file
runs on its own fresh in-memory database, with fake users and a fake Twitch, so tests
never touch `data/`, `.env` or the real Twitch. Run them before every commit.

The current version is shown at the bottom of the dashboard. It comes from `version` in `package.json`.

## API

The dashboard has a JSON API under `/api` (code in `src/api.js`). Errors are JSON too, for example `{"error":"Not logged in"}`.

| Endpoint | Login needed | Returns |
| --- | --- | --- |
| `GET /api/status` | no | dashboard version, uptime and bot state |
| `GET /api/me` | yes | the Twitch account you are logged in with, and the channels you moderate |
| `GET /api/dashboard` | yes | everything for the dashboard this user may see: `bot`, `stream`, `totals`, and `counters`, `events`, `moderation`, `chat` (null without the permission) |
| `GET /api/bot` | yes | bot status, and the bot in the channel (admins: all channels; the streamer: `streamerPermissions`) |
| `POST /api/bot/channel` | streamer | adds the bot to your own channel |
| `PUT /api/bot/channel` | Bot settings | settings for the channel: any of `{ "sharedChatOwnOnly": true }` (or `false`) and `{ "timezone": "Europe/Amsterdam" }` (`""` = the server's) |
| `DELETE /api/bot/channel` | Bot settings | removes the bot from the channel |
| `POST /api/bot/say` | Chat | sends `{"message": "..."}` as the bot in the channel |
| `GET /api/commands` | Commands | the custom commands of the channel |
| `POST /api/commands` | Commands | adds `{"name": "discord", "response": "..."}` |
| `GET /api/commands/<name>` | Commands | one command, with all its settings |
| `PUT /api/commands/<name>` | Commands | changes any of `response`, `enabled`, `cooldown` (seconds), `allowed` (e.g. `["everyone"]` or `["moderator","vip"]`), `keywords` (list), `timer` (`{"minutes": 15, "messages": 5, "liveOnly": true}`, minutes 0 = off) |
| `DELETE /api/commands/<name>` | Commands | removes a command |
| `GET /api/builtins` | Commands | the built-in commands, with the channel's settings |
| `GET /api/builtins/<name>` | Commands | one built-in, with its settings and which ones it has (`editable`) |
| `PUT /api/builtins/<name>` | Commands | changes any of `enabled`, `cooldown`, `allowed`, `keywords` it has (the text cannot change) |
| `GET /api/regulars` | Regulars | the regulars of the channel |
| `POST /api/regulars` | Regulars | adds `{"login": "someviewer"}` |
| `DELETE /api/regulars/<name>` | Regulars | removes a regular |
| `GET /api/counters` | Counters | the counters of the channel |
| `POST /api/counters` | Counters | adds `{"name": "deaths", "value": 0, "response": "Deaths: {value}"}` (value and response optional) |
| `PUT /api/counters/<name>` | Counters | changes any of `value`, `response`, `allowed` (who may change it in chat, e.g. `["moderator","vip"]`) |
| `POST /api/counters/<name>/add` | Counters | adds `{"amount": 1}` (or -1, 5, ...) |
| `DELETE /api/counters/<name>` | Counters | removes a counter |
| `GET /api/quotes` | Quotes | the quotes of the channel |
| `POST /api/quotes` | Quotes | adds `{"text": "...", "game": "Minecraft"}` (game optional) |
| `PUT /api/quotes/<number>` | Quotes | changes any of `text`, `game` |
| `DELETE /api/quotes/<number>` | Quotes | removes a quote |
| `GET /api/moderation` | Moderation | the filters, what the bot did (`recent`), a `problem` if deleting failed, and `streamerAllowed` |
| `PUT /api/moderation/<filter>` | Moderation | changes a filter (`links`, `caps`, `words`, `emotes`): any of `enabled`, `exempt` (`["vip","subscriber","regular"]`), `forgetAfter` (minutes); `caps`/`emotes`: `punishments`, `message`, `minLength`, `percent` / `max`; `links`: `allowedDomains`, `other` (`{punishments, message}`), `lists`; `words`: `lists`. A list: `{id?, name, domains or words, strict, punishments, message}`; punishments: `[{"action":"warn"}, {"action":"timeout","seconds":600}, {"action":"ban"}]` |
| `GET /api/events` | Bot settings | the event settings of the channel, and its recent events |
| `PUT /api/events/<type>` | Bot settings | changes any of `enabled`, `message`, `minAmount`, `discordWebhook` (`online` only; `""` removes it) |
| `POST /api/events/<type>/test` | Bot settings | answers a made-up event: `{"said": ...}`, `{"posted": ...}` or `{"skipped": reason}` |
| `GET /api/moderators` | streamer | your dashboard moderators, and the possible permissions |
| `POST /api/moderators` | streamer | adds `{"login": "somemod", "permissions": ["commands"]}` |
| `PUT /api/moderators/<name>` | streamer | changes `{"permissions": [...]}` |
| `DELETE /api/moderators/<name>` | streamer | removes a moderator |
| `POST /api/bot/start` | admin | turns the bot on |
| `POST /api/bot/stop` | admin | turns the bot off in every channel |
| `GET /api/admin/allowed` | admin | everyone who may log in, with `source`: `admin` / `env` (from `.env`) or `site` |
| `POST /api/admin/allowed` | admin | allows `{"login": "somestreamer"}` to log in and add the bot |
| `DELETE /api/admin/allowed/<name>` | admin | takes an account added on `/admin` off the list (`.env` ones: change `.env`) |
| `GET /api/admin/backups` | admin | the backup settings and the saved backups, newest first |
| `POST /api/admin/backups` | admin | makes a backup now |

**Which channel:** endpoints work on your own channel. Add `?channel=<name>` to use a
channel you help manage as a moderator (for example `GET /api/commands?channel=kjeld`).
"Streamer" means your own channel only; Commands, Regulars, Chat and Bot settings are
the [moderator permissions](#moderators) (the streamer has all of them).

## License

MIT, see [LICENSE](LICENSE).
