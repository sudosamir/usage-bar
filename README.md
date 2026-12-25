# usage-bar

**Wanna make your Claude experience better?**

**Know your limits before you hit them.** Usage, context, cost and much more, live, right above the prompt.

**Works everywhere:** Claude desktop app, VS Code and terminal.

<p align="center">
  <img src="docs/images/live.gif" alt="A new chat in VS Code: a first message is sent, and usage-bar fills in with the 5h usage, its reset, the pace, context, cost estimate, last turn and prompts">
</p>

<p align="center">
  <b>VS Code</b><br><br>
  <img src="docs/images/bar.png" alt="usage-bar above the prompt box in VS Code: 5h usage, its reset, time to the limit, context, cost estimate, last turn and prompts">
</p>

<p align="center">
  <b>Desktop app</b><br><br>
  <img src="docs/images/desktop.png" alt="usage-bar above the prompt box in the desktop app, with the ⚙ at its right end">
</p>

<p align="center">
  <b>Terminal</b>, with the Dev mode preset and an item clicked for its details<br><br>
  <img src="docs/images/terminal.png" alt="usage-bar in the terminal: context, lines changed, tool calls, running agents, MCP servers, last turn and cost estimate, with the details of the lines changed above the bar">
</p>

## Install

**VS Code and terminal:** run this in a terminal, then open a new Claude Code session.

```bash
claude plugin install usage-bar --marketplace sudosamir/usage-bar
```

In the terminal the bar is off at first: type `/config` and turn on **Show in the terminal too**.

**Desktop app:** in the **Code** tab, open **Plugins → Add ▾ → Add marketplace**, enter `sudosamir/usage-bar` and press
**Sync**. Then open **Usage bar**, press **Add**, and start a new session.

<p align="center">
  <img src="docs/images/overview.png" alt="Claude Code in VS Code with usage-bar above the prompt and its ⚙ pane open beside the chat, the chat blurred">
</p>

## What it shows

| On the bar | Meaning |
|---|---|
| **5h 38%** | How much of your 5-hour limit you have used |
| **↻ 2h 14m** | When that limit resets |
| **pace 54%** | Where you will end up at your current speed. `limit in 1h 20m` means you hit the limit before it resets |
| **ctx 21%** | How full Claude's memory of this chat (the context window) is |
| **est. $4.20** | Estimated cost at API prices. Not a bill: on a subscription you pay your plan |
| **last 1m 12s** | How long Claude's last turn took |
| **12 prompts** | Prompts you sent in this session |
| **git main\*** | Your git branch. `*` means uncommitted changes |

Green is fine, yellow starts at 60%, red at 80%. The context turns red shortly before Claude Code compacts the chat,
which can be well before 80%. **Click any item** to see its details.

You can add more: 7-day limit, tokens, model, effort, session time and name, Claude's working time, lines changed,
running agents, tool calls, MCP servers and a clock.

## Make it yours

Press **⚙** at the end of the bar to add, remove or reorder items, or pick a ready-made preset. Your choice is saved.

<p align="center">
  <img src="docs/images/settings-desktop.png" width="520" alt="The ⚙ pane in the desktop app: the items on the bar with their current values, one selected to move it, the presets, the items to add, and the switches for warnings and sound">
</p>

<details>
<summary>See it in VS Code and the terminal</summary>

<p align="center">
  <b>VS Code</b>, with the Dev mode preset<br><br>
  <img src="docs/images/settings-vscode-091.png" width="520" alt="The ⚙ pane in VS Code: the Dev mode preset ticked, the items to add, and the switches for warnings and sound">
</p>

<p align="center">
  <b>Terminal</b><br><br>
  <img src="docs/images/pane-terminal.png" width="520" alt="The ⚙ pane in the terminal">
</p>

</details>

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
- **Private:** it reads your session files on your own computer and sends nothing anywhere.
- **A dash (`—`)** means there is no number yet. Click it to see why. With an API key, the 5-hour and 7-day limits stay
  empty, because only Claude subscriptions have them.
- **Local sessions only:** cloud sessions don't load your plugins, so the bar can't show there.

## Development

The code is in `plugins/usage-bar/`: one TypeScript file, no dependencies.

```bash
claude plugin validate plugins/usage-bar
claude plugin test plugins/usage-bar
```

Found a bug or have an idea? [Open an issue](https://github.com/sudosamir/usage-bar/issues). MIT license.
