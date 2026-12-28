import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register, SessionRateLimit, SessionUsage } from 'claude-code'

import type { GitState, ItemId, Layout, Past, Preset, Repo, Running, Tally, Undo } from '../types'

// A row in the band above the prompt with the person's Claude usage: context, tokens, the 5h/7d limits and the items
// they add in the ⚙ pane. Drawn in VS Code, the desktop app and mobile; in the terminal only when the person turns that
// on, since a custom statusLine usually shows the same figures there.

const EMPTY: Tally = {
  session: '',
  input: 0,
  cached: 0,
  output: 0,
  prompts: 0,
  workedMs: 0,
  lastTurnMs: null,
  added: 0,
  removed: 0,
  files: [],
  tools: {},
}
const tokens = atom({ plugin: 'usage-bar', key: 'tokens' } as const, EMPTY, {
  // An older shape (see the contract in ../types) is declined and read again from the transcript.
  shape: 'tally-9',
})
const selected = atom({ plugin: 'usage-bar', key: 'selected' } as const, '')
const details = atom({ plugin: 'usage-bar', key: 'details' } as const, '')
const confirm = atom({ plugin: 'usage-bar', key: 'confirm' } as const, false)
const undo = atom({ plugin: 'usage-bar', key: 'undo' } as const, null as Undo | null)
/** The ⚙ pane's field for a new preset's name is open. */
const naming = atom({ plugin: 'usage-bar', key: 'naming' } as const, false)
/** The person's preset the ⚙ pane asks about deleting, by name; '' for none. */
const dropping = atom({ plugin: 'usage-bar', key: 'dropping' } as const, '')
/** How long the ⚙ pane offers Undo after a change. */
const UNDO_MS = 10_000
const NO_REPO: Repo = { known: false, isRepo: false, label: '', dirty: false, git: null }
const repo = atom({ plugin: 'usage-bar', key: 'repo' } as const, NO_REPO, { shape: 'repo-2' })
const tick = atom({ plugin: 'usage-bar', key: 'tick' } as const, 0)
/** The warnings before a limit, on until turned off: a switch in the ⚙ pane, as VS Code has no place for a plugin's settings. */
const warnings = atom({ plugin: 'usage-bar', key: 'warnings' } as const, true)
/** The chime with those warnings and with a limit's reset, off until turned on: the switch below that one. */
const sound = atom({ plugin: 'usage-bar', key: 'sound' } as const, false)
/** In place of the auto-compact point when auto-compact is off. */
const NEVER = -1
/** The token count at which Claude Code compacts the conversation by itself; 0 while not known, NEVER when that is off. */
const compactAt = atom({ plugin: 'usage-bar', key: 'compactAt' } as const, 0)
const running = atom({ plugin: 'usage-bar', key: 'running' } as const, { model: '', effort: '', title: '' } as Running)

