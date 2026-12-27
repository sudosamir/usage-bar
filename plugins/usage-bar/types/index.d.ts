/**
 * What the session has done so far: read from its transcript files when the mod loads into it, then added as it goes.
 * Tokens count the main loop and subagents; prompts and working time the main loop alone.
 */
export type Tally = {
  /** The session these totals are for; another id (a resume, a /clear) means they are read again. */
  session: string
  /** Input tokens, cache reads and cache writes included. */
  input: number
  /** Of those, the ones read from the prompt cache. */
  cached: number
  /** Output tokens. */
  output: number
  /** Prompts the person sent: typed, or a suggestion taken; not commands, tool results or answers to Claude's questions. */
  prompts: number
  /** Milliseconds Claude spent on the main loop's turns, without the time a reopened chat lay closed. */
  workedMs: number
  /** The main loop's last turn, in milliseconds; null before the first. */
  lastTurnMs: number | null
  /** Lines Claude's edits added and removed (Edit, Write; subagents' too). */
  added: number
  removed: number
  /** The files those edits touched, each once. */
  files: string[]
  /** Tool calls by tool name, main loop and subagents. */
  tools: Record<string, number>
}

/** What `git status` counts in a repository, as Starship does: a file staged and changed again is in both. */
export type GitState = {
  conflicts: number
  deleted: number
  renamed: number
  /** Changed in the folder and not staged. */
  changed: number
  staged: number
  /** New files git doesn't follow yet. */
  untracked: number
  /** No branch is checked out, but a commit. */
  isDetached: boolean
  /** The branch it is compared with (`origin/main`); '' for none. */
  upstream: string
  /** Commits to push and to pull, the latter as of the last `git fetch`; null where git can't compare. */
  ahead: number | null
  behind: number | null
  stashes: number
}

/** The git state of the session's folder: as `$.vcs` tells it, and what `git status` adds. */
export type Repo = {
  /** False until asked once. */
  known: boolean
  isRepo: boolean
  /** The branch, or a detached head's short revision. */
  label: string
  /** Changes not committed, untracked files included. */
  dirty: boolean
  /** What `git status` says; null where it isn't asked (another system, a folder not trusted) or fails: then `dirty` is all there is. */
  git: GitState | null
}

/** The ⚙ pane's last change, for its Undo: the layouts before and after it, and what it did. */
export type Undo = { layout: Layout; after: Layout; label: string; id: number }

/** A window of a limit as kept in `$.store`, the 5-hour ones under `history`, the 7-day ones under `weeks`: when it resets, its highest % seen, and when it was first seen at the limit. */
export type Past = { readonly at: number; readonly percent: number; readonly full?: number }

/** A preset of the person's own, kept in `$.store` under `presets`: the items on the bar, in order. */
export type Preset = { readonly name: string; readonly items: readonly ItemId[] }

/** An item the bar can show. */
export type ItemId =
  | 'ctx'
  | 'tokens'
  | 'five'
  | 'fiveReset'
  | 'pace'
  | 'seven'
  | 'sevenReset'
  | 'budget'
  | 'time'
  | 'worked'
  | 'prompts'
  | 'edits'
  | 'branch'
  | 'clock'
  | 'last'
  | 'cost'
  | 'agents'
  | 'mcp'
  | 'tools'
  | 'model'
  | 'effort'
  | 'title'

/** What the session runs on, as the terminal status line shows it: '' while not known. */
export type Running = { model: string; effort: string; title: string }

/** The bar's items in the order shown, each on or off: what the ⚙ pane sets, kept across sessions in `$.store`. */
export type Layout = readonly { readonly id: ItemId; readonly on: boolean }[]

declare module 'claude-code' {
  interface PluginState {
    'usage-bar': {
      /**
       * Kept under a shape tag: v0.1.0 stored tokens counted from load, without `session`; v0.2 had no prompts or
       * working time; v0.3's first had no edits or last turn; v0.4 had prompt-cache fields and no tool counts; up to v0.8.1 no edits by shell commands; up to v0.9.1 idle time counted as worked; up to v0.12.0 no cached tokens. A tally of an older shape is declined and read
       * again from the transcript.
       */
      tokens: Shaped<Tally>
      /** The token count at which Claude Code compacts by itself, for the context's color and warning; 0 while not known, -1 when that is off. */
      compactAt: number
      /** Bumped to redraw: by each usage measurement and every 15 seconds for the countdowns and the clock. */
      tick: number
      /** The ⚙ pane's choice, loaded from `$.store` at session start. */
      layout: Layout
      /**
       * The folder's branch and changes, asked at start, after each turn and once a minute while shown. Under a shape tag
       * since v0.11.0: before, it had no `git`.
       */
      repo: Shaped<Repo>
      /** The item selected in the ⚙ pane's "On the bar" list, which its toolbar moves or removes; '' for none. */
      selected: string
      /** The bar item whose details show above the bar ('' for none). */
      details: string
      /** The ⚙ pane asks "Reset the bar to the default?" while this is true. */
      confirm: boolean
      /** The ⚙ pane shows the field for a new preset's name. */
      naming: boolean
      /** The person's preset the ⚙ pane asks "Delete…?" about, by name; '' for none. */
      dropping: string
      /** The ⚙ pane's last change, which its Undo takes back for a few seconds; null for none. */
      undo: Undo | null
      /** The main loop's model and effort (from each model request) and the session's name (from each prompt). */
      running: Running
      /** The ⚙ pane's switch for the warnings before a limit, as `$.store` holds it for every session. */
      warnings: boolean
      /** The switch for the chime with a warning or a reset, held the same way. */
      sound: boolean
    }
  }
}
