# usage-bar

**Wanna make your Claude experience better?**

**Know your limits before you hit them.** Usage, context, cost and much more, live, right above the prompt in Claude Code.

**Works in** the Claude desktop app, VS Code and the terminal.

<p align="center">
  <img src="docs/images/live.gif" width="848" alt="A new chat in VS Code: a first message is sent, and usage-bar fills in with the 5h usage, its reset, the pace, context, cost estimate, last turn and prompts">
</p>

<p align="center">
  <b>VS Code</b><br><br>
  <img src="docs/images/bar-git.png" width="848" alt="usage-bar above the prompt box in VS Code: 5h usage, its reset, time to the limit, context, cost estimate, last turn, prompts, and the git branch with its symbols">
</p>

<p align="center">
  <b>Desktop app</b><br><br>
  <img src="docs/images/desktop-wide.png" width="848" alt="usage-bar above the prompt box in the desktop app, with the ⚙ at its right end">
</p>

<p align="center">
  <b>Terminal</b>, with the Dev mode preset and an item clicked for its details<br><br>
  <img src="docs/images/terminal.png" width="848" alt="usage-bar in the terminal: context, lines changed, tool calls, running agents, MCP servers, last turn and cost estimate, with the details of the lines changed above the bar">
</p>

## Install

- **Local sessions only:** cloud sessions don't load your plugins, so the bar can't show there.
- **The 5-hour and 7-day limits need a Claude subscription.** With an API key they stay empty (`—`).
- **In the terminal the bar is off at first:** type `/config` and turn on **Show in the terminal too**.

**VS Code and terminal:** run this in a terminal, then open a new Claude Code session.

```bash
claude plugin install usage-bar --marketplace sudosamir/usage-bar
```

**Desktop app:** in the **Code** tab, open **Plugins → Add ▾ → Add marketplace**, enter `sudosamir/usage-bar` and press
**Sync**. Then open **Usage bar**, press **Add**, and start a new session.

<p align="center">
  <img src="docs/images/overview-limits.png" alt="Claude Code in VS Code with usage-bar above the prompt, showing the 5-hour and 7-day limits and the budget for each day, and its ⚙ pane open beside the chat, the chat blurred">
</p>

## What it shows

| On the bar | Meaning |
|---|---|
| **5h 38%** | How much of your 5-hour limit you have used |
| **↻ 2h 14m** | When that limit resets |
| **pace 54%** | Where this 5-hour window ends if you go on at your average rate so far: an estimate. `limit in 1h 20m` means you would hit the limit before it resets |
| **ctx 21%** | How full Claude's memory of this chat (the context window) is |
| **est. $4.20** | Estimated cost at API prices. Not a bill: on a subscription you pay your plan |
| **last 1m 12s** | How long Claude's last turn took |
| **12 prompts** | Prompts you sent in this session |
| **git main !?⇡** | Your git branch, then `!` changed, `?` new, `+` staged, `✘` deleted or `»` renamed files, `=` conflicts, `⇡` commits to push and `⇣` to pull (`⇕` both). Just the branch: none of these |

Green is fine, yellow starts at 60%, red at 80%. The context turns red shortly before Claude Code compacts the chat,
which can be well before 80%. **Click any item** to see its details.

**Click 5h** to see how your last five 5-hour windows went. The list starts empty and fills up while you use Claude Code;
usage on another device after Claude Code's last answer isn't in it.

**Watching your weekly limit?** Add the 7-day items. `budget 16%/day` is how much you can use each day until the limit
resets: what is left, shared out over the days left and rounded down. Green from 14% (an even seventh a day), yellow below
that, red below 7%. Click **7d** to see your last four weeks.

You can add more: 7-day limit and budget, tokens, model, effort, session time and name, Claude's working time, lines changed,
running agents, tool calls, MCP servers and a clock.

**Lines changed is not git:** it counts Claude's edits in this session, also once they are committed. The git symbols show
your whole working tree as it is now, whoever changed it.

## Make it yours

Press **⚙** at the end of the bar to add, remove or reorder items, or pick a ready-made preset. Your choice is saved.

**Save this bar** keeps the bar you made as a preset of your own, one click away. Save under the same name to update it.

<p align="center">
  <img src="docs/images/settings.gif" alt="The ⚙ pane in VS Code, with the bar under it: a click on ⚙ opens it, a look through the whole pane, the presets from Minimal to Everything, a reset to the default, and an item moved to the end and back to the top; the bar follows each click">
</p>

**Warnings** are on by default: a short message tells you when a limit reaches 80%, and shortly before Claude Code
compacts the chat. Turn them off in **⚙**.

**Sound** is off by default: turn it on in **⚙** for a soft chime with a warning and when a limit resets. Windows and Mac only.

Colors, number style and reset messages are in the settings:

- **Desktop app:** Plugins → Usage bar → Settings
- **VS Code and terminal:** run `claude` in a terminal and type `/config`

## Update

```bash
claude plugin marketplace update usage-bar
claude plugin update usage-bar@usage-bar
```

Then restart Claude Code. Your bar and settings are kept.

## Good to know

- **Needs Claude Code 2.1.337 or newer.** Check yours with `claude --version`; on an older one, totals can start from 0.
- **Your data:** it reads your session files on your own computer. Its code makes no network requests.
- **A dash (`—`)** means there is no number yet. Click it to see why.

## Development

The code is in `plugins/usage-bar/`: one TypeScript file, no dependencies.

```bash
claude plugin validate plugins/usage-bar
claude plugin test plugins/usage-bar
```

Found a bug or have an idea? [Tell me here](https://github.com/sudosamir/usage-bar/issues/new/choose). MIT license.
