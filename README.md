# usage-bar

A Claude Code mod that puts your usage at a glance above the prompt, in VS Code, the desktop app's Code tab and the
terminal: one row with your context, 5-hour and 7-day limits (with reset countdowns and a pace forecast), cost estimate,
git branch, model and more. You pick the items and their order; click any of them for details.

In VS Code:

![usage-bar in VS Code: 5h usage, its reset, pace, context, cost estimate, last turn, prompts and git branch](docs/images/bar.png)

In the desktop app:

![usage-bar above the prompt box in the desktop app, with the ⚙ at its right end](docs/images/desktop.png)

## What it shows

By default the bar shows the items without *(off until added)*; add the others in its ⚙ pane.

| Item | Meaning |
|---|---|
| ◔ **ctx 21%** | How full the context window is, as a share of the whole window (1M or 200k: click it to see which); Claude Code's own hint counts toward auto-compact instead |
| **↑ 118.8k ↓ 1.6k** | Input tokens (cache reads included) and output tokens this session, subagents included *(off until added)* |
| **5h ▬▬▭ 38%** | Your 5-hour usage limit |
| **↻ 2h 14m** | When the 5-hour window resets (a separate item, so it can be moved or ticked off) |
| **pace 54%** | Where the 5-hour limit ends up at your average rate so far; `limit in 1h 20m` (red) when that rate hits the limit before the reset |
| **7d 12%** | Your weekly usage limit *(off until added)* |
| **↻ 3d 4h** | When the weekly window resets (its own item; the first to go in a narrow panel) *(off until added)* |
| **session 2h 14m** | How long ago this session began *(off until added)* |
| **worked 1h 5m** | How long Claude has spent working on your prompts this session *(off until added)* |
| **12 prompts** | Prompts you sent: not slash commands, tool results or answers to Claude's questions |
| **+412 −87 9 files** | Lines Claude's edits added and removed, and the files it edited (its Edit and Write tools; not files changed by shell commands) *(off until added)* |
| **git main\*** | The git branch of the session's folder; `*` while it has uncommitted changes. Hidden outside a git repository |
| **18:42** | The time *(off until added)* |
| **last 1m 12s** | How long Claude's last turn took |
| **est. $4.20** | Claude Code's estimate of this session's cost at API prices, as `/cost` shows it: an estimate, not a bill; on a subscription you pay your plan |
| **2 agents** | Subagents still working *(off until added)* |
| **MCP 3/4** | MCP servers working out of those set up; yellow while one has failed or waits for sign-in *(off until added)* |
| **142 tools** | Tool calls Claude made this session, subagents included *(off until added)* |
| **model Opus 5.5** | The model answering in this session; a fallback model shows when one answers *(off until added)* |
| **effort medium** | The effort level of the session's last model request; `—` until Claude first answers *(off until added)* |
| **chat Fix the login page** | The session's name, cut to fit (read from the session's transcript within 15 seconds) *(off until added)* |

Click any item on the bar to see its figures in words just above it (the row stays where it is, so the same click hides them again); ✕ hides them too. A limit, pace or context that shows `—` says there why it has no figure yet.

Figures turn yellow from 60% and red from 80%. The countdowns update every 15 seconds. In a narrow panel the row
drops its least useful details first (the 7d reset, then exact token counts become `12.6M`, then "ctx", then the
gauge), and below that splits into two rows. In the terminal the mod draws nothing unless you turn it on (see Settings), so a
custom `statusLine` you already have stays as it is.

## Settings

**What the bar shows:** press the **⚙** at the right end of the row. "On the bar" lists what's shown, each item drawn as
it is right now: select one to see what it does under it, and ↑ Up, ↓ Down, ⤒ To top, ⤓ To end appear beside "On the
bar", where they stay as the item moves; the ✕ at the end of a row removes it. A line under the list says whether the bar fits on one row in your panel. Presets (Minimal,
Limits, Session, Dev mode, Everything) set the whole bar in one click; the one your bar matches is ticked. "Add to the
bar" lists the rest, grouped; press one to add it at the end. After ✕, a preset or Reset, **Undo** takes it back for a
few seconds; Reset asks first. Opening ⚙ while an item's details are showing selects that item. Your choice is kept for
every session.

