// What the tests share: the band's address, and stand-ins for what the engine
// answers (usage figures, the session, its transcript files, a turn's usage).
import { mock } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Mounted, TestBody } from 'claude-code/testing'

export const BAND = {
  plugin: 'usage-bar',
  component: 'AbovePrompt',
  requestId: 'band',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

export const NOW = Date.parse('2026-12-12T13:00:00Z')
export const IN_2H_14M = new Date(NOW + (2 * 60 + 14) * 60_000).toISOString()
export const IN_3D_4H = new Date(NOW + (3 * 24 + 4) * 3_600_000).toISOString()

/** Stands for the engine's `$.session.usage()`; the 5h window resets in 2h 14m and the 7d one in 3d 4h, unless given. */
export const usageIs = (
  on: On,
  ctx: number | undefined,
  five: number | undefined,
  seven: number | undefined,
  resets: { five?: string; seven?: string } = {},
  more: object = {},
) =>
  on('session.usage', () => ({
    value: {
      startedAt: NOW - 600_000,
      context: { window: 200_000, ...(ctx === undefined ? {} : { percent: ctx, tokens: ctx * 2_000 }) },
      rateLimits: [
        ...(five === undefined ? [] : [{ kind: 'five_hour', percentUsed: five, resetsAt: resets.five ?? IN_2H_14M }]),
        ...(seven === undefined ? [] : [{ kind: 'seven_day', percentUsed: seven, resetsAt: resets.seven ?? IN_3D_4H }]),
      ],
      ...more,
    },
  }))

/** The items most tests draw: context, tokens and both limits with their resets and the pace. */
export const CLASSIC = ['ctx', 'tokens', 'five', 'fiveReset', 'pace', 'seven', 'sevenReset'] as const
/** Every item, in the mod's first order. */
export const ALL_ITEMS = ['ctx', 'tokens', 'five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'budget', 'time', 'worked', 'prompts', 'edits', 'branch', 'clock', 'last', 'cost', 'agents', 'mcp', 'tools', 'model', 'effort', 'title'] as const
/** A whole saved layout with CLASSIC on and every other item off, so nothing is filled in from the default. */
export const CLASSIC_LAYOUT = ALL_ITEMS.map(id => ({ id, on: (CLASSIC as readonly string[]).includes(id) }))

/** Stands for the mod's own saved `layout` state: the bar shows these items (a test of a figure, not of the default). */
export const layoutIs = (on: On, ids: readonly string[] = CLASSIC) =>
  on('state.get', (_, e, next) =>
    (e as { key: string }).key === 'layout' ? ({ value: { value: ids.map(id => ({ id, on: true })), version: 1 } } as never) : next(e),
  )

/** A `turn.complete` input with that turn's usage. */
export const turn = (input: number, cacheRead: number, cacheWrite: number, output: number, agentId?: string) => ({
  answer: 'ok',
  durationMs: 1000,
  isAborted: false,
  turnId: `t-${input}-${output}`,
  reason: 'answer' as const,
  ...(agentId === undefined ? {} : { agentId }),
  usage: {
    input_tokens: input,
    output_tokens: output,
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: cacheWrite,
    model: 'claude-opus-5-5',
  },
})

/** Stands for `$.session.id()` and `$.session.info()`; `now()` is read at each call, so a test can switch sessions. */
export const sessionIs = (on: On, now: () => { id: string; transcriptPath: string }) => {
  on('session.id', () => ({ value: now().id }))
  on('session.info', () => ({ value: { transcriptPath: now().transcriptPath } }))
}

/**
 * Stands for the files `$.fs` reads: path → text. The texts are ASCII, so a byte
 * is a character and `offset`/`length` slice them as the engine slices bytes.
 * A missing file or folder rejects, as on disk. Returns the paths read, in order.
 */
export const filesAre = (on: On, files: Record<string, string>) => {
  const reads: string[] = []
  on('fs.read', (_, e) => {
    // `plugin.json` stands for the mod's own manifest, wherever its folder is.
    const text = files[e.path] ?? (e.path.endsWith('/.claude-plugin/plugin.json') ? files['plugin.json'] : undefined)
    if (text === undefined) throw new Error(`ENOENT: no such file, open '${e.path}'`)
    reads.push(e.path)
    const from = e.offset ?? 0
    return { value: text.slice(from, e.length === undefined ? undefined : from + e.length) }
  })
  on('fs.exists', (_, e) => ({ value: files[e.path] !== undefined }))
  on('fs.stat', (_, e) => {
    const text = files[e.path]
    if (text === undefined) throw new Error(`ENOENT: no such file, stat '${e.path}'`)
    return { value: { kind: 'file' as const, size: text.length, mtimeMs: 0, isLink: false } }
  })
  on('fs.list', (_, e) => {
    const dir = `${e.path.replace(/\/$/, '')}/`
    const names = Object.keys(files)
      .filter(path => path.startsWith(dir) && !path.slice(dir.length).includes('/'))
      .map(path => path.slice(dir.length))
    if (names.length === 0) throw new Error(`ENOENT: no such file or directory, scandir '${e.path}'`)
    return {
      value: names.map(name => ({ name, kind: 'file' as const, size: files[dir + name]?.length ?? 0, mtimeMs: 0, isLink: false })),
    }
  })
  return reads
}

/**
 * Stands for a git repository on `branch` (null: a detached head) with `$.vcs`'s answers, and for `git status` printing
 * `status` (undefined: git can't be run). Returns the commands run, each with its folder; the parts can be changed later.
 */
export const gitIs = (on: On, status: string | undefined, branch: string | null = 'main', changes: readonly object[] = []) => {
  const git = { status, changes, exitCode: 0, ran: [] as { argv: readonly string[]; cwd: string | undefined }[] }
  on('vcs.detect', () => ({
    vcs: 'git', root: '/work', mainRoot: null, revision: 'abc1234def567', branch, defaultBranch: 'main', remote: null,
  }))
  on('vcs.status', () => ({ changes: git.changes, unpublished: 0 }) as never)
  on('process.run', (_, e) => {
    git.ran.push({ argv: e.argv, cwd: e.init?.cwd })
    if (git.status === undefined) throw new Error('git: command not found')
    return { value: { exitCode: git.exitCode, stdout: git.status, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return git
}

/** What `git status --porcelain=v2 --branch` prints first, on a branch that follows origin's: `ab` as `+0 -0`. */
export const headOf = (ab = '+0 -0', branch = 'main') =>
  `# branch.oid 9b22e8d04ac3d6022daad6228885416f8eda0df8\n# branch.head ${branch}\n# branch.upstream origin/${branch}\n# branch.ab ${ab}\n`

const stamp = (at: number | undefined) => (at === undefined ? {} : { timestamp: new Date(at).toISOString() })

/** One transcript row of an assistant message, as Claude Code writes it (one row per content block). */
export const said = (id: string, input: number, cacheRead: number, cacheWrite: number, output: number, at?: number) =>
  JSON.stringify({
    type: 'assistant',
    uuid: `u-${id}`,
    ...stamp(at),
    message: {
      id,
      role: 'assistant',
      content: [{ type: 'text', text: 'ok' }],
      usage: {
        input_tokens: input,
        cache_read_input_tokens: cacheRead,
        cache_creation_input_tokens: cacheWrite,
        output_tokens: output,
      },
    },
  })

/** One transcript row of a user message. */
export const asked = (text: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: text } })

/** A prompt row as Claude Code writes it: `origin` says who sent it (`human`: typed, or a suggestion taken). */
export const prompted = (text: string, at: number, origin = 'human') =>
  JSON.stringify({ type: 'user', uuid: `p-${at}`, ...stamp(at), origin: { kind: origin }, message: { role: 'user', content: text } })

/** A tool's result, sent back as a user row (an answer to Claude's question is one too). */
export const toolResult = (at: number) =>
  JSON.stringify({
    type: 'user',
    uuid: `r-${at}`,
    ...stamp(at),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
  })

/** A slash command's row: no `origin`, its line wrapped in tags. */
export const commanded = (name: string, at: number) =>
  JSON.stringify({
    type: 'user',
    uuid: `c-${at}`,
    ...stamp(at),
    message: { role: 'user', content: `<command-name>/${name}</command-name>\n<command-message>${name}</command-message>` },
  })

/** A hidden row Claude Code adds (a skill's text, an image's path). */
export const hidden = (text: string, at: number) =>
  JSON.stringify({ type: 'user', uuid: `h-${at}`, ...stamp(at), isMeta: true, message: { role: 'user', content: text } })

/**
 * Stands for `$.store`, with versions as the engine keeps them: `layout` and any other keys held at the start, and
 * each value written under `layout`. `store.valueOf_` reads what is held now.
 */
export const storeHolds = (
  on: On,
  layout?: unknown,
  others: Record<string, unknown> = {},
) => {
  const written: unknown[] = []
  const held = new Map<string, { value: unknown; version: number }>()
  if (layout !== undefined) held.set('layout', { value: layout, version: 1 })
  for (const [key, value] of Object.entries(others)) held.set(key, { value, version: 1 })
  // A read answers the value with its version beside it; the engine hands the version on to a versioned read.
  on('store.get', (_, e) => held.get(e.key) ?? { value: undefined, version: 0 })
  on('store.set', (_, e) => {
    const now = held.get(e.key) ?? { value: undefined, version: 0 }
    const ifVersion = e.ifVersion
    if (ifVersion !== undefined && ifVersion !== now.version) return { value: { isSet: false, version: now.version } } as never
    held.set(e.key, { value: JSON.parse(JSON.stringify(e.value)), version: now.version + 1 })
    if (e.key === 'layout') written.push(e.value)
    return { value: ifVersion === undefined ? undefined : { isSet: true, version: now.version + 1 } } as never
  })
  return Object.assign(written, {
    valueOf_: (key: string) => held.get(key)?.value,
    /** A write by another session. */
    put: (key: string, value: unknown) => void held.set(key, { value, version: (held.get(key)?.version ?? 0) + 1 }),
  })
}

/** The figures the band shows after ↑ and ↓, each read whole (`find` matches text by inclusion). */
export const shownTokens = async (ui: Pick<Mounted, 'findAll'>): Promise<[string?, string?]> => {
  const texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
  return [texts[texts.indexOf('↑') + 1], texts[texts.indexOf('↓') + 1]]
}

export const START = { cwd: '/work', surface: 'vscode', isInteractive: true } as const
export const TRANSCRIPT = '/home/u/.claude/projects/-work/s1.jsonl'

/**
 * A started session whose saved layout ticks `items` (the rest as a fresh layout has them; none: nothing saved, the default
 * bar), in a wide panel. `files`
 * are its transcript files, the main one at TRANSCRIPT (none: a session with no transcript). `beneath` registers the
 * test's own stand-ins, before the first call on `$`.
 */
export const startShowing = async (
  [$, on]: Parameters<TestBody>,
  items: readonly string[],
  files?: Record<string, string>,
  beneath?: () => void,
  setup: { usage?: object; store?: Record<string, unknown>; resets?: { five?: string; seven?: string } } = {},
) => {
  const clock = mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12, setup.resets, setup.usage)
  const store = storeHolds(on, items.length === 0 ? undefined : items.map(id => ({ id, on: true })), setup.store) // none: nothing saved
  filesAre(on, files ?? {})
  sessionIs(on, () => ({ id: 's1', transcriptPath: files === undefined ? '' : TRANSCRIPT }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: 'ok' }))
  beneath?.()
  await $.session.start(START)
  for (let i = 0; i < 5; i++) await clock.advance(0) // git is asked at the start, but not waited for
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: 300 } })
  return { ui, clock, store }
}

/** The band's texts, each with its color. */
export const textsOf = async (ui: Pick<Mounted, 'findAll'>) =>
  (await ui.findAll({ type: 'Text' })).map(found => ({ text: found.text, color: found.props.color as string | undefined }))

/** The text after `word` on the band, or undefined. */
export const after = async (ui: Pick<Mounted, 'findAll'>, word: string) => {
  const texts = await textsOf(ui)
  const i = texts.findIndex(t => t.text === word)
  return i < 0 ? undefined : texts[i + 1]
}