/** The items the bar can show, in their first order, and their names in the ⚙ pane. */
const ITEMS: readonly ItemId[] = ['ctx', 'tokens', 'five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'budget', 'time', 'worked', 'prompts', 'edits', 'branch', 'clock', 'last', 'cost', 'agents', 'mcp', 'tools', 'model', 'effort', 'title']
const ITEM_NAMES: Readonly<Record<ItemId, string>> = {
  ctx: 'Context window',
  tokens: 'Tokens in / out',
  five: '5-hour usage',
  fiveReset: '5-hour reset',
  pace: '5-hour pace',
  seven: '7-day usage',
  sevenReset: '7-day reset',
  budget: '7-day budget',
  time: 'Session time',
  worked: 'Claude’s working time',
  prompts: 'Prompts you typed',
  edits: 'Work done',
  branch: 'Git branch',
  clock: 'Clock',
  last: 'Last turn',
  cost: 'Cost estimate',
  agents: 'Running agents',
  mcp: 'MCP servers',
  tools: 'Tool calls',
  model: 'Model',
  effort: 'Effort',
  title: 'Session name',
}
/** What each item does, shown under it when it is selected in the ⚙ pane: what it shows, how it counts, its colors. */
const describe = (id: ItemId, s: Settings): string => {
  const hasYellow = s.warnAt < s.alertAt // else red starts first
  const colors = hasYellow ? `Green below ${s.warnAt}%, yellow from ${s.warnAt}%, red from ${s.alertAt}%.` : `Green below ${s.alertAt}%, red from there.`
  switch (id) {
    case 'ctx':
      return `How full the context window is: the share of the model's whole window (1M or 200k tokens) the conversation takes now. The pie fills as it grows. Claude Code compacts the conversation before it is full: yellow from ${COMPACT_WARN}% of the way there, red from ${COMPACT_ALERT}%. With auto-compact off: ${colors}`
    case 'tokens':
      return 'Tokens this session, subagents included. ↑ is what Claude read: your prompts, files, tool results, and the conversation it re-reads on every call (mostly cheap cache reads). ↓ is what it wrote. Click it on the bar to see how much of ↑ was new. After a long break the whole conversation is.'
    case 'five':
      return `Your 5-hour usage limit: how much of the current 5-hour window you have used, as a gauge and a %. ${hasYellow ? `Yellow from ${s.warnAt}%, red` : 'Red'} from ${s.alertAt}%. Click it on the bar for your last windows.`
    case 'fiveReset':
      return 'When the current 5-hour window resets and your 5-hour usage starts again from 0.'
    case 'pace':
      return 'Where your 5-hour usage ends up if you keep working at your average rate so far in this window. In red, "limit in 1h 20m": at that rate you hit the limit before the reset. A dash in the first 10 minutes, and once the window is over.'
    case 'seven':
      return `Your weekly usage limit: how much of the current 7-day window you have used. ${colors} Click it on the bar for your last weeks.`
    case 'sevenReset':
      return 'When the 7-day window resets. In a narrow panel it is the first item to hide.'
    case 'budget':
      return `How much of your weekly limit you can use a day until it resets: what is left, shared out over the days left. Green from ${EVEN_DAY}% (an even seventh a day), yellow below that, red below ${LOW_DAY}%. On the last day it is all that is left.`
    case 'time':
      return 'How long ago this session began. A chat reopened from History counts from its first day; /clear starts it over.'
    case 'worked':
      return 'How long Claude has spent working on your prompts this session: its turns added up, not the idle time between them.'
    case 'prompts':
      return 'How many prompts you sent this session. Slash commands, tool results and your answers to Claude’s questions don’t count.'
    case 'edits':
      return 'Lines Claude’s edits added (+, green) and removed (−, red) this session, and how many files they touched. Its shell commands count too, where Claude Code reports what they changed.'
    case 'branch':
      return 'The git branch of this session’s folder, then its state: ! changed, ? new, + staged, » renamed, ✘ deleted, = in conflict, ⇡ commits to push, ⇣ to pull, ⇕ both. Click it on the bar for the numbers. Checked after each turn and once a minute.'
    case 'clock':
      return 'The current local time.'
    case 'last':
      return 'How long Claude’s last turn took, from your prompt to its final answer.'
    case 'cost':
      return 'Claude Code’s estimate of what this session would cost at API prices, the figure /cost shows. Not a bill: on a subscription you pay your plan.'
    case 'mcp':
      return 'Your MCP servers (connected tools such as GitHub or Slack): how many work, out of those set up. Yellow while one has failed, waits for sign-in or is still connecting; click it on the bar to see which.'
    case 'tools':
      return 'How many tool calls Claude made this session (reading files, running commands, editing…), subagents included. Click it on the bar for the most used tools.'
    case 'agents':
      return 'How many subagents are working right now. Click it on the bar to see what each one is doing.'
    case 'model':
      return 'The model answering in this session, as /model sets it. If a fallback model answers instead, it shows here. A switch shows within 15 seconds.'
    case 'effort':
      return 'How hard the model thinks: the effort level of the session’s last request (low, medium, high…). A dash until Claude first answers.'
    case 'title':
      return 'This session’s name, as the session list shows it, cut to fit. A rename shows within 15 seconds.'
  }
}

/** The ⚙ pane's groups for the items to add, each item in one. */
const GROUPS: readonly (readonly [string, readonly ItemId[]])[] = [
  ['Limits', ['five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'budget']],
  ['Context', ['ctx', 'tokens', 'cost']],
  ['Session', ['time', 'worked', 'prompts', 'last', 'title']],
  ['Work', ['edits', 'branch', 'agents', 'tools']],
  ['Model', ['model', 'effort']],
  ['Other', ['mcp', 'clock']],
]
/** One-click layouts in the ⚙ pane: these items on, in this order; every other item off. */
const PRESETS: readonly (readonly [string, string, readonly ItemId[]])[] = [
  ['minimal', 'Minimal', ['ctx', 'five', 'fiveReset']],
  ['limits', 'Limits', ['five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'budget']],
  ['session', 'Session', ['ctx', 'tokens', 'time', 'worked', 'prompts', 'last', 'cost']],
  ['dev', 'Dev mode', ['ctx', 'branch', 'edits', 'tools', 'agents', 'mcp', 'last', 'cost']],
  ['everything', 'Everything', ITEMS],
]
const preset = (ids: readonly ItemId[]) => (list: Layout): Layout => [
  ...ids.map(id => ({ id, on: true })),
  ...list.filter(item => !ids.includes(item.id)).map(item => ({ ...item, on: false })),
]

/**
 * The bar until the person changes it, in this order: will I hit my limit (5h usage, its reset, the pace), how full is
 * the context, what it costs, how long the last turn took, how many prompts so far, where I am. The rest waits in the
 * ⚙ pane, so the row stays short.
 */
const DEFAULT_ITEMS: readonly ItemId[] = ['five', 'fiveReset', 'pace', 'ctx', 'cost', 'last', 'prompts', 'branch']
const SHOWN_FIRST: ReadonlySet<ItemId> = new Set(DEFAULT_ITEMS)
const isItem = (value: unknown): value is ItemId => ITEMS.includes(value as ItemId)
const DEFAULT_LAYOUT: Layout = preset(DEFAULT_ITEMS)(ITEMS.map(id => ({ id, on: false })))
const layout = atom({ plugin: 'usage-bar', key: 'layout' } as const, DEFAULT_LAYOUT)

/**
 * A saved layout made whole for this version: entries it doesn't know (an item from another version) and repeats
 * are dropped, and items it lacks are added after the item that comes before them in the first order (an item split
 * in two keeps its halves together), shown or not as in the first layout.
 */
const layoutOf = (stored: unknown): Layout => {
  if (!Array.isArray(stored)) return DEFAULT_LAYOUT // nothing saved yet: the default, in its own order
  const seen = new Set<ItemId>()
  const items: { id: ItemId; on: boolean }[] = []
  for (const entry of Array.isArray(stored) ? (stored as unknown[]) : []) {
    const { id, on } = (entry ?? {}) as { id?: unknown; on?: unknown }
    if (isItem(id) && !seen.has(id)) {
      seen.add(id)
      items.push({ id, on: on !== false })
    }
  }
  ITEMS.forEach((id, i) => {
    if (seen.has(id)) return
    const before = ITEMS.slice(0, i).reverse().find(earlier => seen.has(earlier))
    items.splice(before === undefined ? 0 : items.findIndex(item => item.id === before) + 1, 0, { id, on: SHOWN_FIRST.has(id) })
    seen.add(id)
  })
  return items
}

/** The item off the bar; its place among the items not shown doesn't matter. */
const removed = (list: Layout, id: ItemId): Layout => list.map(item => (item.id === id ? { ...item, on: false } : item))

/** The item on the bar, after the last item shown: an item added, or one moved to the end. */
const added = (list: Layout, id: ItemId): Layout => {
  const rest = list.filter(item => item.id !== id)
  const after = rest.reduce((last, item, i) => (item.on ? i : last), -1)
  return [...rest.slice(0, after + 1), { id, on: true }, ...rest.slice(after + 1)]
}

/** The item first among those shown. */
const toTop = (list: Layout, id: ItemId): Layout => {
  const item = list.find(entry => entry.id === id)
  return item === undefined ? list : [item, ...list.filter(entry => entry.id !== id)]
}

/** The item swapped with the next shown item before (-1) or after (1) it: items not shown are passed over. */
const moved = (list: Layout, id: ItemId, by: -1 | 1): Layout => {
  const from = list.findIndex(item => item.id === id)
  let to = from + by
  while (list[to] !== undefined && !list[to]!.on) to += by
  const a = list[from]
  const b = list[to]
  if (a === undefined || b === undefined) return list
  const copy = [...list]
  copy[from] = b
  copy[to] = a
  return copy
}

/** Whether two layouts show the same bar: the same items on, in the same order. */
const isSameBar = (a: Layout, b: Layout): boolean => {
  const shown = (list: Layout) => list.filter(item => item.on).map(item => item.id).join()
  return shown(a) === shown(b)
}

/** The person's own presets: how many at most, and how long a name. */
const MOST_PRESETS = 8
const NAME_LENGTH = 20
/** A preset's name as typed, fit to draw: one line, cut to length. */
const presetName = (text: string): string => graphemes(clean(text).trim()).slice(0, NAME_LENGTH).join('').trim()
const isSameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** Saved presets made whole for this version: what it doesn't know (an item from another version), repeats and empty ones are dropped. */
const presetsOf = (stored: unknown): readonly Preset[] => {
  const presets: Preset[] = []
  for (const entry of Array.isArray(stored) ? (stored as unknown[]) : []) {
    const { name: given, items: ids } = (entry ?? {}) as { name?: unknown; items?: unknown }
    const name = typeof given === 'string' ? presetName(given) : ''
    const items = Array.isArray(ids) ? [...new Set((ids as unknown[]).filter(isItem))] : []
    if (name !== '' && items.length > 0 && !presets.some(one => isSameName(one.name, name))) presets.push({ name, items })
  }
  return presets.slice(0, MOST_PRESETS)
}

/** The ⚙ pane's id. */
const PANE = 'usage-bar'
/** The ⚙ pane's name column, in cells: the longest name (“Claude’s working time”) and a gap. */
const NAME_CELLS = 23
/** Below this many cells across, the pane puts each item's sample under its name. */
const NARROW = 56
/** What the minimized pane (the desktop app's widget) shows, of what is on the bar. */
const GLANCE: readonly ItemId[] = ['five', 'fiveReset', 'ctx']

/**
 * A level's colors. Text takes an ANSI color name, which the VS Code panel paints from the theme's own terminal
 * colors (kept readable), so it suits light and dark themes alike. The pie and the gauge are SVG images, which can't
 * read the theme: they carry the mockup's color for a dark panel and a darker one under a light color scheme.
 */
type Level = { readonly text: string; readonly dark: string; readonly light: string }

/** Grey for the pie's ring, the gauge's track and figures not known yet: 3.5:1 on white, 4.8:1 on #1f1f1f. */
const GREY = '#8a8a8a'
const GREEN: Level = { text: 'green', dark: '#3cdc82', light: '#1a8f4c' }
const YELLOW: Level = { text: 'yellow', dark: '#f5c211', light: '#a06f00' }
const RED: Level = { text: 'red', dark: '#ff5050', light: '#d42a2a' }
const UNKNOWN: Level = { text: 'gray', dark: GREY, light: GREY }

/** The person's settings: `userConfig` in plugin.json, rows in /config. */
type Settings = {
  /** Yellow from this %, red from `alertAt` (60 and 80, as the terminal status line). */
  readonly warnAt: number
  readonly alertAt: number
  readonly numbers: 'auto' | 'full' | 'compact'
  readonly terminal: boolean
  /** A toast when the 5h or 7d limit resets. */
  readonly resetAlerts: boolean
}

/** The settings from the engine's `options` (defaults filled in there; any other value falls back here). */
const settingsOf = (options: PluginOptions): Settings => {
  const flag = (key: string, fallback: boolean): boolean => {
    const value = options[key]
    return typeof value === 'boolean' ? value : fallback
  }
  const percent = (key: string, fallback: number): number => {
    const value = options[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback
  }
  const numbers = options.numbers
  return {
    warnAt: percent('warn_at', 60),
    alertAt: percent('alert_at', 80),
    numbers: numbers === 'full' || numbers === 'auto' ? numbers : 'compact', // compact unless set otherwise
    terminal: flag('terminal', false),
    resetAlerts: flag('reset_alerts', true),
  }
}

/** Green below `warnAt`, yellow below `alertAt`, red from there. */
const level = (percent: number | undefined, s: Settings): Level =>
  percent === undefined ? UNKNOWN : percent >= s.alertAt ? RED : percent >= s.warnAt ? YELLOW : GREEN

/** How near auto-compact (as a % of the way to it) the context turns yellow, and red: the red comes with the warning. */
const COMPACT_WARN = 75
const COMPACT_ALERT = 90

/** The context's color, whether its warning is due, and whether it emptied enough to warn again. */
const contextState = (context: SessionUsage['context'], at: number, s: Settings): { tint: Level; isDue: boolean; isRefilled: boolean } => {
  const { tokens, percent } = context
  if (at > 0 && tokens !== undefined) {
    const share = (tokens / at) * 100
    const tint = share >= COMPACT_ALERT ? RED : share >= COMPACT_WARN ? YELLOW : GREEN
    return { tint, isDue: share >= COMPACT_ALERT, isRefilled: share < COMPACT_ALERT - REFILLED }
  }
  // Auto-compact off, or not known: the share of the whole window.
  return { tint: level(percent, s), isDue: (percent ?? 0) >= s.alertAt, isRefilled: (percent ?? 0) < s.alertAt - REFILLED }
}

/**
 * Text from outside (a branch, a session's name, a file, an agent, a server) made fit to draw: one line, without control
 * characters, which make the engine refuse the whole drawing, and without the marks that turn the text around.
 */
const clean = (text: string): string =>
  text
    .replace(/\s*[\p{Cc}\u2028\u2029]+\s*/gu, ' ')
    .replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .trim()

/** Characters as people see them: a joined emoji or a letter with its accents is one. */
const SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const graphemes = (text: string): string[] => [...SEGMENTER.segment(text)].map(part => part.segment)

/** Chinese, Japanese and Korean characters, full-width forms and emoji take two cells. */
const WIDE =
  /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]|\p{Emoji_Presentation}|\uFE0F/u
const cellsOf = (text: string): number => graphemes(text).reduce((sum, char) => sum + (WIDE.test(char) ? 2 : 1), 0)

/** The text in at most `most` cells, cut with an ellipsis between two characters. */
const cut = (text: string, most: number): string => {
  if (cellsOf(text) <= most) return text
  let kept = ''
  let cells = 0
  for (const char of graphemes(text)) {
    cells += WIDE.test(char) ? 2 : 1
    if (cells > most - 1) break
    kept += char
  }
  return `${kept}…`
}

const withCommas = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** 12,614,230 → 12.6M: three figures at most; a value that rounds up to the next unit takes it (999,700 → 1M). */
const compact = (n: number): string => {
  for (const [size, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']] as const) {
    if (n >= size * 0.9995) {
      const value = n / size
      return `${value < 99.95 ? Number(value.toFixed(1)) : Math.round(value)}${unit}`
    }
  }
  return String(Math.round(n))
}

/** How much of each figure the row shows. Separators always have one space each side, resets always read `↻ 2h 14m`. */
type Detail = {
  /** The 7d reset item (the 5h one stays: it is the one that runs out within a day). Dropped, it leaves the row. */
  readonly sevenReset: boolean
  /** Token totals in full (12,614,230), or compact (12.6M). */
  readonly exact: boolean
  readonly ctxWord: boolean
  readonly gauge: boolean
}

/** From most to least: each step drops the detail missed least. The band draws the first step that fits. */
const STEPS: readonly Detail[] = [
  { sevenReset: true, exact: true, ctxWord: true, gauge: true },
  { sevenReset: false, exact: true, ctxWord: true, gauge: true },
  { sevenReset: false, exact: false, ctxWord: true, gauge: true },
  { sevenReset: false, exact: false, ctxWord: false, gauge: true },
  { sevenReset: false, exact: false, ctxWord: false, gauge: false },
]

/** The steps for the `numbers` setting: `full` and `compact` fix the token totals' form, `auto` lets the width pick. */
const stepsFor = (numbers: Settings['numbers']): readonly Detail[] =>
  numbers === 'auto' ? STEPS : STEPS.map(d => ({ ...d, exact: numbers === 'full' }))

/** The figures a drawing shows, the percentages as their text (`23%`, or `—` before the first reply). */
type Figures = {
  window: string
  ctx: string
  input: number
  output: number
  five: string
  hasGauge: boolean
  reset: string | null
  pace: Pace
  seven: string
  sevenReset: string | null
  budget: Pace
  time: string
  worked: string
  prompts: number
  edits: { added: string; removed: string; files: string }
  branch: Branch
  clock: string
  last: string
  cost: string
  agents: number
  mcp: { working: number; total: number } | null
  tools: number
  model: string
  effort: string
  title: string
}

/** Letters by width in an app's font, in cells (`bodyColumns` counts in the width of `0`); any other takes 1.1. */
const LETTERS: readonly (readonly [number, string])[] = [
  [0.5, ' .,:ijlI'],
  [0.7, 'ftrJ/!'],
  [0.85, 'csz*-?'],
  [1, 'aekvxyEFLST↑↓»⇡⇣'],
  [1.3, '+−=<>⇕ACDGHKRUVX'],
  [1.4, 'NOQw'],
  [1.7, '%mMW↻✘'],
  [1.9, '—…'],
]
const letterCells = (text: string): number =>
  graphemes(text).reduce((sum, char) => sum + (WIDE.test(char) ? 2 : LETTERS.find(([, chars]) => chars.includes(char))?.[0] ?? 1.1), 0)

/**
 * What a row's parts take in an app, in cells. The pie and gauge images are 15 and 46 CSS pixels, about 2 and 7 cells;
 * in the terminal they are 1 and 5 glyphs. The branch's mark is an image in the desktop app only.
 */
type Room = {
  readonly pie: number
  readonly gauge: number
  readonly icon: number | 'git'
  readonly text: (text: string) => number
  /** Beside a word that is a button: VS Code adds some after it, and before it when a figure comes first. */
  readonly beside: number
  /** Between two items: a separator with a space each side. */
  readonly between: number
  /** The ⚙ at the first row's end, with its gap. */
  readonly gear: number
}
const GLYPHS: Room = { pie: 1, gauge: 5, icon: 'git', text: cellsOf, beside: 0, between: 3, gear: 3 }
const CARDS: Room = { pie: 2.2, gauge: 6.6, icon: 2, text: letterCells, beside: 0, between: 3.2, gear: 4 }
const LABELS: Room = { ...CARDS, icon: 'git', beside: 0.55, gear: 4.5 }

/** The cells the opened details keep for their frame and its padding, the ✕ and the gap before it. */
const PANEL_SIDES = 7
/** The rows a text takes in `columns` cells, broken between words. */
const rowsIn = (text: string, columns: number, room: Room): number => {
  let rows = 1
  let used = 0
  for (const word of text.split(' ')) {
    const isNew = used > 0 && used + room.text(` ${word}`) > columns
    if (isNew) rows++
    used = used === 0 || isNew ? room.text(word) : used + room.text(` ${word}`)
  }
  return rows
}

/** Cells each part of the row takes: its words, figures and pictures (a number: their cells), a space between two. */
const partCells = (f: Figures, d: Detail, room: Room): Record<ItemId, number> => {
  const count = d.exact ? withCommas : compact
  const size = (...parts: readonly (string | number)[]): number =>
    parts.reduce<number>((sum, part) => sum + (typeof part === 'number' ? part : room.text(part)), parts.length - 1) + room.beside
  /** An item whose word comes after its figure. */
  const wordLast = (...parts: readonly string[]): number => size(...parts) + room.beside
  return {
    ctx: size(room.pie, ...(d.ctxWord ? ['ctx'] : []), f.ctx) + (d.ctxWord ? room.beside : 0),
    tokens: size('↑', count(f.input), '↓', count(f.output)),
    five: size('5h', ...(f.hasGauge && d.gauge ? [room.gauge] : []), f.five),
    fiveReset: size('↻', f.reset ?? '—'),
    pace: size(f.pace.word, f.pace.value),
    time: size('session', f.time),
    worked: size('worked', f.worked),
    prompts: wordLast(String(f.prompts), promptsWord(f.prompts)),
    edits: wordLast(f.edits.added, f.edits.removed, f.edits.files),
    branch: size(room.icon, f.branch.label + (f.branch.dirty ? '*' : ''), ...(f.branch.marks.length > 0 ? [f.branch.marks.map(([mark]) => mark).join('')] : [])),
    clock: size(f.clock),
    last: size('last', f.last),
    cost: size('est.', f.cost),
    agents: f.agents === 0 ? size('no agents') : wordLast(String(f.agents), f.agents === 1 ? 'agent' : 'agents'),
    mcp: f.mcp === null ? size('MCP', '—') : f.mcp.total === 0 ? size('no MCP') : size('MCP', `${f.mcp.working}/${f.mcp.total}`),
    tools: wordLast(String(f.tools), f.tools === 1 ? 'tool' : 'tools'),
    model: size('model', f.model),
    effort: size('effort', f.effort),
    title: size('chat', f.title),
    seven: size('7d', f.seven),
    sevenReset: size('↻', f.sevenReset ?? '—'),
    budget: size(f.budget.word, f.budget.value),
  }
}

/** Cells a row takes: its parts, and what is between two. */
const rowCells = (parts: readonly number[], room: Room): number =>
  parts.length === 0 ? 0 : parts.reduce((sum, cells) => sum + cells, 0) + (parts.length - 1) * room.between

/**
 * Packs the items into rows of `columns` cells, each row as full as it goes (the first keeps room for the ⚙): the
 * fewest rows at that detail. An item wider than a row gets one of its own, and wraps inside it.
 */
const pack = (cells: Readonly<Record<ItemId, number>>, items: readonly ItemId[], columns: number, room: Room): ItemId[][] => {
  const rows: ItemId[][] = []
  let row: ItemId[] = []
  let most = columns - room.gear
  for (const item of items) {
    const width = rowCells([...row, item].map(id => cells[id]), room)
    if (row.length > 0 && width > most) {
      rows.push(row)
      row = []
      most = columns
    }
    row.push(item)
  }
  if (row.length > 0) rows.push(row)
  return rows
}

/**
 * How the band lays out the items shown in `columns` cells: as few rows as it can, and in those rows the most detail
 * that fits. One row at any detail beats two, since the chat panel's height is scarce. A band not measured yet
 * (0 columns) shows everything on one row.
 */
const fit = (
  f: Figures,
  columns: number,
  shown: readonly ItemId[],
  room: Room,
  steps: readonly Detail[],
): { rows: ItemId[][]; detail: Detail } => {
  const most = steps[0] ?? STEPS[0]!
  if (columns <= 0 || shown.length === 0) return { rows: [[...shown]], detail: most }
  /** The items a detail keeps: a step that drops the 7d reset takes its item off the row. */
  const keptBy = (d: Detail) => shown.filter(id => d.sevenReset || id !== 'sevenReset')
  for (let count = 1; count <= shown.length; count++) {
    for (const d of steps) {
      const cells = partCells(f, d, room)
      const rows = pack(cells, keptBy(d), columns, room)
      const isWhole = rows.every((items, i) => rowCells(items.map(id => cells[id]), room) + (i === 0 ? room.gear : 0) <= columns)
      if (rows.length <= count && isWhole) return { rows, detail: d }
    }
  }
  const least = steps[steps.length - 1] ?? most
  return { rows: pack(partCells(f, least, room), keptBy(least), columns, room), detail: least }
}

const SVG = 'xmlns="http://www.w3.org/2000/svg"'

/** Fills the shapes of class `f` with the level's color: the dark panel's, the light one's under a light scheme. */
const paint = (color: Level): string =>
  `<style>.f{fill:${color.dark}}@media (prefers-color-scheme: light){.f{fill:${color.light}}}</style>`

/** A 16×16 pie: a ring with the used share filled from 12 o'clock. */
const pie = (percent: number | undefined, color: Level): string => {
  const p = Math.max(0, Math.min(100, percent ?? 0))
  let wedge = ''
  if (p >= 99.5) {
    wedge = `<circle class="f" cx="8" cy="8" r="6.5" fill="${color.dark}"/>`
  } else if (p > 0) {
    const angle = (p / 100) * 2 * Math.PI
    const x = (8 + 6.5 * Math.sin(angle)).toFixed(2)
    const y = (8 - 6.5 * Math.cos(angle)).toFixed(2)
    wedge = `<path class="f" d="M8 8V1.5A6.5 6.5 0 ${p > 50 ? 1 : 0} 1 ${x} ${y}z" fill="${color.dark}"/>`
  }
  return `<svg ${SVG} width="16" height="16" viewBox="0 0 16 16">${paint(color)}<circle cx="8" cy="8" r="6.5" fill="none" stroke="${GREY}" stroke-width="1.5"/>${wedge}</svg>`
}

/** A 46×8 gauge: a see-through grey track (dark grey on a dark panel, light grey on a light one), filled to the used share. */
const gauge = (percent: number, color: Level): string => {
  const width = ((Math.max(0, Math.min(100, percent)) / 100) * 46).toFixed(1)
  return `<svg ${SVG} width="46" height="8" viewBox="0 0 46 8">${paint(color)}<rect width="46" height="8" rx="2" fill="${GREY}" fill-opacity="0.3"/><rect class="f" width="${width}" height="8" rx="2" fill="${color.dark}"/></svg>`
}

/** A 14×14 git-branch mark in grey: two commits on a line and a branch joining it. Fonts draw `⎇` poorly off the terminal. */
const branchIcon = (): string =>
  `<svg ${SVG} width="14" height="14" viewBox="0 0 16 16"><g fill="none" stroke="${GREY}" stroke-width="1.6" stroke-linecap="round">` +
  `<circle cx="4.5" cy="3.5" r="1.9"/><circle cx="4.5" cy="12.5" r="1.9"/><circle cx="11.5" cy="5" r="1.9"/>` +
  `<path d="M4.5 5.4v5.2M11.5 6.9c0 2.6-3.2 3-7 3.7"/></g></svg>`

/** The terminal's pie: a glyph by the nearest quarter (○ ◔ ◑ ◕ ●), a quarter at least above 0 %. */
const pieGlyph = (percent: number | undefined): string => {
  const p = Math.max(0, Math.min(100, percent ?? 0))
  return '○◔◑◕●'[p === 0 ? 0 : Math.max(1, Math.round(p / 25))] ?? '○'
}

/** The terminal's gauge, as `~/.claude/statusline.sh` draws it: 5 cells, █ per full fifth, one at least above 0 %. */
const gaugeGlyphs = (percent: number): string => {
  const filled = Math.min(5, Math.max(percent > 0 ? 1 : 0, Math.floor((percent * 5) / 100)))
  return '█'.repeat(filled) + '░'.repeat(5 - filled)
}

/**
 * A model as people say it: `claude-opus-5-5[1m]` is “Opus 5.5”, `claude-sonnet-4-20250514` “Sonnet 4” (a date is no
 * version). Any other name (an alias, a custom model) as it came, capitalized.
 */
const modelName = (raw: string): string => {
  const id = raw.replace(/\[[^\]]*\]$/, '').trim()
  const m = /^(?:claude-)?(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(id)
  if (m !== null) {
    const family = m[1] ?? ''
    return `${family.charAt(0).toUpperCase()}${family.slice(1).toLowerCase()} ${m[2]}${m[3] === undefined ? '' : `.${m[3]}`}`
  }
  return id === '' ? '—' : `${id.charAt(0).toUpperCase()}${id.slice(1)}`
}

/** How long the session's name may be on the bar before it is cut with an ellipsis. */
const TITLE_CELLS = 30
const titleOf = (title: string): string => (title === '' ? '—' : cut(title, TITLE_CELLS))
/** The same for a branch. */
const BRANCH_CELLS = 40
/** A name from outside among an item's details, and a longer text (an agent's task, a branch, a session's name). */
const nameOf = (text: string): string => cut(clean(text), 60)
const textOf = (text: string): string => cut(clean(text), 200)

const promptsWord = (n: number): string => (n === 1 ? 'prompt' : 'prompts')


/** US dollars: cents under $100, whole dollars from there. */
const money = (usd: number): string => (usd < 100 ? `$${usd.toFixed(2)}` : `$${Math.round(usd)}`)

/** An agent still at work: started, running, or waiting on the person. */
const isAtWork = (status: string): boolean => status === 'running' || status === 'pending' || status === 'waiting'

/** A length of time to the second: `42s`, `3m 12s`, and from an hour as a span (`1h 5m`). */
const duration = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return span(s / 60)
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** The local time as `18:42`. */
const clockOf = (now: number): string => {
  const d = new Date(now)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** The lines in a new file's content. */
const linesIn = (content: string): number => (content === '' ? 0 : content.split('\n').length - (content.endsWith('\n') ? 1 : 0))

/** What a tool did to one file. */
type Change = { readonly file: string; readonly added: number; readonly removed: number }

/** The lines a patch's hunks add and remove. */
const linesOf = (hunks: readonly unknown[]): { added: number; removed: number } => {
  let added = 0
  let removed = 0
  for (const hunk of hunks as { lines?: unknown }[]) {
    for (const line of Array.isArray(hunk?.lines) ? hunk.lines : []) {
      if (typeof line !== 'string') continue
      if (line.startsWith('+')) added++
      else if (line.startsWith('-')) removed++
    }
  }
  return { added, removed }
}

/** A short stand-in for a long text, to know it again without keeping it (two 32-bit hashes, FNV-1a). */
const markOf = (text: string): string => {
  let a = 0x811c9dc5
  let b = 0x9dc5811c
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193)
    b = Math.imul(b ^ text.charCodeAt(i), 0x01000197)
  }
  return `${text.length}.${a >>> 0}.${b >>> 0}`
}

/**
 * What a shell command changed, by Claude Code's own record of it: the patch of each file it shows, and for files past
 * those their numbers when given. Commands that ran at the same time each carry the others' changes too
 * (`shared`), as far as those were made by then: each change of a file counts once, noted in `counted`.
 */
const shellChanges = (diff: object, counted: Set<string>): Change[] => {
  const d = diff as { files?: unknown; changedFiles?: unknown; changedLines?: unknown; shared?: unknown }
  const files = (Array.isArray(d.files) ? d.files : []) as { filePath?: unknown; hunks?: unknown }[]
  /** Whether a shared change was counted already, from another command's record. */
  const isRepeat = (change: unknown): boolean => {
    if (d.shared !== true) return false
    const mark = markOf(JSON.stringify(change))
    if (counted.has(mark)) return true
    counted.add(mark)
    return false
  }
  const changes: Change[] = []
  for (const f of files) {
    if (typeof f?.filePath === 'string' && !isRepeat([f.filePath, f.hunks])) changes.push({ file: f.filePath, ...linesOf(Array.isArray(f.hunks) ? f.hunks : []) })
  }
  const lines = (Array.isArray(d.changedLines) ? d.changedLines : []) as ({ added?: unknown; removed?: unknown } | null)[]
  ;(Array.isArray(d.changedFiles) ? (d.changedFiles as unknown[]) : []).forEach((file, i) => {
    if (typeof file !== 'string' || files.some(f => f?.filePath === file) || isRepeat([file, lines[i]])) return
    changes.push({ file, added: count(lines[i]?.added), removed: count(lines[i]?.removed) })
  })
  return changes
}

/**
 * What a tool's record changed: an edit tool's file and the lines its patch added and removed (a new file's whole
 * content when it has no patch), or a shell command's files. None for any other record (a read, a command that changed
 * nothing), and for an edit held for review.
 */
const changesOf = (record: unknown, counted: Set<string>): Change[] => {
  if (typeof record !== 'object' || record === null) return []
  const r = record as { filePath?: unknown; structuredPatch?: unknown; type?: unknown; content?: unknown; staged?: unknown; bashEditDiff?: unknown }
  if (typeof r.bashEditDiff === 'object' && r.bashEditDiff !== null) return shellChanges(r.bashEditDiff, counted)
  if (typeof r.filePath !== 'string' || !Array.isArray(r.structuredPatch) || r.staged === true) return []
  const lines = linesOf(r.structuredPatch)
  if (r.structuredPatch.length === 0 && r.type === 'create' && typeof r.content === 'string') lines.added = linesIn(r.content)
  return [{ file: r.filePath, ...lines }]
}

/** The shared changes counted live, in this load of the module. */
const countedLive = new Set<string>()

/** What `git status` is asked: one line a file, the branch and its upstream, the stashes. It takes no lock, so it is in no one's way. */
const GIT_STATUS = ['git', '--no-optional-locks', 'status', '--porcelain=v2', '--branch', '--show-stash']

/** Reads that. A changed file's line has two letters, its change in the index and then in the folder: `1 .M …`, `2 R. …`. */
const gitStateOf = (printed: string): GitState => {
  const lines = printed.split('\n')
  const header = (name: string): string => lines.find(line => line.startsWith(`# ${name} `))?.slice(name.length + 3) ?? ''
  const changes = lines.map(line => /^[12] (..) /.exec(line)?.[1] ?? '')
  const having = (letters: RegExp): number => changes.filter(change => letters.test(change)).length
  const compared = /^\+(\d+) -(\d+)$/.exec(header('branch.ab'))
  return {
    conflicts: lines.filter(line => line.startsWith('u ')).length,
    deleted: having(/D/),
    renamed: having(/R/),
    changed: having(/^.[MATC]/),
    staged: having(/^[MATC]/),
    untracked: lines.filter(line => line.startsWith('? ')).length,
    isDetached: header('branch.head') === '(detached)',
    upstream: clean(header('branch.upstream')),
    ahead: compared === null ? null : Number(compared[1]),
    behind: compared === null ? null : Number(compared[2]),
    stashes: Number(header('stash')) || 0,
  }
}

/** The symbols after the branch, in Starship's order, each with its color. */
const marksOf = (g: GitState): (readonly [string, string])[] => {
  const [ahead, behind] = [(g.ahead ?? 0) > 0, (g.behind ?? 0) > 0]
  const all: readonly (readonly [string, string, boolean])[] = [
    ['=', 'red', g.conflicts > 0],
    ['✘', 'red', g.deleted > 0],
    ['»', 'yellow', g.renamed > 0],
    ['!', 'yellow', g.changed > 0],
    ['+', 'green', g.staged > 0],
    ['?', 'yellow', g.untracked > 0],
    [ahead && behind ? '⇕' : ahead ? '⇡' : '⇣', 'cyan', ahead || behind],
  ]
  return all.filter(([, , isOn]) => isOn).map(([mark, color]) => [mark, color] as const)
}

/** The branch as drawn. `dirty` is the `*` in place of the symbols, where `git status` wasn't asked or failed. */
type Branch = { readonly label: string; readonly dirty: boolean; readonly marks: readonly (readonly [string, string])[] }

/** Its name (or a short revision) and symbols, `no repo`, or a dash before git was asked. */
const branchOf = (r: Repo): Branch =>
  !r.known || !r.isRepo
    ? { label: r.known ? 'no repo' : '—', dirty: false, marks: [] }
    : { label: r.label, dirty: r.git === null && r.dirty, marks: r.git === null ? [] : marksOf(r.git) }

/** What a click on the branch says: the symbols in words, with their numbers. */
const branchWords = (r: Repo): string[] => {
  if (!r.isRepo) return ['This folder is not in a git repository.']
  const name = textOf(r.label)
  const g = r.git
  if (g === null) return [`Branch ${name}${r.dirty ? ', with uncommitted changes' : ', nothing uncommitted'}.`]
  const some = (n: number, one: string, more = `${one}s`): string[] => (n === 0 ? [] : [`${n} ${n === 1 ? one : more}`])
  const files = [
    ...some(g.conflicts, 'file in conflict', 'files in conflict'),
    ...some(g.deleted, 'deleted file'),
    ...some(g.renamed, 'renamed file'),
    ...some(g.changed, 'changed file'),
    ...some(g.staged, 'staged file'),
    ...some(g.untracked, 'new file'),
  ]
  const isCompared = g.ahead !== null && g.behind !== null
  const toPull = some(g.behind ?? 0, 'commit to pull', 'commits to pull')
  const commits = [...some(g.ahead ?? 0, 'commit to push', 'commits to push'), ...toPull]
  const last = [
    ...(!isCompared
      ? []
      : commits.length === 0
        ? ['Nothing to push, and nothing to pull as of the last git fetch.']
        : [`${commits.join(', ')}${toPull.length > 0 ? ', as of the last git fetch' : ''}.`]),
    ...some(g.stashes, 'stash', 'stashes').map(text => `${text}.`),
  ]
  return [
    g.isDetached
      ? `Not on a branch, at commit ${name}.`
      : isCompared
        ? `Branch ${name}, compared with ${textOf(g.upstream)}.`
        : `Branch ${name}. ${g.upstream === '' ? 'It has no upstream branch' : `Its upstream ${textOf(g.upstream)} is not in this repository`}, so git can’t tell what is left to push.`,
    files.length === 0 ? 'Nothing uncommitted.' : `Not committed: ${files.join(', ')}.`,
    ...(last.length === 0 ? [] : [last.join(' ')]),
  ]
}

/** The tool counts with one more call of `name`, whatever it is called (`constructor` is no count of its own). */
const withCall = (tools: Tally['tools'], name: string): Tally['tools'] => ({ ...tools, [name]: (Object.hasOwn(tools, name) ? (tools[name] ?? 0) : 0) + 1 })

/** A tally with an edit's change added. */
const withChange = (t: Tally, change: Change): Tally => ({
  ...t,
  added: t.added + change.added,
  removed: t.removed + change.removed,
  files: t.files.includes(change.file) ? t.files : [...t.files, change.file],
})


/** A span of minutes as `15m`, `2h 14m`, or `3d 4h` from a day up. */
const span = (minutes: number): string => {
  const m = Math.max(0, Math.round(minutes))
  if (m >= 24 * 60) {
    const hours = Math.round(m / 60)
    return `${Math.floor(hours / 24)}d ${hours % 24}h`
  }
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}

/** A limit's use as shown, and the % its gauge is filled to. */
type Use = { readonly text: string; readonly fill: number }
/**
 * How a limit's use reads, from its rounded %: 100% is only for a limit that is reached. What rounds to 100 below that is
 * `>99%`, and its gauge isn't full.
 */
const useOf = (rounded: number, isReached: boolean): Use =>
  rounded >= 100 && !isReached ? { text: '>99%', fill: 99 } : { text: `${rounded}%`, fill: rounded }
const useIn = ({ percentUsed }: SessionRateLimit): Use => useOf(Math.round(percentUsed), percentUsed >= 100)

const resetTime = (limit: SessionRateLimit | undefined): number => {
  const at = limit?.resetsAt === undefined ? NaN : Date.parse(limit.resetsAt)
  return Number.isFinite(at) ? at : NaN
}

/**
 * Whether a window has reset since its reading, which comes with each of Claude's answers. Its figures are old news then:
 * they show as a dash, not as 0 %, since another device may have used the new window already.
 */
const isOver = (limit: SessionRateLimit | undefined, now: number): boolean => now >= resetTime(limit)

/** Time until a window resets, as `2h 14m` or `3d 4h`; null without a reset time. */
const untilReset = (limit: SessionRateLimit | undefined, now: number): string | null => {
  const at = resetTime(limit)
  return Number.isFinite(at) ? span((at - now) / 60_000) : null
}

/** The 5h pace, or the 7d budget, as drawn: a word, a value and its level. */
type Pace = { readonly word: string; readonly value: string; readonly tint: Level }

const MINUTE_MS = 60_000
const FIVE_HOURS = 5 * 60
/** Before this many minutes of a window the rate is mostly noise: the pace shows a dash. */
const PACE_AFTER = 10

/**
 * The 5h window at its current rate: the % it ends at (`pace 54%`), or, when that rate reaches 100 % before the
 * reset, the time until it does (`limit in 2h 0m`, `<1m` under a minute). Just at the reset is not before it: `pace 100%`.
 * The window began 5 hours before its reset.
 */
const paceOf = (limit: SessionRateLimit | undefined, now: number, s: Settings): Pace => {
  const unknown: Pace = { word: 'pace', value: '—', tint: UNKNOWN }
  const at = resetTime(limit)
  if (limit === undefined || !Number.isFinite(at)) return unknown
  if (isOver(limit, now)) return unknown
  const used = limit.percentUsed
  if (used >= 100) return { word: 'limit', value: 'reached', tint: RED }
  // In whole milliseconds: in minutes, floating point puts a rate that ends at just 100 % a hair above or below it.
  const elapsed = FIVE_HOURS * MINUTE_MS - (at - now)
  if (elapsed < PACE_AFTER * MINUTE_MS) return unknown
  const atReset = (used * FIVE_HOURS * MINUTE_MS) / elapsed
  if (atReset > 100) {
    const toLimit = Math.round(((100 - used) * elapsed) / used)
    return { word: 'limit in', value: toLimit < MINUTE_MS ? '<1m' : span(toLimit / MINUTE_MS), tint: RED }
  }
  const projected = Math.round(atReset)
  return { word: 'pace', value: `${projected}%`, tint: level(projected, s) }
}

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** The budget's colors, in % a day: green from an even seventh of the limit, red below half of that. */
const EVEN_DAY = 14
const LOW_DAY = 7

/** A 7d window that still runs: what is left of its limit, for how many days, and how much was used a day so far. */
type Week = {
  /** % left, not rounded; 0 only at the limit. */
  readonly left: number
  readonly daysLeft: number
  /** % left for each day until the reset, on the last day all of it. */
  readonly perDay: number
  /** % used a day since the window began, 7 days before its reset; null in its first day, when that is mostly noise. */
  readonly rate: number | null
}
/**
 * Rounded down to `decimals`: what is left never reads as more than it is. A figure that floating point puts a hair below
 * a round one (14.999999999999998) is that round one.
 */
const down = (n: number, decimals = 0): number => Math.floor(n * 10 ** decimals + 1e-9) / 10 ** decimals
/** Null without a reading or a reset time, and once the window is over. */
const weekOf = (limit: SessionRateLimit | undefined, now: number): Week | null => {
  const daysLeft = (resetTime(limit) - now) / DAY_MS
  if (limit === undefined || !(daysLeft > 0)) return null
  const left = Math.max(0, 100 - limit.percentUsed)
  const daysGone = 7 - daysLeft
  return { left, daysLeft, perDay: left / Math.max(1, daysLeft), rate: daysGone < 1 ? null : limit.percentUsed / daysGone }
}

/**
 * What can be used of the 7d limit each day until the reset, rounded down: `budget 16%/day`. No forecast like the 5h
 * pace: days are too uneven for one to come true.
 */
const budgetOf = (week: Week | null): Pace => {
  if (week === null) return { word: 'budget', value: '—', tint: UNKNOWN }
  if (week.left === 0) return { word: 'limit', value: 'reached', tint: RED }
  const perDay = down(week.perDay)
  return { word: 'budget', value: perDay < 1 ? '<1%/day' : `${perDay}%/day`, tint: perDay >= EVEN_DAY ? GREEN : perDay >= LOW_DAY ? YELLOW : RED }
}

/** The day a time to come is on: `today`, `tomorrow`, else `on Sunday`. */
const dayAhead = (time: number, now: number): string => {
  const day = new Date(time)
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  if (day.toDateString() === new Date(now).toDateString()) return 'today'
  return day.toDateString() === tomorrow.toDateString() ? 'tomorrow' : `on ${WEEKDAYS[day.getDay()]}`
}

/** The tokens in, split into what the prompt cache didn't hold and what it did: 0% or 100% only for none or all. */
const cachedWords = ({ input, cached }: Tally): string[] => {
  if (input === 0) return []
  const share = Math.round((cached / input) * 100)
  const shown = cached === 0 || cached === input ? share : Math.min(99, Math.max(1, share))
  return [
    `In: ${withCommas(input - cached)} new + ${withCommas(cached)} cached (${shown}%). ` +
      'Cached is the chat so far: Claude reads it again on every call, at a much lower price.',
  ]
}

/** The budget in words, under the line that says how much is used. */
const weekWords = (week: Week | null, now: number): string[] => {
  if (week === null) return ['No reset time was reported, so the budget can’t be told.']
  const { left, daysLeft, rate } = week
  const perDay = down(week.perDay)
  if (left === 0) return ['The limit is reached.']
  // With the reading's decimal, so that it agrees with the budget: on the last day `9.6% left` is `9%/day`.
  const what = `${left < 1 ? 'Less than 1' : down(left, 1)}% left for ${span(daysLeft * 24 * 60)}`
  const aDay = daysLeft <= 1 || left < 1 ? '' : perDay < 1 ? ': less than 1% a day' : `: about ${perDay}% a day`
  const soFar = rate === null || rate === 0 ? '' : ` So far you used ${rate < 1 ? 'less than 1' : `about ${Math.round(rate)}`}% a day.`
  const daysToLimit = rate === null || rate === 0 ? Infinity : left / rate
  // A hair too fast isn't said: both figures would be the same.
  const isTooFast = daysToLimit < daysLeft && Math.round(rate ?? 0) > perDay
  return [
    `${what}${aDay}.${soFar}`,
    ...(isTooFast ? [`If you go on like that, you reach the limit ${dayAhead(now + daysToLimit * DAY_MS, now)}.`] : []),
  ]
}

const windowOf = (limits: readonly SessionRateLimit[], kind: string): SessionRateLimit | undefined =>
  limits.find(limit => limit.kind === kind)

/**
 * A transcript is read in pieces of this size. One `$.fs.read` returns 4 MiB at most, counted after a character cut at an
 * edge became U+FFFD, which is longer: a piece stays well below.
 */
const PIECE = 3 * 1024 * 1024

/** Calls `onLine` with each line of a file, a line cut between two pieces joined first. */
const eachLine = async ($: EngineInterface, path: string, onLine: (line: string) => void): Promise<void> => {
  let rest = ''
  for (let offset = 0; ; offset += PIECE) {
    const piece = await $.fs.read(path, { offset, length: PIECE })
    if (piece === '') break
    const lines = (rest + piece).split('\n')
    rest = lines.pop() ?? ''
    lines.forEach(onLine)
  }
  if (rest !== '') onLine(rest)
}

/** A transcript row as far as it is read here. */
type Row = {
  type?: unknown
  toolUseResult?: unknown
  timestamp?: unknown
  isMeta?: unknown
  isSidechain?: unknown
  origin?: { kind?: unknown }
  promptSource?: unknown
  toolDenialKind?: unknown
  toolDenialBeforeRun?: unknown
  attachment?: { type?: unknown; commandMode?: unknown; origin?: { kind?: unknown } }
  message?: { id?: unknown; model?: unknown; usage?: Record<string, unknown> & { cache_creation?: Record<string, unknown> }; content?: unknown }
} | null

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

type Block = { type?: unknown; id?: unknown; name?: unknown; text?: unknown; tool_use_id?: unknown; content?: unknown } | null
const blocksOf = (content: unknown): readonly Block[] => (Array.isArray(content) ? (content as Block[]) : [])

/** A slash command's row, a skill's too: the text Claude Code wraps around what was typed. */
const isCommandText = (content: unknown): boolean => {
  const text = typeof content === 'string' ? content : blocksOf(content).find(block => block?.type === 'text')?.text
  return typeof text === 'string' && /^<command-(name|message)>/.test(text)
}

/**
 * Whether the time up to this row was no work of Claude's. Reopening a chat adds rows to an old turn, dated then: an
 * answer by no model (`<synthetic>`), and a result for a call the closing cut off. And a person was asked: a question
 * of Claude's (`questions` has their ids), a permission they refused. Not a call they stopped while it ran.
 */
const isAfterIdle = (row: NonNullable<Row>, questions: ReadonlySet<unknown>): boolean => {
  if (row.message?.model === '<synthetic>') return true
  if (row.toolDenialKind === 'user-rejected' && row.toolDenialBeforeRun === true) return true
  return blocksOf(row.message?.content).some(
    block =>
      block?.type === 'tool_result' &&
      (questions.has(block.tool_use_id) || (typeof block.content === 'string' && block.content.startsWith('[Tool call interrupted: the session ended'))),
  )
}

/**
 * The session's totals so far, from its transcript file and its subagents'
 * (`<session>/subagents/*.jsonl`). A message is written as one row per content
 * block, each carrying the message's usage, so each message id counts once: at
 * its largest, since a first row can come before the answer's last count. Rejects when the
 * transcript is there but can't be read.
 */
const fromTranscript = async ($: EngineInterface, transcriptPath: string): Promise<Omit<Tally, 'session'>> => {
  const { session: _none, ...zero } = EMPTY
  let totals: Omit<Tally, 'session'> = { ...zero, files: [], tools: {} }
  const seen = new Map<string, { input: number; cached: number; output: number }>()
  // A turn of the main loop: from the row that started it to its last answer or tool result, less the idle time in it.
  let turn: { from: number; to: number; idle: number } | undefined
  /** Claude's questions to the person, by their calls' ids. */
  const questions = new Set<unknown>()
  const endTurn = () => {
    const worked = turn === undefined ? 0 : turn.to - turn.from - turn.idle
    if (worked > 0) {
      totals.workedMs += worked
      totals.lastTurnMs = worked
    }
    turn = undefined
  }
  const parse = (line: string): Row => {
    try {
      return JSON.parse(line)
    } catch {
      return null
    }
  }
  /** The main transcript's rows: prompts, and turns' times. */
  const step = (line: string) => {
    if (!line.includes('"user"') && !line.includes('"assistant"') && !line.includes('"queued_command"')) return
    const row = parse(line)
    if (row === null || row.isSidechain === true || row.isMeta === true) return
    const at = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN
    const content = row.message?.content
    if (row.type === 'attachment') {
      // A prompt typed while Claude worked joins the running turn, as a row of its own kind.
      const queued = row.attachment
      if (queued?.type === 'queued_command' && queued.commandMode === 'prompt' && queued.origin?.kind === 'human') totals.prompts++
      return
    }
    if (row.type === 'user') {
      // A turn starts with a prompt (any sender's) or a slash command; a tool result goes on within one.
      const isCommand = isCommandText(content)
      if (row.origin !== undefined || row.promptSource !== undefined || isCommand) {
        endTurn()
        if (Number.isFinite(at)) turn = { from: at, to: at, idle: 0 }
        // Some of the person's prompts in an app carry no origin, only where they came from.
        const isPerson = row.origin === undefined ? row.promptSource === 'sdk' : row.origin.kind === 'human'
        if (isPerson && !isCommand) totals.prompts++
        return
      }
    }
    const blocks = blocksOf(content)
    for (const block of row.type === 'assistant' ? blocks : []) {
      if (block?.type === 'tool_use' && block.name === 'AskUserQuestion') questions.add(block.id)
    }
    const isAnswer = row.type === 'assistant' || blocks.some(block => block?.type === 'tool_result')
    if (!isAnswer || turn === undefined || !(at > turn.to)) return
    if (isAfterIdle(row, questions)) turn.idle += at - turn.to
    turn.to = at
  }
  const toolIds = new Set<string>()
  const counted = new Set<string>()
  /** Any transcript's rows, subagents' too: tokens, tool calls, and the edits' changes. */
  const add = (line: string) => {
    if (line.includes('"tool_use"')) {
      for (const block of blocksOf(parse(line)?.message?.content)) {
        if (block?.type !== 'tool_use' || typeof block.name !== 'string') continue
        const id = typeof block.id === 'string' ? block.id : ''
        if (id !== '' && toolIds.has(id)) continue // a row written again
        toolIds.add(id)
        totals.tools = withCall(totals.tools, block.name)
      }
    }
    if (line.includes('"toolUseResult"')) {
      for (const change of changesOf(parse(line)?.toolUseResult, counted)) {
        const { session: _, ...changed } = withChange({ session: '', ...totals }, change)
        totals = changed
      }
    }
    if (!line.includes('"usage"')) return
    const row = parse(line)
    const message = row?.message
    if (row?.type !== 'assistant' || typeof message?.id !== 'string' || message.usage === undefined) return
    const used = message.usage
    const before = seen.get(message.id) ?? { input: 0, cached: 0, output: 0 }
    const now = {
      input: Math.max(before.input, count(used.input_tokens) + count(used.cache_read_input_tokens) + count(used.cache_creation_input_tokens)),
      cached: Math.max(before.cached, count(used.cache_read_input_tokens)),
      output: Math.max(before.output, count(used.output_tokens)),
    }
    seen.set(message.id, now)
    totals.input += now.input - before.input
    totals.cached += now.cached - before.cached
    totals.output += now.output - before.output
  }

  if (transcriptPath === '') return totals // a session that keeps no transcript on this machine
  try {
    await eachLine($, transcriptPath, line => {
      add(line)
      step(line)
    })
  } catch (error) {
    // None yet: a new session writes it with its first message. Any other failure may pass (a lock, a scanner).
    const isMissing = /ENOENT/.test(String(error)) || !(await $.fs.exists(transcriptPath).catch(() => true))
    if (!isMissing) throw error
    return { ...zero, files: [], tools: {} }
  }
  endTurn()
  const folder = `${transcriptPath.replace(/\.jsonl$/, '')}/subagents`
  const files = await $.fs.list(folder).catch(() => [])
  for (const file of files) {
    if (file.kind === 'file' && file.name.endsWith('.jsonl')) {
      await eachLine($, `${folder}/${file.name}`, add).catch(() => undefined)
    }
  }
  return totals
}

/** Live counts so far, in this load of the module: one that comes while a transcript is read has it read again. */
const live = { count: 0 }
/** The transcript being read, and how often in a row this session's could not be. */
const reading: { session: string; done: Promise<void> | undefined; failures: number; failedAt: number } = { session: '', done: undefined, failures: 0, failedAt: 0 }
/** Failed reads of one session's transcript before its totals start from 0: a file never readable isn't read for ever. */
const MOST_FAILURES = 5
/** Failures closer than this count as one (the checks are 15 seconds apart). */
const TRY_GAP = 10_000

/** Reads the session's totals from its transcript, unless they are already this session's. Rejects when it can't yet. */
const seed = async ($: EngineInterface, session: string, transcriptPath: string): Promise<void> => {
  if ((await read($, tokens)).session === session) return // a hot reload or a compaction: keep counting
  if (reading.session !== session) Object.assign(reading, { session, done: undefined, failures: 0, failedAt: 0 })
  // Two checks at once share one read: the later one would undo what was counted since the first.
  reading.done ??= readTotals($, session, transcriptPath).finally(() => {
    if (reading.session === session) reading.done = undefined
  })
  return reading.done
}

const readTotals = async ($: EngineInterface, session: string, transcriptPath: string): Promise<void> => {
  let counted: Omit<Tally, 'session'> = EMPTY
  let isGivenUp = false
  for (let i = 0; i < 3; i++) {
    const before = live.count
    try {
      counted = await fromTranscript($, transcriptPath)
    } catch (error) {
      // Several events can ask within a moment: together they are one try.
      const now = await $.clock.now()
      if (now - reading.failedAt >= TRY_GAP) Object.assign(reading, { failedAt: now, failures: reading.failures + 1 })
      if (reading.failures < MOST_FAILURES) throw error // the next check tries again
      isGivenUp = true
      break
    }
    if (live.count === before) break
  }
  if (reading.session !== session) return // another session was asked for meanwhile
  // Given up: what was counted live since the mod loaded is all there is (it has no session's name yet).
  await update($, tokens, (t): Tally => (t.session === session ? t : { ...(isGivenUp && t.session === '' ? t : counted), session }))
}

/** How much of the transcript's end is read for the session's name. */
const TAIL = 256 * 1024

/**
 * The session's name from the end of its transcript, where Claude Code keeps writing it: the person's rename
 * (`custom-title`) over the generated one (`ai-title`). Read here as well as from the prompt event, which another plugin
 * may keep from this one.
 */
const titleFromTranscript = async ($: EngineInterface, transcriptPath: string): Promise<void> => {
  // Read only while the name is on the bar.
  if (transcriptPath === '' || !(await read($, layout)).some(item => item.id === 'title' && item.on)) return
  const { size } = await $.fs.stat(transcriptPath)
  const tail = await $.fs.read(transcriptPath, { offset: Math.max(0, size - TAIL), length: TAIL })
  let generated = ''
  let given = ''
  for (const line of tail.split('\n')) {
    if (!line.includes('-title"')) continue
    try {
      const row = JSON.parse(line) as { type?: unknown; aiTitle?: unknown; customTitle?: unknown }
      if (row.type === 'ai-title' && typeof row.aiTitle === 'string') generated = row.aiTitle
      if (row.type === 'custom-title' && typeof row.customTitle === 'string') given = row.customTitle
    } catch {
      // the first line of the tail may be cut
    }
  }
  const title = clean(given !== '' ? given : generated)
  if (title !== '') await update($, running, now => (now.title === title ? now : { ...now, title }))
}

/** The session's name, as `titleFromTranscript` reads it for the session on now. */
const followTitle = async ($: EngineInterface): Promise<void> => {
  const { transcriptPath } = await $.session.info()
  await titleFromTranscript($, transcriptPath)
}

/**
 * The session whose name and effort `running` has, and the model /model had set when last looked. A /resume tells its new
 * session before `$.session.id()` does: until `leavingUntil`, the old id (`leaving`) is no switch back.
 */
const known = { session: '', model: '', leaving: '', leavingUntil: 0 }

/** Reads the session's totals if they are another session's: a /clear or a switch whose start event never came. */
const followSession = async ($: EngineInterface): Promise<void> => {
  const [session, { transcriptPath }] = await Promise.all([$.session.id(), $.session.info()])
  if (known.session !== session) {
    if (session === known.leaving && (await $.clock.now()) < known.leavingUntil) return
    const isSwitch = known.session !== ''
    known.session = session
    // The last chat's name and effort go with it.
    if (isSwitch) await update($, running, now => ({ ...now, effort: '', title: '' }))
  }
  await seed($, session, transcriptPath)
}

/** Shows a model just chosen (/model, a picker) before its first request. Not each time: a fallback answering stays shown. */
const followModel = async ($: EngineInterface): Promise<void> => {
  const model = await $.session.model()
  const isSwitch = known.model !== '' && model !== '' && model !== known.model
  known.model = model
  if (isSwitch) await update($, running, now => ({ ...now, model }))
}

/** What the auto-compact point was last asked for. */
const asked = { session: '', model: '', window: 0, tokens: 0 }

/**
 * Asks Claude Code where it compacts the conversation by itself: at each start, for a new model, and when the context moved by 5 % of its
 * window or `isFresh` says so, since the answer has the whole context estimated (on this computer). NEVER when that is
 * off, 0 when this version doesn't tell.
 */
const followCompaction = async ($: EngineInterface, isFresh = false): Promise<number> => {
  const [{ context }, session, model] = await Promise.all([$.session.usage(), $.session.id(), $.session.model().catch(() => '')])
  const { tokens, window } = context
  if (tokens === undefined) return read($, compactAt) // nothing to compact yet
  const isKnown = asked.session === session && asked.model === model && asked.window === window && Math.abs(tokens - asked.tokens) < window * 0.05
  if (isKnown && !isFresh) return read($, compactAt)
  const last = { ...asked }
  Object.assign(asked, { session, model, window, tokens }) // before the answer: a check meanwhile doesn't ask as well
  const answer = await $.session.usage({ breakdown: 'summary' }).catch(() => undefined)
  if (answer === undefined) {
    Object.assign(asked, last) // not answered: the last point stands, and the next check asks again
    return read($, compactAt)
  }
  const breakdown = answer.context.breakdown
  const point = breakdown === undefined ? 0 : breakdown.isAutoCompactEnabled ? count(breakdown.autoCompactThreshold) : NEVER
  if ((await read($, compactAt)) !== point) await update($, compactAt, () => point)
  return point
}

/**
 * One look at git at a time: in a slow repository they would pile up. One asked for meanwhile follows it. One that takes
 * longer than GIT_PATIENCE is given up: the next takes its `turn`, and its late answer is not used.
 */
const gitCheck = { since: 0, isWanted: false, turn: 0 }
const GIT_PATIENCE = 2 * 60_000

/** Asks git about the session's folder, while the branch is shown: the branch, and what isn't committed or pushed. */
const refreshRepo = async ($: EngineInterface, startFolder: string): Promise<void> => {
  if (!(await read($, layout)).some(item => item.id === 'branch' && item.on)) return
  const now = await $.clock.now()
  gitCheck.isWanted = true
  if (gitCheck.since > 0 && now - gitCheck.since < GIT_PATIENCE) return
  const turn = ++gitCheck.turn
  gitCheck.since = now
  try {
    while (gitCheck.isWanted && gitCheck.turn === turn) {
      gitCheck.isWanted = false
      const seen = await lookAtRepo($, startFolder)
      if (seen !== undefined && gitCheck.turn === turn) await update($, repo, () => seen)
    }
  } finally {
    if (gitCheck.turn === turn) gitCheck.since = 0
  }
}

const lookAtRepo = async ($: EngineInterface, startFolder: string): Promise<Repo | undefined> => {
  let next: Repo = { ...NO_REPO, known: true }
  try {
    // Where the session is now: /cd and a worktree move it.
    const folder = await $.session.root().catch(() => startFolder)
    if (folder === '') return undefined
    const copy = await $.vcs.detect({ path: folder })
    if (copy !== null) {
      const status = await $.vcs.status({ path: copy.root }).catch(() => undefined)
      // `$.vcs.status` doesn't tell what is staged, to pull or stashed. It answers for a trusted folder only, so git itself is
      // run (a repository's own settings can name programs) once it did.
      const isGit = copy.vcs === 'git' && status?.changes !== undefined
      const ran = isGit ? await $.process.run(GIT_STATUS, { cwd: copy.root }).catch(() => undefined) : undefined
      next = {
        known: true,
        isRepo: true,
        label: clean(copy.branch ?? (copy.revision ?? '').slice(0, 7)),
        dirty: status?.changes !== undefined && status.changes.length > 0,
        git: ran?.exitCode === 0 ? gitStateOf(ran.stdout) : null,
      }
    }
  } catch {
    // Not asked (no disk, an untrusted folder): shown as no repository.
  }
  return next
}

/** Windows' own PowerShell as WSL sees it: a session's PATH may be without the Windows folders. */
const WSL_POWERSHELL = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'

/**
 * Plays one of the mod's sounds; rejects with the reason it can't. `$.audio.play` has no player on Windows and WSL (it
 * resolves, silent), so there Windows plays the file. On Linux it is silent as well, unless an app takes the clip.
 */
const playSound = async ($: EngineInterface, name: 'warning' | 'reset'): Promise<void> => {
  const asset = `sounds/${name}.wav`
  const { platform } = await $.session.info()
  if (platform !== 'wsl' && platform !== 'windows') return $.audio.play({ asset })
  let file = `${$.plugin.root}/${asset}`
  if (platform === 'wsl') {
    const path = await $.process.run(['wslpath', '-w', file])
    if (path.exitCode !== 0) throw new Error(path.stderr.trim() || 'wslpath failed')
    file = path.stdout.trim()
  }
  // PowerShell ends a '…' text at a curly quote as well: each one in the path is doubled.
  const quoted = file.replace(/['‘’‚‛]/g, '$&$&')
  const play = `$ErrorActionPreference = 'Stop'; (New-Object Media.SoundPlayer '${quoted}').PlaySync()`
  const program = platform === 'wsl' ? WSL_POWERSHELL : 'powershell.exe'
  const { exitCode, stderr } = await $.process.run([program, '-NoProfile', '-NonInteractive', '-Command', play])
  if (exitCode !== 0) throw new Error(stderr.trim().slice(0, 200) || `PowerShell ended with ${exitCode}`)
}

/** Whether the chime is on, as any session last set it. */
const isSoundOn = async ($: EngineInterface): Promise<boolean> => (await $.store.get('sound').catch(() => undefined)) === true

/** The sound beside a toast, if it is on. Not awaited by a check: it takes a second or two, and the toast says it all. */
const chime = ($: EngineInterface, name: 'warning' | 'reset'): void => {
  void (async () => {
    if (await isSoundOn($)) await playSound($, name)
  })().catch(() => undefined)
}

/**
 * Whether an app shows this session. A background run (`claude -p`) has none: it must not chime, nor use up a warning
 * nobody sees. A VS Code session has none in its first moment: the next check finds it.
 */
const isShown = async ($: EngineInterface): Promise<boolean> => {
  try {
    return (await $.session.surfaces()).length > 0
  } catch {
    return true // can't be told: better a warning too many
  }
}

/** Each limit's reset time as last seen in this load of the module, and whether its toast was shown. */
const resets = new Map<string, { at: number; isDone: boolean }>()

/**
 * A toast when a limit's reset time passes while the session is open; none for one that passed before it was first
 * seen. A new reset time (the next window) starts watching again.
 */
const watchResets = async ($: EngineInterface, isOn: boolean): Promise<void> => {
  if (!isOn || !(await isShown($))) return
  const [usage, now] = await Promise.all([$.session.usage(), $.clock.now()])
  let isHeard = false
  for (const [kind, name] of [['five_hour', '5-hour'], ['seven_day', '7-day']] as const) {
    const at = resetTime(windowOf(usage.rateLimits, kind))
    const seen = resets.get(kind)
    const isSame = seen !== undefined && Math.abs(seen.at - at) < SAME_WINDOW // its time may have moved by a moment
    const isDue = seen !== undefined && !seen.isDone && now >= (isSame ? at : seen.at)
    const seenAt = seen?.at ?? 0
    if (isDue) await $.ui.toast(`Your ${name} limit has reset. Full budget again.`)
    if (Number.isFinite(at) && (seen === undefined || seen.at !== at)) resets.set(kind, { at, isDone: isSame ? seen.isDone || isDue : now >= at })
    else if (isDue && seen !== undefined) seen.isDone = true
    // Every open session shows the toast; one of them plays the sound.
    if (isDue && (await isSoundOn($)) && (await claimWindow($, `chime-${kind}`, seenAt))) isHeard = true
  }
  if (isHeard) chime($, 'reset')
}

/** How long a warning stays (every app draws the plugin's name beside a toast, so its text doesn't repeat it): longer than a toast's usual 4 seconds, as it is read once. */
const WARNING_MS = 10_000
/**
 * Reset times closer than this are one window's: the service may move one by a moment. No wider: a second account's window
 * can reset minutes after the first one's, and nothing but the time tells them apart.
 */
const SAME_WINDOW = 5 * 60_000
/** The context warns again once it fell this many points below the threshold (a compaction, a /clear). */
const REFILLED = 10
/** What this load of the module has warned of: each limit's window, by its reset time, and the session whose context is full. */
const warned = { windows: new Map<string, number>(), context: '' }
/** Presses of the ⚙ pane's two switches: a check that began reading the store before one doesn't undo it. */
const presses = { count: 0 }

/**
 * Whether this session is the one to warn of a limit's window: not when another session has, by the reset time kept in
 * `$.store`. Of two sessions asking at once, one write wins. A store that can't be used doesn't hold a warning back.
 */
const claimWindow = async ($: EngineInterface, kind: string, at: number): Promise<boolean> => {
  try {
    const held = await $.store.get(`warned-${kind}`, { isVersioned: true })
    if (typeof held.value === 'number' && Math.abs(held.value - at) < SAME_WINDOW) return false
    return (await $.store.set(`warned-${kind}`, at, { ifVersion: held.version })).isSet
  } catch {
    return true
  }
}

/** Reads the switches as any session last set them; nothing saved is warnings on, sound off. False when one was pressed meanwhile. */
const readSwitches = async ($: EngineInterface): Promise<boolean> => {
  const before = presses.count
  const isOn = (await $.store.get('warnings').catch(() => undefined)) !== false
  const isLoud = await isSoundOn($)
  if (presses.count !== before) return false // what was read is old
  if ((await read($, warnings)) !== isOn) await update($, warnings, () => isOn)
  if ((await read($, sound)) !== isLoud) await update($, sound, () => isLoud)
  return true
}

/**
 * A toast when the 5h or the 7d usage reaches the red threshold, or the context nears auto-compact (that threshold, with
 * auto-compact off): once per window over all sessions,
 * and once per session's context until it was emptied. What was warned of is noted before anything is awaited, so two
 * checks at once show one toast.
 */
const watchLimits = async ($: EngineInterface, s: Settings): Promise<void> => {
  if (!(await read($, warnings)) || !(await isShown($))) return
  const [usage, now, session] = await Promise.all([$.session.usage(), $.clock.now(), $.session.id()])
  let isWarned = false
  for (const [kind, name] of [['five_hour', '5-hour'], ['seven_day', '7-day']] as const) {
    const limit = windowOf(usage.rateLimits, kind)
    const at = resetTime(limit)
    const percent = Math.round(limit?.percentUsed ?? 0) // as the bar rounds it, so the toast comes as the figure turns red
    // Without a reset time the window can't be told from the next; one that is over is old news.
    if (limit === undefined || percent < s.alertAt || !Number.isFinite(at) || at <= now) continue
    if (Math.abs((warned.windows.get(kind) ?? 0) - at) < SAME_WINDOW) continue
    warned.windows.set(kind, at)
    if (!(await claimWindow($, kind, at))) continue
    const pace = kind === 'five_hour' ? paceOf(limit, now, s) : undefined
    const next = pace?.word === 'limit in' ? `At this rate you reach the limit in ${pace.value}.` : `It resets in ${untilReset(limit, now)}.`
    const text = limit.percentUsed >= 100 ? `You reached your ${name} limit.` : `Your ${name} usage is at ${useIn(limit).text}.`
    await $.ui.toast(`${text} ${next}`, { timeoutMs: WARNING_MS })
    isWarned = true
  }
  const context = contextState(usage.context, await read($, compactAt), s)
  if (context.isDue && warned.context !== session) {
    warned.context = session
    const point = await followCompaction($, true) // auto-compact may have been turned on or off since
    if (contextState(usage.context, point, s).isDue) {
      const until = point > 0 ? ` and Claude Code compacts it at about ${Math.round((point / usage.context.window) * 100)}%` : ''
      await $.ui.toast(`The context is at ${usage.context.percent ?? 0}%${until}. Finish this task or start a new chat soon.`, { timeoutMs: WARNING_MS })
      isWarned = true
    } else warned.context = ''
  } else if (context.isRefilled && warned.context === session) warned.context = ''
  if (isWarned) chime($, 'warning') // one for all of them
}

/** Tries of a change to a saved value while other sessions save theirs in between. */
const MOST_TRIES = 6

/**
 * Applies a change to a value every session shares in `$.store`, on top of what was saved last. `how` returning what it
 * was given saves nothing. Rejects when it can't be read or saved.
 */
const changeKept = async <T,>($: EngineInterface, key: string, of: (stored: unknown) => T, how: (now: T) => T): Promise<void> => {
  for (let tries = 0; tries < MOST_TRIES; tries++) {
    const held = await $.store.get(key, { isVersioned: true })
    const now = of(held.value)
    const next = how(now)
    if (next === now || (await $.store.set(key, next, { ifVersion: held.version })).isSet) return
  }
  throw new Error('another session keeps changing it')
}

/** The limits whose windows are kept, each list under its own `key` in `$.store`: a click on `item` shows the last `shown`. */
const KEPT = [
  { kind: 'five_hour', item: 'five', key: 'history', name: '5-hour', ms: 5 * HOUR_MS, shown: 5 },
  { kind: 'seven_day', item: 'seven', key: 'weeks', name: '7-day', ms: 7 * DAY_MS, shown: 4 },
] as const
type Kept = (typeof KEPT)[number]

/** The kept windows, newest first, without what makes no sense. */
const pastOf = (stored: unknown): readonly Past[] =>
  (Array.isArray(stored) ? (stored as unknown[]) : [])
    .flatMap((entry): Past[] => {
      const { at, percent, full } = (entry ?? {}) as { at?: unknown; percent?: unknown; full?: unknown }
      if (typeof at !== 'number' || typeof percent !== 'number') return []
      return [{ at, percent: Math.min(100, Math.max(0, Math.round(percent))), ...(typeof full === 'number' ? { full } : {}) }]
    })
    .sort((a, b) => b.at - a.at)

/** The reading of each limit this load of the module kept last: one no higher needs no look at the store. */
const noted = new Map<string, { at: number; percent: number; isFull: boolean }>()

/**
 * Keeps the highest reading of a limit's window for the list of earlier windows. The figures only grow within a window, so a
 * lower one is an old one, of a session left open.
 */
const keepWindow = async ($: EngineInterface, { kind, key, shown }: Kept): Promise<void> => {
  const [usage, now] = await Promise.all([$.session.usage(), $.clock.now()])
  const limit = windowOf(usage.rateLimits, kind)
  const at = resetTime(limit)
  if (limit === undefined || !(at > now)) return // no reset time tells no window; one that is over was kept while it ran
  const percent = Math.min(100, Math.round(limit.percentUsed))
  const isFull = limit.percentUsed >= 100 // 99.6 % is kept as 100 as well: `full` tells the two apart
  const isSame = (other: number) => Math.abs(other - at) < SAME_WINDOW
  const last = noted.get(kind)
  if (last !== undefined && isSame(last.at) && percent <= last.percent && (last.isFull || !isFull)) return
  await changeKept($, key, pastOf, list => {
    const kept = list.find(one => isSame(one.at))
    if (kept !== undefined && percent <= kept.percent && (kept.full !== undefined || !isFull)) return list
    const full = kept?.full ?? (isFull ? now : undefined)
    const newest: Past = { at, percent: Math.max(percent, kept?.percent ?? 0), ...(full === undefined ? {} : { full }) }
    const all = [newest, ...list.filter(one => one !== kept)].sort((a, b) => b.at - a.at)
    // Beside the windows to show, those still running: one for each account used.
    return [...all.filter(one => one.at > now).slice(0, shown), ...all.filter(one => one.at <= now).slice(0, shown)]
  })
  noted.set(kind, { at, percent, isFull })
}

/** The checks a new measurement calls for: where auto-compact comes, for the context's color, and the warnings. */
const watch = async ($: EngineInterface, s: Settings): Promise<void> => {
  for (const kept of KEPT) await keepWindow($, kept).catch(() => undefined) // the next check tries again
  if (!(await readSwitches($))) return // the next check reads them again
  // Only for someone to see: the context's color on the bar, or its warning.
  const isUsed = (await read($, warnings)) || (await read($, layout)).some(item => item.id === 'ctx' && item.on)
  if (isUsed && (await isShown($))) await followCompaction($).catch(() => undefined)
  await watchLimits($, s)
}

/**
 * Applies a change to the bar and saves it. It is made to the layout saved last, not to the one this session has: another
 * session's change stays. Tells the layouts before and after it, and whether the change made a difference.
 */
const saveLayout = async ($: EngineInterface, how: (list: Layout) => Layout): Promise<{ before: Layout; after: Layout; isChanged: boolean }> => {
  for (let tries = 0; ; tries++) {
    const held = await $.store.get('layout', { isVersioned: true }).catch(() => undefined)
    const before = Array.isArray(held?.value) ? layoutOf(held.value) : await read($, layout)
    const next = how(before)
    const isChanged = !isSameBar(before, next)
    if (isChanged) {
      try {
        // Not readable just now: saved as it is here, with no version to compare.
        const isSet = held === undefined ? (await $.store.set('layout', next), true) : (await $.store.set('layout', next, { ifVersion: held.version })).isSet
        if (!isSet && tries < 5) continue // another session saved in between: again, on top of its change
        if (!isSet) throw new Error('another session keeps changing it')
      } catch (error) {
        await $.ui.toast(clean(`The bar could not be saved, so this change is for this session only: ${reasonOf(error).slice(0, 200)}`), { timeoutMs: WARNING_MS })
      }
    }
    await update($, layout, () => next)
    return { before, after: next, isChanged }
  }
}

/** Closes what the ⚙ pane was asking: to reset the bar, a preset's name, to delete one. */
const closeQuestions = async ($: EngineInterface): Promise<void> => {
  await update($, confirm, () => false)
  await update($, naming, () => false)
  await update($, dropping, () => '')
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** What a drawing site gives the items: the cells across, and whether their labels take clicks. */
type SceneOptions = { readonly columns: number; readonly isClickable: boolean }

/**
 * The items as the bar draws them, for any site that shows them (the bar, the ⚙ pane's samples): the items shown, how
 * they fit in `opts.columns`, their figures and a drawing of each, and their details in words.
 */
const sceneOf = async ($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], settings: Settings, opts: SceneOptions) => {
  const shown = (await read($, layout)).filter(item => item.on).map(item => item.id)

  await read($, tick)
  // Totals another session kept (a /clear whose start event never reached this mod) show as this session's zeros
  // until followSession reads its transcript.
  const kept = await read($, tokens)
  const session = await $.session.id().catch(() => kept.session)
  const used: Tally = kept.session === session || kept.session === '' ? kept : { ...EMPTY, session }
  const usage = await $.session.usage()
  const now = await $.clock.now()

  // Asked only while shown: the agents.
  const agents = shown.includes('agents') ? await $.agent.list().catch(() => []) : []
  const servers = shown.includes('mcp')
    ? ((await $.state.get({ plugin: 'engine', key: 'servers' }).catch(() => undefined))?.value ?? undefined)
    : undefined
  const live = (servers ?? []).filter(server => server.state !== 'disabled')

  const ctx = usage.context.percent
  const five = windowOf(usage.rateLimits, 'five_hour')
  const seven = windowOf(usage.rateLimits, 'seven_day')
  const isFiveOver = isOver(five, now)
  const isSevenOver = isOver(seven, now)
  const fivePct = five === undefined || isFiveOver ? undefined : Math.round(five.percentUsed)
  const sevenPct = seven === undefined || isSevenOver ? undefined : Math.round(seven.percentUsed)
  // The colors go by the rounded %, as the warnings do; what is shown says 100% only at the limit.
  const fiveUse = five === undefined || isFiveOver ? undefined : useIn(five)
  const sevenUse = seven === undefined || isSevenOver ? undefined : useIn(seven)
  const reset = isFiveOver ? null : untilReset(five, now)
  const point = await read($, compactAt)
  const ctxTint = contextState(usage.context, point, settings).tint
  const pace = paceOf(five, now, settings)
  const week = weekOf(seven, now)
  const budget = budgetOf(week)

  const here = await read($, repo)
  // The model before the first request: the session's, as /model sets it.
  const kept_ = await read($, running)
  const model = kept_.model !== '' ? kept_.model : await $.session.model().catch(() => '')
  const now_: Running = { model: clean(model), effort: clean(kept_.effort), title: clean(kept_.title) }
  // Outside a git repository the branch item leaves the bar (the ⚙ pane still lists it).
  const onBar = shown.filter(id => id !== 'branch' || !(here.known && !here.isRepo))
  const figures: Figures = {
    // The window's size (1M, 200k), for the details: the % is of the whole window, not of the room before auto-compact.
    window: usage.context.window > 0 ? compact(usage.context.window) : '',
    ctx: ctx === undefined ? '—' : `${ctx}%`,
    input: used.input,
    output: used.output,
    five: fiveUse?.text ?? '—',
    hasGauge: fivePct !== undefined,
    reset,
    pace,
    seven: sevenUse?.text ?? '—',
    sevenReset: sevenPct === undefined ? null : untilReset(seven, now),
    budget,
    time: span((now - usage.startedAt) / 60_000),
    worked: span(used.workedMs / 60_000),
    prompts: used.prompts,
    edits: {
      added: `+${used.added}`,
      removed: `−${used.removed}`,
      files: `${used.files.length} ${used.files.length === 1 ? 'file' : 'files'}`,
    },
    branch: { ...branchOf(here), label: cut(branchOf(here).label, BRANCH_CELLS) },
    clock: clockOf(now),
    last: used.lastTurnMs === null ? '—' : duration(used.lastTurnMs),
    cost: usage.cost === undefined ? '—' : money(usage.cost.usd),
    agents: agents.filter(agent => isAtWork(agent.status)).length,
    mcp: servers === undefined ? null : { working: live.filter(server => server.state === 'connected').length, total: live.length },
    tools: Object.values(used.tools).reduce((sum, n) => sum + n, 0),
    model: modelName(now_.model),
    effort: now_.effort === '' ? '—' : now_.effort,
    title: titleOf(now_.title),
  }
  /** What a click on an item says, in words: fit to draw, whatever a file, an agent or a server is called. */
  const detailsOf = (id: ItemId): string[] => wordsOf(id).map(clean)
  const wordsOf = (id: ItemId): string[] => {
    const at = (limit: typeof five) => {
      const time = resetTime(limit)
      if (!Number.isFinite(time)) return ''
      const date = new Date(time)
      const sameDay = new Date(time).toDateString() === new Date(now).toDateString()
      const when = sameDay ? clockOf(time) : `${DAYS[date.getDay()]} ${clockOf(time)}`
      return `; resets at ${when}, in ${untilReset(limit, now)}`
    }
    /** A window that has reset: its last reading, and why the bar shows a dash. */
    const over = (name: string, limit: typeof five) => {
      const time = new Date(resetTime(limit))
      const day = time.toDateString() === new Date(now).toDateString() ? '' : `${DAYS[time.getDay()]} `
      return [
        `Your ${name} limit reset at ${day}${clockOf(time.getTime())} (last reading: ${limit === undefined ? '—' : useIn(limit).text}).`,
        'Claude’s next answer brings the new window’s figures.',
      ]
    }
    /** Why a limit shows a dash. The windows come with Claude's answers, and only on a subscription. */
    const noLimit = (name: string) =>
      usage.rateLimits.length > 0
        ? [`Claude’s last answer reported no ${name} limit.`]
        : [
            `No ${name} limit reading yet. It normally appears after Claude’s first answer.`,
            `Using an API key? Then there is no ${name} limit, so this stays empty.`,
          ]
    /** Why the pace shows a dash though the 5h usage is known (see paceOf). */
    const noPace = () => {
      const time = resetTime(five)
      if (!Number.isFinite(time)) return 'No reset time was reported, so the pace can’t be told.'
      const left = PACE_AFTER - (FIVE_HOURS - (time - now) / 60_000)
      return `Too early to tell the pace. It appears in ${span(Math.ceil(left))}, once ${PACE_AFTER} minutes of this window have passed.`
    }
    switch (id) {
      case 'ctx':
        if (ctx === undefined) return ['No context reading yet. It appears after Claude’s first answer.']
        return [
          `Context ${figures.ctx} of the ${figures.window || '—'} window` +
            (usage.context.tokens === undefined ? '.' : ` (${withCommas(usage.context.tokens)} tokens).`),
          point > 0
            ? `Claude Code compacts the conversation at about ${compact(point)} tokens (${Math.round((point / usage.context.window) * 100)}%).`
            : point === NEVER
              ? 'Auto-compact is off, so Claude Code does not compact this chat by itself.'
              : 'Claude Code compacts the conversation before the window is full.',
        ]
      case 'tokens':
        return [
          `This session: ${withCommas(used.input)} tokens in, ${withCommas(used.output)} out, subagents included.`,
          ...cachedWords(used),
        ]
      case 'five':
      case 'fiveReset':
      case 'pace': {
        if (isFiveOver) return over('5-hour', five)
        if (fivePct === undefined) return noLimit('5-hour')
        const rate =
          pace.word === 'limit in'
            ? `At this rate you reach the limit in ${pace.value}, before the reset.`
            : pace.word === 'limit'
              ? 'The limit is reached.'
              : pace.value === '—'
                ? noPace()
                : `At this rate the window ends near ${pace.value}.`
        return [`5-hour limit ${figures.five} used${at(five)}.`, rate]
      }
      case 'seven':
      case 'sevenReset':
      case 'budget':
        if (isSevenOver) return over('7-day', seven)
        return sevenPct === undefined ? noLimit('7-day') : [`7-day limit ${figures.seven} used${at(seven)}.`, ...weekWords(week, now)]
      case 'cost':
        return usage.cost === undefined
          ? ['Claude Code keeps no cost estimate for this session.']
          : [
              `Estimated cost of this session: ${money(usage.cost.usd)}. Claude Code's own estimate, as /cost shows it: ` +
                'the session’s tokens at API prices. Not a bill.',
              'On a subscription you pay your plan; this is what the same work would cost through the API.' +
                (usage.cost.hasUnknownPrice === true ? ' A model with no known price is counted at another model’s rates.' : ''),
            ]
      case 'agents': {
        const working = agents.filter(agent => isAtWork(agent.status))
        return working.length === 0
          ? ['No subagents running.']
          : working.slice(0, 5).map(agent => `${nameOf(agent.type)}: ${textOf(agent.description)} (${agent.status})`)
      }
      case 'mcp':
        return live.length === 0
          ? ['No MCP servers set up (disabled ones aside).']
          : [live.map(server => `${nameOf(server.name)}: ${server.state === 'needs-auth' ? 'needs sign-in' : server.state}`).join(' · ')]
      case 'tools': {
        const top = Object.entries(used.tools)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([name, n]) => `${nameOf(name)} ${n}`)
        return figures.tools === 0
          ? ['No tool calls yet.']
          : [`${figures.tools} tool calls this session, subagents included.`, `Most used: ${top.join(' · ')}.`]
      }
      case 'time':
        return [`Session started at ${clockOf(usage.startedAt)}, ${figures.time} ago.`]
      case 'worked':
        return [`Claude worked ${figures.worked} of the session’s ${figures.time}.`]
      case 'prompts':
        return [`${figures.prompts} ${promptsWord(figures.prompts)} you sent; not commands, tool results or answers to Claude’s questions.`]
      case 'edits': {
        const names = used.files.slice(-5).map(file => nameOf(file.split(/[\\/]/).pop() ?? file))
        return [
          `Claude’s edits: ${figures.edits.added} ${figures.edits.removed} lines in ${figures.edits.files}.`,
          ...(names.length === 0 ? [] : [`Latest: ${names.join(', ')}.`]),
        ]
      }
      case 'branch':
        return branchWords(here)
      case 'clock':
        return [new Date(now).toDateString()]
      case 'last':
        return [used.lastTurnMs === null ? 'No turn yet.' : `Claude’s last turn took ${figures.last}.`]
      case 'model':
        return [`Model: ${now_.model === '' ? 'not known yet' : now_.model}, as the last request named it.`]
      case 'effort':
        return [figures.effort === '—' ? 'No request yet: the effort shows once Claude answers.' : `Effort ${figures.effort} on the last request.`]
      case 'title':
        return [now_.title === '' ? 'This session has no name yet.' : `This session is named “${textOf(now_.title)}”.`]
    }
  }

  const room = e.surface === 'terminal' ? GLYPHS : e.surface === 'desktop' ? CARDS : LABELS
  const { rows, detail: d } = fit(figures, opts.columns, onBar, room, stepsFor(settings.numbers))
  const count = d.exact ? withCommas : compact
  const color = (percent: number | undefined): Level => level(percent, settings)

  const elements = $.ui.resolve(e)
  const { Box, Text, Button } = elements
  /** A picture: an SVG image where the surface draws one; glyphs in the level's color in the terminal. */
  const picture = (svg: string, alt: string, width: number, height: number, glyphs: string, tint: Level) => {
    if (e.surface === 'terminal' || !('Svg' in elements)) return <Text color={tint.text}>{glyphs}</Text>
    const { Svg } = elements
    return <Svg source={svg} alt={alt} width={width} height={height} />
  }
  /** A gap of one cell between two texts inside an item. */
  const sp = ' '
  const dash = <Text color="gray">—</Text>

  /**
   * The desktop app draws a Button around a card: there the whole item is one button, figures in their colors, and
   * its parts are plain text. VS Code and the phone draw a Button's label alone, and the terminal keeps a column at a
   * card's left: there the item's dim label is the one place to click, the figures beside it keep their colors.
   */
  const isCard = opts.isClickable && e.surface === 'desktop'
  const toggle = (id: ItemId) => () => update($, details, now => (now === id ? '' : id))
  const tap = (id: ItemId, label: string) =>
    opts.isClickable && !isCard ? (
      <Button key={`item-${id}`} plain dimColor onPress={toggle(id)}>
        <Text dimColor>{label}</Text>
      </Button>
    ) : (
      <Text dimColor>{label}</Text>
    )
  /** A reset's mark (the place to click) and time: `↻ 2h 14m`. */
  const countdown = (id: ItemId, time: string | null) => [
    tap(id, '↻'),
    sp,
    time === null ? dash : <Text tabular color="cyan">{time}</Text>,
  ]

  /** Each item's parts in order: its label (where a click opens its details), pictures, figures. */
  const parts: Record<ItemId, () => (JSX.Element | string)[]> = {
    ctx: () => [
      picture(pie(ctx, ctxTint), `Context ${ctx ?? 0}% used`, 15, 15, pieGlyph(ctx), ctxTint),
      sp,
      ...(d.ctxWord ? [tap('ctx', 'ctx'), sp] : []),
      <Text bold tabular color={ctxTint.text}>{figures.ctx}</Text>,
    ],
    tokens: () => [tap('tokens', '↑'), sp, <Text bold tabular>{count(used.input)}</Text>, sp, <Text dimColor>↓</Text>, sp, <Text bold tabular>{count(used.output)}</Text>],
    five: () =>
      fivePct === undefined || fiveUse === undefined
        ? [tap('five', '5h'), sp, <Text dimColor>—</Text>]
        : [
            tap('five', '5h'),
            sp,
            ...(d.gauge
              ? [picture(gauge(fiveUse.fill, color(fivePct)), `5-hour limit ${fiveUse.text} used`, 46, 8, gaugeGlyphs(fiveUse.fill), color(fivePct)), sp]
              : []),
            <Text bold tabular color={color(fivePct).text}>{figures.five}</Text>,
          ],
    fiveReset: () => countdown('fiveReset', reset),
    pace: () => [tap('pace', pace.word), sp, <Text bold tabular color={pace.tint.text}>{pace.value}</Text>],
    seven: () => [tap('seven', '7d'), sp, <Text bold tabular color={color(sevenPct).text}>{figures.seven}</Text>],
    sevenReset: () => countdown('sevenReset', figures.sevenReset),
    budget: () => [tap('budget', budget.word), sp, <Text bold tabular color={budget.tint.text}>{budget.value}</Text>],
    time: () => [tap('time', 'session'), sp, <Text bold tabular>{figures.time}</Text>],
    worked: () => [tap('worked', 'worked'), sp, <Text bold tabular>{figures.worked}</Text>],
    prompts: () => [<Text bold tabular>{String(figures.prompts)}</Text>, sp, tap('prompts', promptsWord(figures.prompts))],
    edits: () => [
      <Text bold tabular color="green">{figures.edits.added}</Text>,
      sp,
      <Text bold tabular color="red">{figures.edits.removed}</Text>,
      sp,
      tap('edits', figures.edits.files),
    ],
    branch: () => [
      // The desktop app draws a mark (its font draws `⎇` poorly, and some terminals' fonts lack it); elsewhere a dim
      // `git` is the place to click.
      e.surface === 'desktop' ? picture(branchIcon(), 'Git branch', 14, 14, 'git', UNKNOWN) : tap('branch', 'git'),
      sp,
      figures.branch.label === 'no repo' || figures.branch.label === '—' ? (
        <Text dimColor>{figures.branch.label}</Text>
      ) : (
        <Text bold>{figures.branch.label}</Text>
      ),
      ...(figures.branch.dirty ? [<Text bold color="yellow">*</Text>] : []),
      ...(figures.branch.marks.length > 0 ? [sp, ...figures.branch.marks.map(([mark, color]) => <Text bold color={color}>{mark}</Text>)] : []),
    ],
    clock: () => [tap('clock', figures.clock)],
    last: () => [tap('last', 'last'), sp, used.lastTurnMs === null ? dash : <Text bold tabular>{figures.last}</Text>],
    cost: () => [tap('cost', 'est.'), sp, figures.cost === '—' ? dash : <Text bold tabular>{figures.cost}</Text>],
    mcp: () =>
      figures.mcp === null
        ? [tap('mcp', 'MCP'), sp, dash]
        : figures.mcp.total === 0
          ? [tap('mcp', 'no MCP')]
          : [
              tap('mcp', 'MCP'),
              sp,
              <Text bold tabular color={figures.mcp.working === figures.mcp.total ? 'green' : 'yellow'}>
                {`${figures.mcp.working}/${figures.mcp.total}`}
              </Text>,
            ],
    tools: () => [<Text bold tabular>{String(figures.tools)}</Text>, sp, tap('tools', figures.tools === 1 ? 'tool' : 'tools')],
    model: () => [tap('model', 'model'), sp, figures.model === '—' ? dash : <Text bold>{figures.model}</Text>],
    effort: () => [tap('effort', 'effort'), sp, figures.effort === '—' ? dash : <Text bold>{figures.effort}</Text>],
    title: () => [tap('title', 'chat'), sp, figures.title === '—' ? dash : <Text bold>{figures.title}</Text>],
    agents: () =>
      figures.agents === 0
        ? [tap('agents', 'no agents')]
        : [<Text bold tabular>{String(figures.agents)}</Text>, sp, tap('agents', figures.agents === 1 ? 'agent' : 'agents')],
  }
  const draw = (id: ItemId) => {
    const item = (
      <Box key={id} flexDirection="row" alignItems="center">
        {parts[id]().map(part => (typeof part === 'string' ? <Box width={1} /> : part))}
      </Box>
    )
    return isCard ? (
      <Button key={`item-${id}`} plain label={ITEM_NAMES[id]} onPress={toggle(id)}>
        {item}
      </Button>
    ) : (
      item
    )
  }

  /** The first column of a kept window, in cells: a week's dates (`Nov 24 – Nov 30`), or the day of a 5-hour one. */
  const WEEK_CELLS = 15
  const DAY_CELLS = 6
  /** `Dec 5`. */
  const dateOf = (time: number): string => `${new Date(time).toDateString().slice(4, 7)} ${new Date(time).getDate()}`
  /** The day a window began: `Today`, `Thu` within a week, else `Dec 12`. */
  const dayOf = (time: number): string => {
    if (new Date(time).toDateString() === new Date(now).toDateString()) return 'Today'
    return now - time < 6 * DAY_MS ? DAYS[new Date(time).getDay()]! : dateOf(time)
  }
  /** When a kept window ran: `Thu  09:00 – 14:00`, or a week's dates, in columns. */
  const whenOf = (kind: Kept['kind'], from: number, to: number): JSX.Element[] =>
    kind === 'seven_day'
      ? [
          <Box width={WEEK_CELLS} flexShrink={0}>
            <Text tabular>{`${dateOf(from)} – ${dateOf(to)}`}</Text>
          </Box>,
        ]
      : [
          <Box width={DAY_CELLS} flexShrink={0}>
            <Text>{dayOf(from)}</Text>
          </Box>,
          <Box flexShrink={0}>
            <Text tabular>{`${clockOf(from)} – ${clockOf(to)}`}</Text>
          </Box>,
        ]
  /**
   * What a click on `5h` or `7d` lists under its words `said`: that limit's last windows that are over, newest first, as
   * many as the band's `maxRows` have room for without scrolling, one at least.
   */
  const history = async ({ kind, key, name, ms, shown: most }: Kept, said: readonly string[], maxRows: number): Promise<JSX.Element[]> => {
    const past = pastOf(await $.store.get(key).catch(() => undefined)).filter(one => one.at <= now)
    // Without a reading there may never be one (an API key): nothing is promised.
    const isRead = (kind === 'seven_day' ? sevenPct : fivePct) !== undefined
    if (past.length === 0) return isRead ? [<Text dimColor>{`Your ${name} windows will be listed here once they end.`}</Text>] : []
    const heading = `Earlier ${name} windows, as last seen here`
    const noteOf = ({ full }: Past) => (full === undefined ? '' : `limit reached by ${kind === 'seven_day' ? `${DAYS[new Date(full).getDay()]} ` : ''}${clockOf(full)}`)
    const isNarrow = opts.columns > 0 && opts.columns < NARROW
    const inside = opts.columns > 0 ? opts.columns - PANEL_SIDES : Infinity
    /** What is before a window's note: when it ran, the gauge and the %, with the gaps. */
    const before = (kind === 'seven_day' ? WEEK_CELLS : DAY_CELLS + 2 + room.text('00:00 – 00:00')) + (isNarrow ? 0 : 2 + room.gauge) + 2 + 4 + 2
    // Less the frame, the words, the heading and the bar.
    let left = maxRows - 2 - rows.length - [...said, heading].reduce((sum, line) => sum + rowsIn(line, inside, room), 0)
    const fitting = past.slice(0, most).filter((one, i) => (left -= rowsIn(noteOf(one), inside - before, room)) >= 0 || i === 0)
    return [
      <Text dimColor>{heading}</Text>,
      ...fitting.map(({ at, percent, full }) => {
        // Kept as 100 without `full`: seen close to the limit, never at it.
        const { text, fill } = useOf(percent, full !== undefined)
        return (
          <Box key={`past-${at}`} flexDirection="row" flexWrap="nowrap" alignItems="center" columnGap={2}>
            {whenOf(kind, at - ms, at)}
            {isNarrow
              ? []
              : [picture(gauge(fill, color(percent)), `${text} of the ${name} limit used`, 46, 8, gaugeGlyphs(fill), color(percent))]}
            <Box width={4} flexShrink={0} justifyContent="flex-end">
              <Text bold tabular color={color(percent).text}>{text}</Text>
            </Box>
            {full === undefined ? [] : [<Text dimColor>{noteOf({ at, percent, full })}</Text>]}
          </Box>
        )
      }),
    ]
  }
  return { shown, rows, d, figures, draw, detailsOf, history }
}

/**
 * The ⚙ pane's height in VS Code. Its new look draws buttons taller, with a margin, while a pane's content fits, and
 * low once it doesn't, so zooming moved the rows apart. In a box with a height they are always low; a percentage of the
 * pane's own open height sets none, and `100%` is the one value the look leaves out.
 */
const SNUG = '99%'

export const register: Register = (on, options) => {
  const settings = settingsOf(options)
  /** The session's folder, for git. */
  let folder = ''
  /**
   * How long Claude's questions waited for the person this turn. An app's turn length has that in it; the terminal
   * leaves it out by itself.
   */
  let waited = 0
  let isTerminal = false
  /** This copy's version, from its plugin.json, for the ⚙ pane's header. */
  let version = ''
  /** The bar's last width in cells, for the ⚙ pane's "fits on one row". 0 before it is drawn. */
  let barColumns = 0

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    folder = e.cwd
    isTerminal = e.isInteractive
    version = await $.fs
      .read(`${$.plugin.root}/.claude-plugin/plugin.json`)
      .then(text => String((JSON.parse(text) as { version?: unknown }).version ?? ''))
      .catch(() => '')
    // The ⚙ pane's choice, kept across sessions.
    const stored = await $.store.get('layout').catch(() => undefined)
    await update($, layout, () => layoutOf(stored))
    // An Undo or a question left open by the last load, whose timer is gone.
    await update($, undo, () => null)
    await closeQuestions($)
    // The countdowns and the clock move while the session is idle: redraw every 15 seconds. Git once a minute.
    $.clock.every(15_000, () => {
      void update($, tick, n => n + 1)
      void followSession($).catch(() => undefined)
      void followTitle($).catch(() => undefined)
      void followModel($).catch(() => undefined)
      void watchResets($, settings.resetAlerts).catch(() => undefined)
      void watch($, settings).catch(() => undefined)
    })
    await followModel($).catch(() => undefined)
    await watchResets($, settings.resetAlerts).catch(() => undefined)
    await watch($, settings).catch(() => undefined)
    $.clock.every(60_000, () => {
      void isShown($).then(isSeen => (isSeen ? refreshRepo($, folder) : undefined))
    })
    void refreshRepo($, folder) // not awaited: the first prompt doesn't wait for git
    // The mod loaded into a session (a new one, a resumed one, or a reload of an
    // earlier version): its totals so far come from the transcript.
    const [session, { transcriptPath }] = await Promise.all([$.session.id(), $.session.info()])
    known.session = session
    await seed($, session, transcriptPath).catch(() => undefined) // the 15-second check tries again
    await titleFromTranscript($, transcriptPath).catch(() => undefined)
    return result
  })

  // Another session started in this process: a /clear, a /resume, a fork.
  on('classic.SessionStart', async ($, e, next) => {
    const result = await next(e)
    folder = e.cwd
    const now = await $.clock.now()
    if (known.session !== e.session_id) Object.assign(known, { session: e.session_id, leaving: known.session, leavingUntil: now + 60_000 })
    // A compaction goes on with the same chat: what the event doesn't name stays.
    await update($, running, now => {
      const kept = e.source === 'compact' ? now : { model: '', effort: '', title: '' }
      return { model: e.model ?? kept.model, effort: kept.effort, title: e.session_title ?? kept.title }
    }).catch(() => undefined)
    await seed($, e.session_id, e.transcript_path).catch(() => undefined) // the 15-second check tries again
    void refreshRepo($, folder)
    return result
  }).catch(($, e, next) => next(e)) // it only counts: a failure never blocks the start

  // Context or a limit moved: redraw with the new figures.
  on('session.measure', async ($, e, next) => {
    await followSession($).catch(() => undefined)
    await update($, tick, n => n + 1)
    await watch($, settings).catch(() => undefined)
    return next(e)
  })

  // Every turn's tokens, the main loop's and subagents', added to the session's.
  on('turn.complete', async ($, e, next) => {
    live.count++
    const used = e.usage
    if (used !== undefined) {
      await update($, tokens, (t): Tally => ({
        ...t,
        input: t.input + used.input_tokens + used.cache_read_input_tokens + used.cache_creation_input_tokens,
        cached: t.cached + used.cache_read_input_tokens,
        output: t.output + used.output_tokens,
      }))
    }
    // The main loop's turn (a subagent's run is inside one): Claude's working time and the last turn.
    if (e.agentId === undefined) {
      const worked = Math.max(0, e.durationMs - (isTerminal ? 0 : waited))
      waited = 0
      await update($, tokens, (t): Tally => ({ ...t, workedMs: t.workedMs + worked, lastTurnMs: worked }))
      void refreshRepo($, folder)
      void followTitle($).catch(() => undefined) // a name is often given after the first turn
    } else {
      await update($, tick, n => n + 1) // an agent finished: the running count moves
    }
    return next(e)
  })

  // An agent started: the running count moves.
  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) await update($, tick, n => n + 1)
    else {
      waited = 0
      await followSession($).catch(() => undefined) // a turn of the main loop: still the same session?
    }
    return next(e)
  })

  // Each tool call Claude makes (a subagent's too; one refused as well, as the transcript counts them), and each edit's
  // lines and file.
  on('tool.call', async ($, e, next) => {
    const from = e.tool === 'AskUserQuestion' ? await $.clock.now() : 0
    const result = await next(e)
    if (from > 0) waited += (await $.clock.now()) - from
    live.count++
    await update($, tokens, (t): Tally => ({ ...t, tools: withCall(t.tools, e.tool) })).catch(() => undefined)
    if (result.result !== undefined && result.isError !== true) {
      const changes = changesOf(result.result, countedLive)
      // Only counts: whatever happens here, the call has run.
      if (changes.length > 0) await update($, tokens, t => changes.reduce(withChange, t)).catch(() => undefined)
    }
    return result
  })

  // A prompt the person sent (typed in the terminal or the panel, or from the phone): not a command, a hidden
  // prompt, a notification or another session's message. Counted once it entered.
  on('prompt.submit', async ($, e, next) => {
    // Before it enters, so that after a /clear hidden from this mod it counts for the new chat, once.
    await followSession($).catch(() => undefined)
    const result = await next(e)
    const isPerson = e.origin.kind === 'composer' || e.origin.kind === 'sdk' || e.origin.kind === 'bridge'
    if (isPerson && e.command === undefined && e.isMeta !== true && !('drop' in result)) {
      // Only counts: whatever happens here, the prompt has gone through.
      live.count++
      await update($, tokens, (t): Tally => ({ ...t, prompts: t.prompts + 1 })).catch(() => undefined)
    }
    return result
  })

  // Each model request of the main loop: its model (a fallback's too) and effort, for those items.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      const model = e.model
      const effort = e.effort === undefined ? '' : String(e.effort)
      await update($, running, now => (now.model === model && now.effort === effort ? now : { ...now, model, effort })).catch(() => undefined)
    }
    return yield* next(e)
  })

  // The session's name comes with each prompt; a rename shows from the next one.
  on('classic.UserPromptSubmit', async ($, e, next) => {
    const result = await next(e)
    const title = e.session_title
    if (typeof title === 'string' && title !== '') await update($, running, now => (now.title === title ? now : { ...now, title }))
    return result
  }).catch(($, e, next) => next(e)) // it only reads: a failure never blocks the prompt

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if ((e.surface === 'terminal' && !settings.terminal) || e.props.hasSurvey) {
      return next(e)
    }
    barColumns = e.props.bodyColumns
    const { shown, rows, draw, detailsOf, history } = await sceneOf($, e, settings, { columns: e.props.bodyColumns, isClickable: true })
    const { Box, Text, Button } = $.ui.resolve(e)
    const bar = () => <Text dimColor>│</Text>
    const gear = () => (
      <Button
        key="gear"
        label="⚙"
        plain
        dimColor
        onPress={async () => {
          // Opened while an item's details show: that item comes selected.
          const open = await read($, details)
          if (open !== '' && shown.includes(open as ItemId)) await update($, selected, () => open)
          await closeQuestions($) // asked before the pane was closed
          await $.ui.open({ id: PANE, title: 'usage-bar' })
        }}
      />
    )
    /** One row of parts, a separator between two; the first row ends with the ⚙, pushed to the right. */
    const row = (key: string, parts: readonly JSX.Element[], hasGear: boolean) => (
      <Box key={key} flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
        {parts.flatMap((part, i) => (i === 0 ? [part] : [bar(), part]))}
        {hasGear ? [<Box key="spacer" flexGrow={1} />, gear()] : []}
      </Box>
    )


    /**
     * What a click on an item opens above the bar: its figures in words. Above, because the band grows upward from the
     * prompt: the row, and the item just clicked, stay where they were, ready for the click that closes it.
     */
    const open = (await read($, details)) as ItemId | ''
    const said = open !== '' && shown.includes(open) ? detailsOf(open) : undefined
    const kept = KEPT.find(one => one.item === open)
    const past = said !== undefined && kept !== undefined ? await history(kept, said, e.props.maxRows) : []
    const panel =
      said === undefined
        ? []
        : [
            <Box key="details" flexDirection="row" flexWrap="nowrap" columnGap={1} borderStyle="round" borderDimColor paddingX={1}>
              <Box flexDirection="column" flexGrow={1}>
                {said.map(line => (
                  <Text>{line}</Text>
                ))}
                {past}
              </Box>
              <Button key="details-close" plain dimColor label="✕" onPress={() => update($, details, () => '')} />
            </Box>,
          ]

    const drawn = rows.length === 1 ? [row('row', (rows[0] ?? []).map(draw), true)] : rows.map((items, i) => row(`row-${i + 1}`, items.map(draw), i === 0))
    if (drawn.length === 1 && panel.length === 0) return drawn[0]!
    return <Box flexDirection="column">{[...panel, ...drawn]}</Box>
  })

  // The ⚙ pane: the items on the bar in order (select one to move it, ✕ to remove), presets, and the items to add, in
  // groups. Saved across sessions. One layout for every app, drawn with what each app has: the desktop app and the
  // terminal draw a Button around a card (a whole row, a chip with its sample) and light it under the pointer; VS Code
  // and the phone draw a Button's label alone. A narrow pane (the phone, a slim side panel) puts each sample under its
  // name. Minimized in the desktop app, the pane is a glance at the limits.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Link, Input } = $.ui.resolve(e)
    const items = await read($, layout)
    const shown = items.filter(item => item.on).map(item => item.id)
    /** What an item just added may need. Not awaited: git can be slow, the pane isn't. */
    const look = (): void => {
      void refreshRepo($, folder)
      void followTitle($).catch(() => undefined)
    }
    /** A plain change. It ends the offer to undo an earlier one, which would take this one back as well. */
    const change = async (how: (list: Layout) => Layout): Promise<void> => {
      await saveLayout($, how)
      await update($, undo, () => null)
      look()
    }
    /** A change Undo can take back for a few seconds: ✕, a preset, Reset. One that changes nothing keeps the last offer. */
    const changeWithUndo = async (how: (list: Layout) => Layout, label: string): Promise<void> => {
      const { before, after, isChanged } = await saveLayout($, how)
      if (!isChanged) return
      const id = await $.clock.now()
      await update($, undo, () => ({ layout: before, after, label, id }))
      $.clock.after(UNDO_MS, () => {
        void update($, undo, now => (now?.id === id ? null : now))
      })
      look()
    }
    // The items as the bar draws them now, for the rows' samples, and whether they fit the bar's width.
    const scene = await sceneOf($, e, settings, { columns: barColumns, isClickable: false })

    // Minimized (the desktop app's widget): the limits at a glance, nothing to press.
    if (e.props.placement === 'widget') {
      const glance = GLANCE.filter(id => shown.includes(id))
      const ids = glance.length > 0 ? glance : shown.slice(0, 3)
      return (
        <Box key="widget" flexDirection="column">
          {ids.length === 0 ? [<Text dimColor>usage-bar</Text>] : ids.map(id => scene.draw(id))}
        </Box>
      )
    }

    const last = await read($, undo)
    const isConfirming = await read($, confirm)
    const asked = await read($, dropping)
    const isWarning = await read($, warnings)
    const isLoud = await read($, sound)
    /** When the context warns, in the words of the switch's line. */
    const nearFull = (await read($, compactAt)) === NEVER ? 'the context' : 'near auto-compact'
    /** The warning's sound, to try it; says why when there is none to hear. */
    const trySound = async (): Promise<void> => {
      const problem = await playSound($, 'warning').then(
        async () => ((await $.session.info()).platform === 'linux' ? 'Claude Code has no sound on Linux.' : ''),
        (error: unknown) => clean(`The sound could not play: ${reasonOf(error)}`),
      )
      if (problem !== '') await $.ui.toast(problem, { timeoutMs: WARNING_MS })
    }
    const picked = await read($, selected)
    const at = shown.indexOf(picked as ItemId)
    const pick = (id: ItemId) => update($, selected, now => (now === id ? '' : id))
    /** Cards and hover: the desktop app and the terminal. */
    const isRich = e.surface === 'desktop' || e.surface === 'terminal'
    const isNarrow = e.props.bodyColumns > 0 && e.props.bodyColumns < NARROW
    /** A key that presses a Button, in the terminal, where the keyboard is the way round. */
    const key = (hotkey: string) => (e.surface === 'terminal' ? { hotkey } : {})
    /** A move of the selected item. One that can't apply (Up on the first) stays in its place, dim, and does nothing. */
    const act = (id: string, label: string, hotkey: string, can: boolean, how: (list: Layout, id: ItemId) => Layout) => (
      <Button
        key={id}
        label={label}
        dimColor={!can}
        {...key(hotkey)}
        onPress={async () => {
          // Another session may have taken it off the bar since.
          if (can) await change(list => (list.some(item => item.id === picked && item.on) ? how(list, picked as ItemId) : list))
        }}
      />
    )
    // The moves sit in the list's heading, beside “On the bar”: they stay where they are as the item moves.
    const moves =
      at < 0
        ? []
        : [
            act('up', '↑ Up', 'k', at > 0, (list, item) => moved(list, item, -1)),
            act('down', '↓ Down', 'j', at < shown.length - 1, (list, item) => moved(list, item, 1)),
            act('top', '⤒ To top', 't', at > 0, toTop),
            act('bottom', '⤓ To end', 'e', at < shown.length - 1, added),
          ]
    /** The selected row's accent: a bar down its left, blank on the others, so every row keeps its place. */
    const accent = (isLit: boolean) => (
      <Box width={2} flexShrink={0}>
        <Text color="suggestion">{isLit ? '▌' : ' '}</Text>
      </Box>
    )

    /** One row of the list: number, name, the item as the bar draws it now, ✕. Selected, it says what it does under it. */
    const rowOf = (id: ItemId, i: number) => {
      const isPicked = id === picked
      const name = ITEM_NAMES[id]
      const label = `${isPicked ? '▶ ' : ''}${name}`
      const number = (
        <Box width={3} flexShrink={0}>
          <Text tabular dimColor={!isPicked} color={isPicked ? 'suggestion' : undefined}>
            {String(i + 1)}
          </Text>
        </Box>
      )
      const nameText = (
        <Text bold={isPicked} color={isPicked ? 'suggestion' : undefined}>
          {name}
        </Text>
      )
      const sample = scene.draw(id)
      const main = isRich ? (
        // The whole row is the button; its name lights under the pointer.
        <Button key={`pick-${id}`} plain label={label} hover={{ color: 'suggestion' }} onPress={() => pick(id)}>
          <Box flexDirection="row" alignItems={isNarrow ? 'flex-start' : 'center'}>
            {number}
            {isNarrow ? (
              <Box flexDirection="column">
                {nameText}
                {sample}
              </Box>
            ) : (
              <Box flexDirection="row" alignItems="center">
                <Box width={NAME_CELLS} flexShrink={0}>
                  {nameText}
                </Box>
                {sample}
              </Box>
            )}
          </Box>
        </Button>
      ) : (
        <Box flexDirection="row" alignItems={isNarrow ? 'flex-start' : 'center'}>
          {number}
          {isNarrow ? (
            <Box flexDirection="column">
              <Button key={`pick-${id}`} plain label={label} onPress={() => pick(id)} />
              {sample}
            </Box>
          ) : (
            <Box flexDirection="row" alignItems="center">
              <Box width={NAME_CELLS} flexShrink={0}>
                <Button key={`pick-${id}`} plain label={label} onPress={() => pick(id)} />
              </Box>
              {sample}
            </Box>
          )}
        </Box>
      )
      return (
        <Box key={`on-${id}`} flexDirection="column">
          <Box key={`line-${id}`} flexDirection="row" flexWrap="nowrap" alignItems="center">
            {accent(isPicked)}
            {main}
            <Box flexGrow={1} />
            <Button
              key={`remove-${id}`}
              plain
              dimColor
              // VS Code's buttons take no color at rest; red while pointed at.
              hover={{ color: 'red' }}
              label="✕"
              {...(isPicked ? key('x') : {})}
              onPress={async () => {
                await changeWithUndo(list => removed(list, id), `Removed ${name}`)
                if (isPicked) await update($, selected, () => '')
              }}
            />
          </Box>
          {isPicked
            ? [
                <Box key={`about-${id}`} paddingLeft={5} marginBottom={1}>
                  <Text dimColor>{describe(id, settings)}</Text>
                </Box>,
              ]
            : []}
        </Box>
      )
    }

    /** Whether a preset is the bar now. */
    const isBar = (ids: readonly ItemId[]) => ids.length === shown.length && ids.every((id, i) => shown[i] === id)
    const active = PRESETS.find(([, , ids]) => isBar(ids))?.[0]
    const apply = async (name: string, ids: readonly ItemId[]): Promise<void> => {
      await changeWithUndo(preset(ids), `Applied ${name}`)
      await update($, selected, () => '')
    }
    const own = presetsOf(await $.store.get('presets').catch(() => undefined))
    const isNaming = await read($, naming)
    const dropped = own.find(one => one.name === asked)
    /** Changes the person's presets, on top of what any session saved, and draws them; false when that failed. */
    const changeOwn = async (how: (list: readonly Preset[]) => readonly Preset[]): Promise<boolean> => {
      try {
        await changeKept($, 'presets', presetsOf, how)
      } catch (error) {
        await $.ui.toast(clean(`Your presets could not be saved: ${reasonOf(error).slice(0, 200)}`), { timeoutMs: WARNING_MS })
        return false
      }
      await update($, tick, n => n + 1)
      return true
    }
    /** Saves the bar under a name: a new preset, or that of the same name brought up to date. */
    const saveAs = async (typed: string): Promise<void> => {
      const name = presetName(typed)
      if (name === '') return
      const builtIn = PRESETS.find(([, given]) => isSameName(given, name))
      if (builtIn !== undefined) return $.ui.toast(`“${builtIn[1]}” is a built-in preset. Pick another name.`, { timeoutMs: WARNING_MS })
      const next: Preset = { name, items: (await read($, layout)).filter(item => item.on).map(item => item.id) }
      let isUpdate = false
      let isTooMany = false
      const isSaved = await changeOwn(list => {
        isUpdate = list.some(one => isSameName(one.name, name))
        isTooMany = !isUpdate && list.length >= MOST_PRESETS
        if (isTooMany || next.items.length === 0) return list
        return isUpdate ? list.map(one => (isSameName(one.name, name) ? next : one)) : [...list, next]
      })
      if (!isSaved) return
      if (isTooMany) return $.ui.toast(`You have ${MOST_PRESETS} presets, the most there can be. Delete one first.`, { timeoutMs: WARNING_MS })
      await update($, naming, () => false)
      if (isUpdate) await $.ui.toast(`Updated your preset “${name}”.`)
    }
    // A phone app may draw nothing for a text field, and doesn't say so: there presets apply, and are saved in the other apps.
    const canSave = e.surface !== 'mobile' && shown.length > 0
    /** The terminal: one-line adds, the + in the accent, no box (a boxed button there is three rows tall). */
    const isTerminal = e.surface === 'terminal'
    /** An item to add: a boxed “+ name”, as the presets; in the terminal one line of text. */
    const addOf = (id: ItemId) =>
      isTerminal ? (
        <Button key={`add-${id}`} plain label={`+ ${ITEM_NAMES[id]}`} onPress={() => change(list => added(list, id))}>
          <Text color="suggestion">+</Text> {ITEM_NAMES[id]}
        </Button>
      ) : (
        <Button key={`add-${id}`} label={`+ ${ITEM_NAMES[id]}`} onPress={() => change(list => added(list, id))} />
      )
    /** The narrow row drops the 7d reset first; its item stays in the list. */
    const isResetHidden = shown.includes('sevenReset') && !scene.d.sevenReset
    const fits =
      barColumns > 0 && shown.length > 0
        ? scene.rows.length <= 1
          ? `Fits on one row in your panel${isResetHidden ? ', with the 7-day reset left out to make room' : ''}.`
          : `Wraps to ${scene.rows.length} rows in your panel; the first ends at ${ITEM_NAMES[scene.rows[0]?.at(-1) ?? shown[0]!]}. ` +
            `${isResetHidden ? 'The 7-day reset is left out to make room. ' : ''}Remove an item or pick a shorter preset.`
        : ''

    return (
      <Box flexDirection="column" rowGap={1} {...(e.surface === 'vscode' ? { height: SNUG } : {})}>
        <Box key="list" flexDirection="column">
          <Box key="heading" flexDirection="row" columnGap={1} rowGap={1} flexWrap="wrap" alignItems="center" marginBottom={1}>
            <Text bold>On the bar</Text>
            <Text dimColor>{`· ${shown.length} ${shown.length === 1 ? 'item' : 'items'}`}</Text>
            {moves.length === 0
              ? []
              : [
                  <Box key="toolbar" flexDirection="row" marginLeft={1}>
                    <Box flexDirection="row" columnGap={1} rowGap={1} flexWrap="wrap">
                      {moves}
                    </Box>
                  </Box>,
                ]}
            <Box flexGrow={1} />
            <Text dimColor>{at < 0 ? 'Select one to move it' : 'Select it again to close'}</Text>
            {/* Squeezed above a terminal's prompt (no room to dock it beside the chat): the whole window, on request. */}
            {isTerminal && e.props.placement === 'inline'
              ? [
                  <Button
                    key="expand"
                    label="⤢ Full window"
                    hotkey="f"
                    onPress={() => void $.ui.open({ id: PANE, title: 'usage-bar', placement: 'full' })}
                  />,
                ]
              : []}
          </Box>
          {shown.length === 0 ? [<Text dimColor>Nothing yet: add an item below, or pick a preset.</Text>] : shown.map(rowOf)}
          {fits === '' ? [] : [<Box key="fits" marginTop={1}><Text dimColor>{fits}</Text></Box>]}
          {last === null
            ? []
            : [
                <Box key="undo-line" flexDirection="row" columnGap={1} marginTop={1}>
                  <Text>{last.label}.</Text>
                  <Button
                    key="undo"
                    plain
                    label="Undo"
                    {...key('z')}
                    onPress={async () => {
                      // Not over a change another session saved since.
                      let isMine = true
                      await change(list => ((isMine = isSameBar(list, last.after)) ? last.layout : list))
                      if (!isMine) await $.ui.toast('Another session changed the bar meanwhile, so nothing was undone.')
                    }}
                  />
                </Box>,
              ]}
        </Box>
        <Box key="presets-section" flexDirection="column">
          <Text bold>Presets</Text>
          <Box key="presets" flexDirection="row" columnGap={1} rowGap={1} flexWrap="wrap" marginTop={1}>
            {PRESETS.map(([id, name, ids]) => (
              <Button
                key={`preset-${id}`}
                label={id === active ? `✓ ${name}` : name}
                {...(id === active ? { variant: 'primary' as const } : {})}
                onPress={() => apply(name, ids)}
              />
            ))}
          </Box>
          {own.length === 0 && !canSave
            ? []
            : [
                <Box key="own-presets" flexDirection={isNarrow ? 'column' : 'row'} flexWrap="nowrap" columnGap={2} marginTop={1}>
                  <Box width={isNarrow ? undefined : 8} flexShrink={0}>
                    <Text dimColor>Yours</Text>
                  </Box>
                  <Box key="own-list" flexDirection="row" columnGap={2} rowGap={1} flexWrap="wrap" flexShrink={1} alignItems="center">
                    {own.map(({ name, items: ids }, i) => (
                      <Box key={`own-line-${i}`} flexDirection="row" flexWrap="nowrap" columnGap={1} alignItems="center">
                        <Button
                          key={`own-${i}`}
                          label={isBar(ids) ? `✓ ${name}` : name}
                          {...(isBar(ids) ? { variant: 'primary' as const } : {})}
                          onPress={() => apply(name, ids)}
                        />
                        <Button key={`own-delete-${i}`} plain dimColor hover={{ color: 'red' }} label="✕" onPress={() => update($, dropping, () => name)} />
                      </Box>
                    ))}
                    {canSave && !isNaming ? [<Button key="preset-save" label="+ Save this bar" onPress={() => update($, naming, () => true)} />] : []}
                  </Box>
                </Box>,
              ]}
          {canSave && isNaming
            ? [
                <Box key="preset-field" flexDirection="row" columnGap={1} rowGap={1} flexWrap="wrap" alignItems="center" marginTop={1}>
                  <Input key="preset-name" label="Name: " placeholder="My preset" submitLabel="save" autoFocus onSubmit={saveAs} />
                  <Button key="preset-cancel" label="Cancel" onPress={() => update($, naming, () => false)} />
                </Box>,
              ]
            : []}
          {dropped === undefined
            ? []
            : [
                <Box key="preset-delete" flexDirection="row" columnGap={2} rowGap={1} alignItems="center" flexWrap="wrap" marginTop={1}>
                  <Text>{`Delete your preset “${dropped.name}”?`}</Text>
                  <Button
                    key="preset-delete-yes"
                    label="Yes, delete"
                    variant="primary"
                    onPress={async () => {
                      if (await changeOwn(list => list.filter(one => one.name !== dropped.name))) await update($, dropping, () => '')
                    }}
                  />
                  <Button key="preset-delete-no" label="No" onPress={() => update($, dropping, () => '')} />
                </Box>,
              ]}
        </Box>
        <Box key="add-section" flexDirection="column">
          <Text bold>Add to the bar</Text>
          <Box flexDirection="column" rowGap={isTerminal ? 0 : 1} marginTop={1}>
            {shown.length === ITEMS.length ? [<Text dimColor>Everything is on the bar.</Text>] : []}
            {/* VS Code wraps a row unless told not to: the buttons wrap inside their own column, not under the name. */}
            {GROUPS.flatMap(([title, ids]) => {
              const off = ids.filter(id => !shown.includes(id))
              return off.length === 0
                ? []
                : [
                    <Box key={`group-${title}`} flexDirection={isNarrow ? 'column' : 'row'} flexWrap="nowrap" columnGap={2}>
                      <Box width={isNarrow ? undefined : 8} flexShrink={0}>
                        <Text dimColor>{title}</Text>
                      </Box>
                      <Box
                        key={`adds-${title}`}
                        flexDirection="row"
                        columnGap={isTerminal ? 3 : 1}
                        rowGap={isTerminal ? 0 : 1}
                        flexWrap="wrap"
                        flexShrink={1}
                      >
                        {off.map(addOf)}
                      </Box>
                    </Box>,
                  ]
            })}
          </Box>
        </Box>
        <Box key="warnings-section" flexDirection="column">
          <Text bold>Warnings</Text>
          <Box flexDirection="row" columnGap={2} rowGap={1} alignItems="center" flexWrap="wrap" marginTop={1}>
            <Text dimColor>
              {isWarning ? 'On: a' : 'Off: no'} message at {settings.alertAt}% of a limit or {nearFull}
            </Text>
            <Button
              key="warnings"
              label={isWarning ? 'Turn off' : 'Turn on'}
              onPress={async () => {
                presses.count++
                await $.store.set('warnings', !isWarning)
                presses.count++ // a check that read between the two is old as well
                await update($, warnings, () => !isWarning)
                if (isWarning) return
                // A sample, so the person sees where a warning shows; then a real one, if it is due already. It doesn't
                // say “on”: it may still show once the switch is off again.
                const sample = `Sample: a warning shows here when your 5-hour or 7-day limit reaches ${settings.alertAt}%, or the context is nearly full.`
                await $.ui.toast(sample, { timeoutMs: WARNING_MS })
                await watchLimits($, settings)
              }}
            />
          </Box>
        </Box>
        <Box key="sound-section" flexDirection="column">
          <Text bold>Sound</Text>
          <Box flexDirection="row" columnGap={2} rowGap={1} alignItems="center" flexWrap="wrap" marginTop={1}>
            <Text dimColor>{isLoud ? 'On: a' : 'Off: no'} chime with a warning or a limit’s reset</Text>
            <Button
              key="sound"
              label={isLoud ? 'Turn off' : 'Turn on'}
              onPress={async () => {
                presses.count++
                await $.store.set('sound', !isLoud)
                presses.count++
                await update($, sound, () => !isLoud)
                if (!isLoud) await trySound() // what was just turned on
              }}
            />
            <Button key="sound-play" label="Play it" onPress={trySound} />
          </Box>
        </Box>
        <Text dimColor>
          {e.surface === 'desktop'
            ? 'Colors and numbers are in Plugins → Usage bar → Settings.'
            : e.surface === 'terminal'
              ? 'Colors, numbers and the terminal are in /config.'
              : 'Colors and numbers: type /config in a Claude Code terminal.'}
        </Text>
        {isConfirming ? (
          <Box key="actions" flexDirection="row" columnGap={2} rowGap={1} alignItems="center" flexWrap="wrap">
            <Text>Reset the bar to the default?</Text>
            <Button
              key="reset-yes"
              label="Yes, reset"
              variant="primary"
              onPress={async () => {
                await changeWithUndo(() => DEFAULT_LAYOUT, 'Reset to default')
                await update($, selected, () => '')
                await update($, confirm, () => false)
              }}
            />
            <Button key="reset-no" label="No" onPress={() => update($, confirm, () => false)} />
          </Box>
        ) : (
          <Box key="actions" flexDirection="row" columnGap={2} rowGap={1} alignItems="center" flexWrap="wrap">
            <Button key="reset" label="Reset to default" onPress={() => update($, confirm, () => true)} />
            {/* The desktop app and VS Code close a pane from its frame; the terminal and the phone get a Done. */}
            {e.surface === 'terminal' || e.surface === 'mobile'
              ? [<Button key="done" label="Done" variant="primary" onPress={() => $.ui.close({ id: PANE })} />]
              : []}
          </Box>
        )}
        <Box key="links" flexDirection="row" columnGap={1} flexWrap="wrap">
          <Text key="header" dimColor>{`usage-bar${version === '' ? '' : ` ${version}`}`}</Text>
          <Text dimColor>·</Text>
          {/* The terminal prints a link's label and then its address: there the address alone. */}
          <Link key="link-repo" href="https://github.com/sudosamir/usage-bar" {...(isTerminal ? {} : { label: 'GitHub' })} />
          <Text dimColor>·</Text>
          <Link key="link-site" href="https://sudosamir.com" {...(isTerminal ? {} : { label: 'sudosamir.com' })} />
        </Box>
      </Box>
    )
  })
}