Each app gets the pane its way. In the desktop app a whole row, and a whole bar item, is one button that lights under
the pointer, and the minimized pane shows your limits at a glance. In VS Code and on the phone, names are the buttons;
a narrow pane puts each item's sample under its name. In the terminal, keys work too: `k`/`j` up and down, `t` to top,
`e` to end, `x` removes the selected item, `z` undoes; where the pane opens above the prompt, `f` (⤢ Full window) gives
it the whole window.

**Warnings:** off until you press **Turn on** in the ⚙ pane, which shows a sample. Then a short message appears when your
5-hour usage, 7-day usage or context turns red: "Your 5-hour usage is at 82%. At this rate you reach the limit in 37m."
Once per 5-hour or 7-day window, however many sessions are open; for the context, once each time it fills up. You see it
while Claude Code is in view: it is not a system notification.

**Colors, numbers, terminal:** each is a row in `/config` in a Claude Code terminal session, or in the desktop app under
**Plugins → Usage bar → Settings** (Claude Code asks for them when you install, too). In VS Code, `/config` opens VS Code's
own settings instead: run `claude` in a terminal and type `/config` there.

| Setting | Default | What it does |
|---|---|---|
| Yellow from (%) | 60 | A figure turns yellow from this % |
| Red from (%) | 80 | A figure turns red from this % |
| Token numbers | `compact` | `compact`: always short (`12.6M`), the full count when you click `↑`; `full`: always in full; `auto`: in full while there's room |
| Toast when a limit resets | on | A short notice when your 5-hour or 7-day limit resets while a session is open |
| Show in the terminal too | off | Draws the row above the prompt in the terminal as well, with a text pie and gauge (`◔ 23%`, `██░░░ 58%`) |

They are stored in `~/.claude/settings.json` under `pluginConfigs`.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install usage-bar --marketplace sudosamir/usage-bar
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session). From a shell:

```bash
claude plugin install usage-bar --marketplace sudosamir/usage-bar
```

In the desktop app, where `/plugin` does not run: open the **Code** tab, then **Plugins** in the sidebar, **Add ▾**,
**Add marketplace**; enter `sudosamir/usage-bar` and press **Sync**, then open **Usage bar** and press **Add**. (The
Code tab needs you signed in: if adding fails, sign out and back in.) Its settings are under **Plugins → Usage bar →
Settings**.

Then open a new Claude Code session in VS Code or the desktop app's Code tab. The bar starts with your 5-hour usage, its reset, the pace, context, cost
estimate and git branch; press its **⚙** to add more, or pick a preset.

## Update

Your copy doesn't change when this repository does. To get the latest version, from a shell:

```bash
claude plugin marketplace update usage-bar
claude plugin update usage-bar
```

Then restart Claude Code (close and reopen VS Code, or the Claude panel). The desktop app's **Update** button only sees
a new version after the first command: on Windows, run both in PowerShell, then quit and reopen the app. To get new versions without asking, turn on
auto-update for the `usage-bar` marketplace: `/plugin` in a terminal session, then **Marketplaces**, then
**usage-bar**. Your bar layout and settings are kept across updates.

## Notes
- Token totals are the whole session's: when the mod loads, it reads them from the session's transcript files on your
  machine (subagents included), then adds each turn. A session reopened from History shows its totals right away.
- The 5h/7d limits appear on Claude subscriptions after the first reply; with an API key they show `—`.
- Colors follow your theme, light or dark. Tested with Claude Code 2.1.346 in the VS Code extension, the desktop app's
  Code tab, Windows Terminal and MobaXterm.
- It runs in local sessions only: VS Code, the desktop app's Code tab, and the terminal (when turned on). Cloud sessions
  (on the web, or **Cloud** in the desktop app) start on Anthropic's servers without your plugins, so no bar shows there.

## Development
The mod lives in `plugins/usage-bar/` (one TypeScript hooks module, no dependencies):

```bash
claude plugin validate plugins/usage-bar
claude plugin test plugins/usage-bar
```

To run your working copy, add the folder to `CLAUDE_CODE_PLUGIN_DIRS` in the `env` block of `~/.claude/settings.json`.
