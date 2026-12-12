# usage-bar

A Claude Code mod that puts your usage at a glance in the VS Code Claude panel: a row above the prompt with your
context, tokens, 5-hour and 7-day limits (with reset countdowns and a pace forecast), cost estimate, and more. You pick
the items and their order; click any of them for details.

![usage-bar above the prompt box in VS Code](docs/images/bar.png)

## What it shows

By default the bar shows the items without *(off until added)*; add the others in its ⚙ pane.

| Item | Meaning |
|---|---|
| ◔ **1M ctx 21%** | How full the context window is, as a share of the whole window (1M or 200k); Claude Code's own hint counts toward auto-compact instead |
| **↑ 118,829 ↓ 1,592** | Input tokens (cache reads included) and output tokens this session, subagents included *(off until added)* |
| **5h ▬▬▭ 38%** | Your 5-hour usage limit |
| **resets 2h 14m** | When the 5-hour window resets (a separate item, so it can be moved or ticked off) |
| **pace 54%** | Where the 5-hour limit ends up at your average rate so far; `limit in 1h 20m` (red) when that rate hits the limit before the reset |
| **7d 12%** | Your weekly usage limit *(off until added)* |
| **resets 3d 4h** | When the weekly window resets (its own item; the first to go in a narrow panel) *(off until added)* |
| **session 2h 14m** | How long ago this session began *(off until added)* |
| **worked 1h 5m** | How long Claude has spent working on your prompts this session *(off until added)* |
| **12 prompts** | Prompts you sent: not slash commands, tool results or answers to Claude's questions *(off until added)* |
| **+412 −87 9 files** | Lines Claude's edits added and removed, and the files it edited (its Edit and Write tools; not files changed by shell commands) *(off until added)* |
| **⎇ main\*** | The git branch of the session's folder; `*` while it has uncommitted changes |
| **18:42** | The time *(off until added)* |
| **last 1m 12s** | How long Claude's last turn took *(off until added)* |
| **est. $4.20** | Claude Code's estimate of this session's cost at API prices, as `/cost` shows it: an estimate, not a bill; on a subscription you pay your plan |
| **2 agents** | Subagents still working *(off until added)* |
| **MCP 3/4** | MCP servers working out of those set up; yellow while one has failed or waits for sign-in *(off until added)* |
| **142 tools** | Tool calls Claude made this session, subagents included *(off until added)* |

Click any item on the bar to see its figures in words underneath; click it again, or ✕, to hide them.

Figures turn yellow from 60% and red from 80%. The countdowns update every 15 seconds. In a narrow panel the row
drops its least useful details first ("resets" becomes `↻`, then the 7d countdown goes, then exact token counts become `12.6M`, then "ctx", then the gauge),
and below that splits into two rows. In the terminal the mod draws nothing unless you turn it on (see Settings), so a
custom `statusLine` you already have stays as it is.

## Settings

**What the bar shows:** press the **⚙** at the right end of the row. "On the bar" lists what's shown: click an item, then
use ↑ Up, ↓ Down or ⤒ To top under the list; the ✕ at the end of a row removes it. "Add to the bar" lists the rest, grouped; press one to add it at the end. Presets (Minimal, Limits, Session, Everything) set the whole bar in one click.
Your choice is kept for every session.

**Colors, numbers, terminal:** each is a row in `/config` (Claude Code asks for them when you install, too). A change
applies right away.

| Setting | Default | What it does |
|---|---|---|
| Yellow from (%) | 60 | A figure turns yellow from this % |
| Red from (%) | 80 | A figure turns red from this % |
| Token numbers | `auto` | `auto`: in full while there's room, else compact (`12.6M`); or always `full`, or always `compact` |
| Toast when a limit resets | on | A short notice when your 5-hour or 7-day limit resets while a session is open |
| Show in the terminal too | off | Draws the row above the prompt in the terminal as well, with a text pie and gauge (`◔ 23%`, `██░░░ 58%`) |

They are stored in `~/.claude/settings.json` under `pluginConfigs`.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install usage-bar --marketplace sudosamir9/usage-bar
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session). From a shell:

```bash
claude plugin install usage-bar --marketplace sudosamir9/usage-bar
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace**
with `sudosamir9/usage-bar`, then **Add plugin**.

Then open a new Claude session in VS Code. The bar starts with your 5-hour usage, its reset, the pace, context, cost
estimate and git branch; press its **⚙** to add more, or pick a preset.

## Update

Your copy doesn't change when this repository does. To get the latest version, from a shell:

```bash
claude plugin marketplace update usage-bar
claude plugin update usage-bar
```

Then restart Claude Code (close and reopen VS Code, or the Claude panel). To get new versions without asking, turn on
auto-update for the `usage-bar` marketplace: `/plugin` in a terminal session, then **Marketplaces**, then
**usage-bar**. Your bar layout and settings are kept across updates.

## Notes
- Token totals are the whole session's: when the mod loads, it reads them from the session's transcript files on your
  machine (subagents included), then adds each turn. A session reopened from History shows its totals right away.
- The 5h/7d limits appear on Claude subscriptions after the first reply; with an API key they show `—`.
- Colors follow your VS Code theme, light or dark. Tested with Claude Code 2.1.346 in the VS Code extension.

## Development
The mod lives in `plugins/usage-bar/` (one TypeScript hooks module, no dependencies):

```bash
claude plugin validate plugins/usage-bar
claude plugin test plugins/usage-bar
```

To run your working copy, add the folder to `CLAUDE_CODE_PLUGIN_DIRS` in the `env` block of `~/.claude/settings.json`.
