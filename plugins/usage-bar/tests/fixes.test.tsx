import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

import {
  BAND, NOW, START, TRANSCRIPT, after, commanded, filesAre, prompted, said, sessionIs, shownTokens, startShowing, storeHolds, textsOf, toolResult, turn, usageIs,
} from './kit'

// What two audits of 0.9.1 found, each with its own test (0.9.2).

const MIN = 60_000
const DAY = 86_400_000
const PANE = {
  plugin: 'usage-bar',
  component: 'Pane',
  requestId: 'usage-bar',
  props: { title: 'usage-bar', isFocused: true, bodyColumns: 80, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

type Drawn = Parameters<typeof textsOf>[0]
const words = async (ui: Drawn) => (await textsOf(ui)).map(t => t.text)
/** The figure before `word`: the bar draws `12 prompts`. */
const before = async (ui: Drawn, word: RegExp) => {
  const texts = await words(ui)
  return texts[texts.findIndex(text => word.test(text)) - 1]
}
const on_ = (ids: readonly string[]) => ids.map(id => ({ id, on: true }))
const shownIn = (stored: unknown) => (stored as { id: string; on: boolean }[]).filter(item => item.on).map(item => item.id)
const row = (value: object) => JSON.stringify(value)
const stamp = (at: number) => new Date(at).toISOString()
const lines = (...rows: string[]) => ({ [TRANSCRIPT]: `${rows.join('\n')}\n` })

/** Enough of the session's events for a test that starts it by itself. */
const events = (on: On, model = () => 'claude-opus-5-5') => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('classic.SessionStart', () => ({}))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: 'ok' }))
  on('session.model', () => ({ value: model() }))
}
const typed = ($: Parameters<TestBody>[0], text = 'hi') => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } } as never)

// --- Working time and the last turn of a reopened chat

const reopened = NOW - 5_000
const oneMinute = [prompted('a', NOW - 10 * DAY), said('m1', 1, 0, 0, 1, NOW - 10 * DAY + MIN)]
const CUT_OFF = '[Tool call interrupted: the session ended before this call\'s result was recorded, so its outcome is unknown.]'
const result = (id: string, at: number, content: string, more: object = {}) =>
  row({ type: 'user', timestamp: stamp(at), ...more, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } })
const calls = (id: string, name: string, at: number) =>
  row({ type: 'assistant', timestamp: stamp(at), message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] } })

for (const [what, added] of [
  ['the answer by no model', row({ type: 'assistant', timestamp: stamp(reopened), message: { id: 's', model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } })],
  ['a cut-off call’s result', result('t9', reopened, CUT_OFF)],
  ['a call ended by the closing', result('t9', reopened, 'The user doesn’t want to proceed', { toolDenialKind: 'user-rejected', toolDenialBeforeRun: true })],
] as const) {
  test(`a chat reopened after ten days: ${what}, added then, is no work`, async ($, on) => {
    const { ui } = await startShowing([$, on], ['worked', 'last'], lines(...oneMinute, added))
    expect([await after(ui, 'worked'), await after(ui, 'last')].map(t => t?.text)).toEqual(['1m', '1m 0s'])
    await ui.unmount()
  })
}

test('a turn that goes on after a question: the wait for the answer is no work', async ($, on) => {
  const start = NOW - 5 * 3_600_000
  const { ui } = await startShowing(
    [$, on],
    ['worked', 'last'],
    lines(prompted('a', start), calls('q1', 'AskUserQuestion', start + MIN), result('q1', start + 61 * MIN, 'Yes'), said('m2', 1, 0, 0, 1, start + 63 * MIN)),
  )
  expect([await after(ui, 'worked'), await after(ui, 'last')].map(t => t?.text)).toEqual(['3m', '3m 0s'])
  await ui.unmount()
})

test('a call the person stopped while it ran is work up to then', async ($, on) => {
  const start = NOW - 5 * 3_600_000
  const stopped = result('t1', start + 31 * MIN, 'The user doesn’t want to proceed', { toolDenialKind: 'user-rejected' })
  const { ui } = await startShowing([$, on], ['worked'], lines(prompted('a', start), calls('t1', 'Agent', start + MIN), stopped))
  expect((await after(ui, 'worked'))?.text).toBe('31m')
  await ui.unmount()
})

for (const [app, isInteractive, last] of [['an app, whose turn length has it in', false, '3m 0s'], ['the terminal, which leaves it out itself', true, '7m 0s']] as const) {
  test(`live, a question’s wait is no work either: ${app}`, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    usageIs(on, 21, 38, 12)
    storeHolds(on, on_(['last']))
    sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
    events(on)
    on('tool.call', async () => {
      await clock.advance(4 * MIN) // the person thinks
      return { result: {} } as never
    })
    await $.session.start({ ...START, isInteractive })
    await $.turn.start({ text: 'hi', turnId: 't1' } as never)
    await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as never)
    await $.turn.complete({ ...turn(1, 0, 0, 1), durationMs: 7 * MIN })
    const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
    expect((await after(ui, 'last'))?.text).toBe(last)
    await ui.unmount()
  })
}

test('a long command is work: only the waits above are left out', async ($, on) => {
  const start = NOW - 5 * 3_600_000
  const { ui } = await startShowing([$, on], ['worked'], lines(prompted('a', start), calls('t1', 'Bash', start + MIN), toolResult(start + 61 * MIN)))
  expect((await after(ui, 'worked'))?.text).toBe('1h 1m')
  await ui.unmount()
})

// --- Prompts of a reopened chat

const queued = (kind: string, commandMode = 'prompt') =>
  row({ type: 'attachment', timestamp: stamp(NOW - 50_000), attachment: { type: 'queued_command', commandMode, prompt: 'also this', origin: { kind } } })

test('prompts of a reopened chat: those typed while Claude worked and an app’s count, skills and messages from others don’t', async ($, on) => {
  const fromApp = row({ type: 'user', timestamp: stamp(NOW - 30_000), promptSource: 'sdk', turnOrigin: 'sdk', message: { role: 'user', content: 'b' } })
  const { ui } = await startShowing(
    [$, on],
    ['prompts', 'last'],
    lines(
      prompted('a', NOW - 60_000),
      queued('human'),
      queued('peer'),
      queued('task-notification', 'task-notification'),
      said('m1', 1, 0, 0, 1, NOW - 40_000),
      prompted('<command-message>review</command-message>\n<command-name>/review</command-name>', NOW - 39_000),
      commanded('clear', NOW - 38_000),
      fromApp,
      said('m2', 1, 0, 0, 1, NOW - 23_000),
    ),
  )
  expect(await before(ui, /^prompts$/)).toBe('3')
  expect((await after(ui, 'last'))?.text).toBe('7s') // the app's prompt began a turn; the queued one didn't
  await ui.unmount()
})

// --- Reading the transcript

/** A started session whose transcript read answers `read(times read so far)`. */
const readingBy = async ([$, on]: Parameters<TestBody>, read: (time: number) => string, layout = ['prompts', 'tokens']) => {
  const clock = mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  storeHolds(on, on_(layout))
  sessionIs(on, () => ({ id: 's1', transcriptPath: TRANSCRIPT }))
  events(on)
  let times = 0
  on('fs.exists', () => ({ value: true }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', (_, e) => {
    if (e.path !== TRANSCRIPT) return { value: '{}' }
    const text = (e.offset ?? 0) === 0 ? read(++times) : ''
    return { value: text }
  })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  return { ui, clock, times: () => times }
}
const locked = () => {
  throw new Error('fs.read failed: EBUSY')
}
const TWO = `${prompted('a', NOW - 9_000)}\n${said('m1', 1_000, 0, 0, 50, NOW - 5_000)}\n`

test('a transcript that can’t be read for a moment is read at the next check', async ($, on) => {
  const { ui, clock } = await readingBy([$, on], time => (time === 1 ? locked() : TWO))
  expect(await before(ui, /^prompts?$/)).toBe('0')
  await clock.advance(15_000)
  expect(await before(ui, /^prompts?$/)).toBe('1')
  expect(await shownTokens(ui)).toEqual(['1k', '50'])
  await ui.unmount()
})

test('a transcript that can never be read is given up after 5 tries: the session counts from 0', async ($, on) => {
  const { ui, clock, times } = await readingBy([$, on], locked)
  for (let i = 0; i < 10; i++) await clock.advance(15_000)
  expect(times()).toBe(5)
  await typed($)
  expect(await before(ui, /^prompts?$/)).toBe('1')
  await ui.unmount()
})

test('prompts sent while the transcript can’t be read still count once it is given up', async ($, on) => {
  const { ui, clock } = await readingBy([$, on], locked)
  await typed($)
  await typed($)
  expect(await before(ui, /^prompts?$/)).toBe('2')
  for (let i = 0; i < 10; i++) await clock.advance(15_000)
  expect(await before(ui, /^prompts?$/)).toBe('2')
  await ui.unmount()
})

test('a transcript in Chinese, cut inside characters: no piece grows over the 4 MiB a read may return', async ($, on) => {
  const text = `${row({ type: 'user', message: { role: 'user', content: '汉'.repeat(3_000_000) } })}\n${TWO}`
  const bytes = new TextEncoder().encode(text)
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  storeHolds(on, on_(['prompts']))
  sessionIs(on, () => ({ id: 's1', transcriptPath: TRANSCRIPT }))
  events(on)
  on('fs.exists', () => ({ value: true }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', (_, e) => {
    if (e.path !== TRANSCRIPT) return { value: '{}' }
    const from = e.offset ?? 0
    const piece = new TextDecoder().decode(bytes.slice(from, from + (e.length ?? bytes.length)))
    if (new TextEncoder().encode(piece).length > 4 * 1024 * 1024) throw new Error('over 4 MiB')
    return { value: piece }
  })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await before(ui, /^prompts?$/)).toBe('1')
  await ui.unmount()
})

test('a turn that ends while the transcript is read counts once, and two checks at once share the read', { options: { numbers: 'full' } }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  storeHolds(on, on_(['tokens']))
  let now = { id: 's1', transcriptPath: '' }
  sessionIs(on, () => now)
  events(on)
  let file = `${said('m1', 100, 0, 0, 10)}\n`
  let open = () => {}
  let started = () => {}
  const gate = new Promise<void>(resolve => (open = resolve))
  const isReading = new Promise<void>(resolve => (started = resolve))
  let firsts = 0
  on('fs.list', () => ({ value: [] }))
  on('fs.read', async (_, e) => {
    if (e.path !== '/t/s2.jsonl') return { value: '{}' }
    const text = file.slice(e.offset ?? 0)
    if (e.offset === 0 && ++firsts === 1) {
      started()
      await gate
    }
    return { value: text }
  })
  await $.session.start(START)
  now = { id: 's2', transcriptPath: '/t/s2.jsonl' }
  const switching = $.classic.SessionStart({ source: 'resume', session_id: 's2', transcript_path: now.transcriptPath, cwd: '/work' } as never)
  await isReading
  const checking = clock.advance(15_000)
  file += `${said('m2', 1_000, 0, 0, 8)}\n` // the turn's row, then its event
  await $.turn.complete(turn(1_000, 0, 0, 8))
  open()
  await Promise.all([switching, checking])
  expect(firsts).toBe(2) // the shared read, and one more for what came in meanwhile
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await shownTokens(ui)).toEqual(['1,100', '18'])
  await ui.unmount()
})

test('a message whose first row came before its last count: the largest counts', { options: { numbers: 'full' } }, async ($, on) => {
  const { ui } = await startShowing([$, on], ['tokens'], lines(said('m1', 100, 0, 0, 1), said('m1', 100, 0, 0, 2_585), said('m1', 100, 0, 0, 2_585)))
  expect(await shownTokens(ui)).toEqual(['100', '2,585'])
  await ui.unmount()
})

test('a file locked during five events at once is one failed try, not five', async ($, on) => {
  let isLocked = true
  const { ui, clock } = await readingBy([$, on], () => (isLocked ? locked() : TWO))
  for (let i = 0; i < 6; i++) await $.turn.start({ text: 'hi', turnId: `t${i}` } as never)
  isLocked = false
  await clock.advance(15_000)
  expect(await before(ui, /^prompts?$/)).toBe('1')
  await ui.unmount()
})

test('/resume tells its session before the engine moves to it: its figures and name show at once and stay', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  storeHolds(on, on_(['prompts', 'title']))
  let now = { id: 's1', transcriptPath: '/t/s1.jsonl' }
  sessionIs(on, () => now)
  filesAre(on, { '/t/s1.jsonl': `${prompted('a', NOW - MIN)}\n`, '/t/s2.jsonl': `${[3, 2, 1].map(i => prompted('b', NOW - i * MIN)).join('\n')}\n` })
  events(on)
  await $.session.start(START)
  await $.classic.SessionStart({ source: 'resume', session_id: 's2', transcript_path: '/t/s2.jsonl', session_title: 'My chat', cwd: '/work' } as never)
  await clock.advance(15_000) // a check while the engine still names the old session
  now = { id: 's2', transcriptPath: '/t/s2.jsonl' }
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect([await before(ui, /^prompts$/), (await after(ui, 'chat'))?.text]).toEqual(['3', 'My chat'])
  now = { id: 's1', transcriptPath: '/t/s1.jsonl' } // and back, hidden
  await clock.advance(75_000)
  expect(await before(ui, /^prompts?$/)).toBe('1')
  await ui.unmount()
})

// --- A window that has reset

for (const [percent, minutes] of [[92, -1], [100, -1], [100, 0]] as const) {
  test(`a limit read at ${percent}% whose window reset ${-minutes} minutes ago shows dashes, not old news`, async ($, on) => {
    const { ui } = await startShowing([$, on], ['five', 'fiveReset', 'pace', 'seven', 'sevenReset'], undefined, undefined, {
      usage: { rateLimits: ['five_hour', 'seven_day'].map(kind => ({ kind, percentUsed: percent, resetsAt: stamp(NOW + minutes * MIN) })) },
    })
    const texts = await words(ui)
    expect(texts.filter(text => /%|limit|reached|0m/.test(text) && text !== '21%')).toEqual([])
    for (const word of ['5h', '7d', 'pace', '↻']) expect((await after(ui, word))?.text).toBe('—')
    await ui.press({ key: 'item-seven' })
    expect((await words(ui))[0]).toMatch(new RegExp(`^Your 7-day limit reset at .* \\(last reading: ${percent}%\\)\\.$`))
    await ui.unmount()
  })
}

test('a reset time moved by a moment just before it: one message, when the later time comes', async ($, on) => {
  const usage = { rateLimits: [{ kind: 'five_hour', percentUsed: 40, resetsAt: stamp(NOW + 20_000) }] }
  const toasts: string[] = []
  const { ui, clock } = await startShowing([$, on], ['five'], undefined, () => {
    on('session.surfaces', () => ({ value: ['vscode'] }))
    on('ui.toast', (_, e) => {
      toasts.push(String((e as { text: unknown }).text))
      return { value: undefined } as never
    })
  }, { usage })
  await clock.advance(15_000)
  usage.rateLimits = [{ kind: 'five_hour', percentUsed: 40, resetsAt: stamp(NOW + 40_000) }]
  await clock.advance(15_000)
  expect(toasts).toEqual([])
  for (let i = 0; i < 4; i++) await clock.advance(15_000)
  expect(toasts).toEqual(['Your 5-hour limit has reset. Full budget again.'])
  await ui.unmount()
})

// --- The context and auto-compact

/** A session in a 1M window that compacts at `compact.at` (undefined: off). Set `tokens`, then `check()`. */
const filling = async ([$, on]: Parameters<TestBody>, tokens: number, at: number | undefined, model = () => 'claude-opus-5-5', shown = ['ctx'], saved: Record<string, unknown> = {}) => {
  const clock = mock.clock(on, { now: NOW })
  const compact = { at, asked: 0, isBroken: false }
  const now = { tokens }
  const toasts: string[] = []
  on('session.usage', (_, e) => {
    const isAsked = (e as { breakdown?: string }).breakdown === 'summary'
    if (isAsked) compact.asked++
    if (isAsked && compact.isBroken) throw new Error('busy')
    const breakdown = { isAutoCompactEnabled: compact.at !== undefined, ...(compact.at === undefined ? {} : { autoCompactThreshold: compact.at }) }
    const context = { window: 1_000_000, tokens: now.tokens, percent: Math.round(now.tokens / 10_000), ...(isAsked ? { breakdown } : {}) }
    return { value: { startedAt: NOW, context, rateLimits: [] } } as never
  })
  const layout = ['five', 'fiveReset', 'pace', 'ctx', 'cost', 'last', 'prompts', 'branch'].map(id => ({ id, on: shown.includes(id) }))
  const store = storeHolds(on, layout, saved)
  sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
  events(on, model)
  on('session.surfaces', () => ({ value: ['vscode'] }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text: unknown }).text))
    return { value: undefined } as never
  })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  const color = async (to: number) => {
    now.tokens = to
    await clock.advance(15_000)
    return (await after(ui, 'ctx'))?.color
  }
  return { ui, compact, toasts, color, clock, store }
}

test('the context warns shortly before auto-compact: yellow at 75% of the way there, red and the message at 90%', async ($, on) => {
  const { ui, toasts, color } = await filling([$, on], 200_000, 400_000)
  expect([await color(299_000), await color(300_000), await color(359_000)]).toEqual(['green', 'yellow', 'yellow'])
  expect(toasts).toEqual([])
  expect(await color(360_000)).toBe('red')
  expect(toasts).toEqual(['The context is at 36% and Claude Code compacts it at about 40%. Finish this task or start a new chat soon.'])
  await color(390_000)
  expect(toasts.length).toBe(1)
  await color(60_000) // compacted, then full again
  await color(365_000)
  expect(toasts.length).toBe(2)
  await ui.press({ key: 'item-ctx' })
  expect((await words(ui)).join(' ')).toMatch(/Claude Code compacts the conversation at about 400k tokens \(40%\)\./)
  await ui.unmount()
})

test('with auto-compact off the context goes by the whole window: yellow from 60%, red and the message at 80%', async ($, on) => {
  const { ui, toasts, color } = await filling([$, on], 367_000, undefined)
  expect([await color(380_000), await color(600_000), await color(790_000)]).toEqual(['green', 'yellow', 'yellow'])
  expect(toasts).toEqual([])
  expect(await color(800_000)).toBe('red')
  expect(toasts).toEqual(['The context is at 80%. Finish this task or start a new chat soon.'])
  await ui.press({ key: 'item-ctx' })
  expect((await words(ui)).join(' ')).toMatch(/Auto-compact is off, so Claude Code does not compact this chat by itself\./)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await words(pane)).join(' ')).toMatch(/On: a message at 80% of a limit or the context/)
  await pane.unmount()
  await ui.unmount()
})

test('auto-compact turned off since it was asked: no warning at its old point', async ($, on) => {
  const { ui, compact, toasts, color } = await filling([$, on], 350_000, 400_000)
  compact.at = undefined
  expect(await color(362_000)).toBe('green')
  expect(toasts).toEqual([])
  await ui.unmount()
})

test('where auto-compact comes is asked as the context grows, not at every check', async ($, on) => {
  const { ui, compact, clock, color } = await filling([$, on], 200_000, 400_000)
  for (let i = 0; i < 10; i++) await clock.advance(15_000)
  expect(compact.asked).toBe(1)
  await color(249_000)
  expect(compact.asked).toBe(1)
  await color(250_000)
  expect(compact.asked).toBe(2)
  await ui.unmount()
})

test('a new model with the same window compacts elsewhere: asked again at once', async ($, on) => {
  let model = 'claude-opus-5-5'
  const { ui, compact, color } = await filling([$, on], 150_000, 400_000, () => model)
  expect(await color(151_000)).toBe('green')
  model = 'claude-sonnet-5-6'
  compact.at = 160_000
  expect(await color(151_000)).toBe('red')
  await ui.unmount()
})

test('where auto-compact comes could not be asked: the last point stands, and the next check asks again', async ($, on) => {
  const { ui, compact, color } = await filling([$, on], 200_000, 400_000)
  compact.isBroken = true
  expect(await color(365_000)).toBe('red')
  compact.isBroken = false
  compact.at = 700_000
  expect(await color(366_000)).toBe('green')
  await ui.unmount()
})

test('with the context off the bar and warnings off, nobody needs the auto-compact point: it is not asked', async ($, on) => {
  const { compact, color, clock, store, ui } = await filling([$, on], 200_000, 400_000, undefined, ['five'], { warnings: false })
  await color(300_000)
  expect(compact.asked).toBe(0)
  store.put('warnings', true)
  await clock.advance(15_000)
  await clock.advance(15_000)
  expect(compact.asked).toBe(1)
  await ui.unmount()
})

test('red from 100%: the warning still comes at 99.5%, as the figure turns red, but doesn’t say the limit is reached', { options: { alert_at: 100 } }, async ($, on) => {
  const toasts: string[] = []
  const { ui } = await startShowing([$, on], ['five'], undefined, () => {
    on('session.surfaces', () => ({ value: ['vscode'] }))
    on('ui.toast', (_, e) => {
      toasts.push(String((e as { text: unknown }).text))
      return { value: undefined } as never
    })
  }, { usage: { rateLimits: [{ kind: 'five_hour', percentUsed: 99.5, resetsAt: stamp(NOW + 134 * MIN) }] } })
  expect(toasts).toEqual(['Your 5-hour usage is at >99%. At this rate you reach the limit in <1m.'])
  await ui.unmount()
})

// --- Names from outside

const copyOf = (branch: string, root = '/work') => ({ vcs: 'git', root, mainRoot: null, revision: 'abc1234def567', branch, defaultBranch: 'main', remote: null })

for (const [what, name, drawn] of [
  ['a control character', 'main\u009b31m', 'main 31m'],
  ['a mark that turns the text around', 'main\u202egnp.exe', 'maingnp.exe'],
  ['200 characters', 'x'.repeat(200), `${'x'.repeat(39)}…`],
] as const) {
  test(`a branch’s name with ${what} is drawn, and the rest of the bar with it`, async ($, on) => {
    const { ui } = await startShowing([$, on], ['five', 'branch'], undefined, () => {
      on('vcs.detect', () => copyOf(name))
      on('vcs.status', () => ({ changes: [], unpublished: 0 }))
    })
    expect((await after(ui, 'git'))?.text).toBe(drawn)
    expect((await after(ui, '5h'))?.text).toBe('38%')
    await ui.unmount()
  })
}

test('a session’s name and a file’s with control characters: the bar, the details and the ⚙ pane draw', async ($, on) => {
  const edit = row({ type: 'user', toolUseResult: { filePath: '/w/a\u001b[31m.ts', structuredPatch: [{ lines: ['+a'] }] } })
  const { ui } = await startShowing([$, on], ['title', 'edits'], lines(row({ type: 'ai-title', aiTitle: 'My\u001b chat' }), edit), () =>
    on('session.model', () => ({ value: 'claude-opus-5-5' })),
  )
  expect((await after(ui, 'chat'))?.text).toBe('My chat')
  await ui.press({ key: 'item-edits' })
  expect((await words(ui)).join(' ')).toMatch(/Latest: a \[31m\.ts\./)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await words(pane)).toContain('My chat')
  await pane.unmount()
  await ui.unmount()
})

test('a long name is cut between characters, wide ones counted as two cells', async ($, on) => {
  const names = [`${'x'.repeat(28)}😀${'y'.repeat(9)}`, '汉'.repeat(20), '汉'.repeat(15), `${'x'.repeat(27)}👨‍👩‍👧${'y'.repeat(9)}`]
  let name = ''
  const { ui, clock } = await startShowing([$, on], ['title'], { ...lines('{}') }, () => {
    on('session.model', () => ({ value: 'm' }))
    on('classic.UserPromptSubmit', () => ({}))
  })
  const drawn: (string | undefined)[] = []
  for (name of names) {
    await $.classic.UserPromptSubmit({ session_title: name, prompt: 'x' } as never)
    drawn.push((await after(ui, 'chat'))?.text)
  }
  await clock.advance(0)
  expect(drawn).toEqual([`${'x'.repeat(28)}…`, `${'汉'.repeat(14)}…`, '汉'.repeat(15), `${'x'.repeat(27)}👨‍👩‍👧…`])
  await ui.unmount()
})

test('the ⚙ pane counts wide characters in what fits, and says when the 7-day reset was left out', async ($, on) => {
  const { ui } = await startShowing([$, on], ['title', 'five', 'fiveReset', 'pace'], undefined, () => {
    on('session.model', () => ({ value: 'm' }))
    on('classic.UserPromptSubmit', () => ({}))
  })
  await ui.unmount()
  const fits = async (columns: number) => {
    const bar = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: columns } })
    const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
    const line = (await words(pane)).find(text => /in your panel/.test(text))
    await pane.unmount()
    await bar.unmount()
    return line
  }
  await $.classic.UserPromptSubmit({ session_title: 'x'.repeat(15), prompt: 'x' } as never)
  const latin = await fits(110)
  await $.classic.UserPromptSubmit({ session_title: '汉'.repeat(15), prompt: 'x' } as never)
  expect([latin, await fits(110)].map(line => line?.slice(0, 11))).toEqual(['Fits on one', 'Wraps to 2 '])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'preset-limits' })
  await pane.unmount()
  expect(await fits(76)).toBe('Fits on one row in your panel, with the 7-day reset left out to make room.')
  expect(await fits(200)).toBe('Fits on one row in your panel.')
})

test('the details name every MCP server, however many: the failed one is not cut off', async ($, on) => {
  const servers = [...Array.from({ length: 24 }, (_, i) => ({ name: `claude.ai connector number ${i}`, state: 'needs-auth' })), { name: 'my-db', state: 'failed' }]
  const { ui } = await startShowing([$, on], ['mcp'], undefined, () =>
    on('state.get', (_, e, next) => ((e as { key: string }).key === 'servers' ? ({ value: { value: servers, version: 1 } } as never) : next(e))),
  )
  await ui.press({ key: 'item-mcp' })
  expect((await words(ui)).join(' ')).toMatch(/my-db: failed/)
  await ui.unmount()
})

test('files edited on Windows show by name, not with their whole path', async ($, on) => {
  const edit = row({ type: 'user', toolUseResult: { filePath: 'C:\\Users\\Ann\\src\\a.ts', structuredPatch: [{ lines: ['+a'] }] } })
  const { ui } = await startShowing([$, on], ['edits'], lines(edit))
  await ui.press({ key: 'item-edits' })
  expect(await words(ui)).toContain('Latest: a.ts.')
  await ui.unmount()
})

// --- The bar across sessions, and Undo

const shownNow = async (pane: { findAll: (query: { type: 'Button' }) => Promise<{ key?: string }[]> }) =>
  (await pane.findAll({ type: 'Button' })).flatMap(button => (button.key?.startsWith('remove-') === true ? [button.key.slice(7)] : []))

test('a preset pressed twice: Undo brings back the bar from before the first press', async ($, on) => {
  const { ui, store } = await startShowing([$, on], ['ctx', 'five', 'cost'])
  const own = shownIn(store.valueOf_('layout'))
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const drawn = await shownNow(pane)
  await pane.press({ key: 'preset-minimal' })
  await pane.press({ key: 'preset-minimal' })
  expect(await shownNow(pane)).toEqual(['ctx', 'five', 'fiveReset'])
  await pane.press({ key: 'undo' })
  expect(await shownNow(pane)).toEqual(drawn)
  expect(shownIn(store.valueOf_('layout')).slice(0, 1)).toEqual(own.slice(0, 1))
  await pane.unmount()
  await ui.unmount()
})

test('a change after a removal ends its Undo, which would take that change back too', async ($, on) => {
  const { ui } = await startShowing([$, on], ['ctx', 'five', 'cost'])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'remove-ctx' })
  expect(await pane.find({ type: 'Button', key: 'undo' })).toBeDefined()
  await pane.press({ key: 'add-clock' })
  expect(await pane.find({ type: 'Button', key: 'undo' })).toBeUndefined()
  expect(await shownNow(pane)).toContain('clock')
  await pane.unmount()
  await ui.unmount()
})

test('a change here is made to the bar another session saved last, which stays', async ($, on) => {
  const { ui, store } = await startShowing([$, on], ['ctx', 'five'])
  store.put('layout', [{ id: 'ctx', on: true }, { id: 'five', on: true }, { id: 'model', on: true }])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'add-clock' })
  const saved = shownIn(store.valueOf_('layout'))
  expect(saved).toContain('model')
  expect(saved).toContain('clock')
  expect(await shownNow(pane)).toEqual(saved)
  await pane.unmount()
  await ui.unmount()
})

test('Undo leaves a change another session saved meanwhile, and says so', async ($, on) => {
  const toasts: string[] = []
  const { ui, store } = await startShowing([$, on], ['ctx', 'five'], undefined, () =>
    on('ui.toast', (_, e) => {
      toasts.push(String((e as { text: unknown }).text))
      return { value: undefined } as never
    }),
  )
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'remove-ctx' })
  store.put('layout', [{ id: 'five', on: true }, { id: 'clock', on: true }])
  await pane.press({ key: 'undo' })
  expect(shownIn(store.valueOf_('layout'))).toContain('clock')
  expect(toasts).toEqual(['Another session changed the bar meanwhile, so nothing was undone.'])
  await pane.unmount()
  await ui.unmount()
})

test('a bar that can’t be saved: the change shows, with a message and Undo', async ($, on) => {
  const toasts: string[] = []
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
  events(on)
  on('store.get', () => ({ value: undefined, version: 0 }))
  on('store.set', () => {
    throw new Error('disk full')
  })
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text: unknown }).text))
    return { value: undefined } as never
  })
  await $.session.start(START)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'remove-ctx' })
  expect(await shownNow(pane)).not.toContain('ctx')
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toMatch(/^The bar could not be saved, so this change is for this session only: ./)
  expect(await pane.find({ type: 'Button', key: 'undo' })).toBeDefined()
  await pane.unmount()
})

test('the saved bar can’t be read for a moment: the change is saved all the same', async ($, on) => {
  let isLocked = false
  const toasts: string[] = []
  on('store.get', { key: 'layout' }, (_, e, next) => {
    if (isLocked) throw new Error('locked')
    return next(e)
  })
  const { ui, store } = await startShowing([$, on], ['ctx', 'five'], undefined, () =>
    on('ui.toast', (_, e) => {
      toasts.push(String((e as { text: unknown }).text))
      return { value: undefined } as never
    }),
  )
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  isLocked = true
  await pane.press({ key: 'add-clock' })
  expect(shownIn(store.valueOf_('layout'))).toContain('clock')
  expect(toasts).toEqual([])
  await pane.unmount()
  await ui.unmount()
})

test('“Reset the bar?” left open when the pane was closed is not asked again', async ($, on) => {
  const { ui } = await startShowing([$, on], ['ctx'], undefined, () => on('ui.open', () => ({ value: { isPlaced: true } }) as never))
  let pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'reset' })
  expect(await pane.find({ type: 'Button', key: 'reset-yes' })).toBeDefined()
  await pane.unmount()
  await ui.press({ key: 'gear' })
  pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await pane.find({ type: 'Button', key: 'reset-yes' })).toBeUndefined()
  await pane.unmount()
  await ui.unmount()
})

// --- Git

test('git that hangs: no second look for two minutes, the start and Undo don’t wait, and then a new look counts', async ($, on) => {
  let looks = 0
  const { ui, clock } = await startShowing([$, on], ['ctx', 'branch'], undefined, () => {
    on('session.surfaces', () => ({ value: ['vscode'] }))
    on('vcs.detect', () => copyOf('main'))
    on('vcs.status', async () => {
      if (++looks === 1) await new Promise<void>(() => {})
      return { changes: [], unpublished: 0 }
    })
  })
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'remove-ctx' })
  expect(await pane.find({ type: 'Button', key: 'undo' })).toBeDefined()
  await pane.unmount()
  await $.turn.complete(turn(1, 0, 0, 1))
  await clock.advance(60_000)
  expect(looks).toBe(1)
  expect((await after(ui, 'git'))?.text).toBe('—')
  await clock.advance(60_000)
  expect((await after(ui, 'git'))?.text).toBe('main')
  await ui.unmount()
})

test('the branch follows the session to another folder (/cd, a worktree)', async ($, on) => {
  let root = '/work'
  const { ui, clock } = await startShowing([$, on], ['branch'], undefined, () => {
    on('session.surfaces', () => ({ value: ['vscode'] }))
    on('session.root', () => ({ value: root }))
    on('vcs.detect', (_, e) => copyOf(e.path === '/wt' ? 'feature' : 'main', e.path))
    on('vcs.status', () => ({ changes: [], unpublished: 0 }))
  })
  expect((await after(ui, 'git'))?.text).toBe('main')
  root = '/wt'
  await clock.advance(60_000)
  expect((await after(ui, 'git'))?.text).toBe('feature')
  await ui.unmount()
})

// --- The model, the effort and the name

test('a model chosen with /model shows within 15 seconds; a fallback answering stays shown', async ($, on) => {
  let chosen = 'claude-opus-5-5'
  const { ui, clock } = await startShowing([$, on], ['model'], undefined, () => {
    on('session.model', () => ({ value: chosen }))
    on('turn.step', async function* (_, e) {
      return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null } as never
    })
  })
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'claude-haiku-5-5', messageCount: 1 } as never)
  for await (const _ of stream) {
    // drained
  }
  await stream.result
  await clock.advance(15_000)
  expect((await after(ui, 'model'))?.text).toBe('Haiku 5.5')
  chosen = 'claude-sonnet-5-6'
  await clock.advance(15_000)
  expect((await after(ui, 'model'))?.text).toBe('Sonnet 5.6')
  await ui.unmount()
})

test('a compaction keeps the name and effort; a /clear, even one hidden from the mod, drops the old name', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  storeHolds(on, on_(['title', 'prompts']))
  let now = { id: 's1', transcriptPath: '/t/s1.jsonl' }
  sessionIs(on, () => now)
  filesAre(on, { '/t/s1.jsonl': `${row({ type: 'ai-title', aiTitle: 'Old chat' })}\n${prompted('a', NOW - MIN)}\n` })
  events(on)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  await $.classic.SessionStart({ source: 'compact', session_id: 's1', transcript_path: now.transcriptPath, cwd: '/work' } as never)
  expect((await after(ui, 'chat'))?.text).toBe('Old chat')
  now = { id: 's2', transcriptPath: '/t/s2.jsonl' } // a /clear whose event never came; its file isn't written yet
  await typed($)
  expect((await after(ui, 'chat'))?.text).toBe('—')
  await $.turn.start({ text: 'hi', turnId: 't1' } as never)
  await clock.advance(15_000)
  expect(await before(ui, /^prompts?$/)).toBe('1') // the new chat's first, counted once
  await ui.unmount()
})

// --- Work done and tool calls

const patch = (file: string, added: number) => ({ filePath: file, hunks: [{ lines: Array.from({ length: added }, (_, i) => `+${i}`) }] })
const shell = (files: object[], shared = true) => row({ type: 'user', toolUseResult: { bashEditDiff: { files, shared } } })

test('two commands at once whose records overlap only in part: each file’s change counts once', async ($, on) => {
  const { ui } = await startShowing([$, on], ['edits'], lines(shell([patch('/w/a', 2)]), shell([patch('/w/a', 2), patch('/w/b', 1)])))
  const texts = await words(ui)
  expect(texts).toContain('+3')
  expect(texts).toContain('2 files')
  await ui.unmount()
})

test('two commands at once that each changed the same file: both changes count', async ($, on) => {
  const { ui } = await startShowing([$, on], ['edits'], lines(shell([patch('/w/a', 2)]), shell([patch('/w/a', 5)])))
  const texts = await words(ui)
  expect(texts).toContain('+7')
  expect(texts).toContain('1 file')
  await ui.unmount()
})

test('a refused call counts live as it does from the transcript; a tool called “constructor” is a tool like any other', async ($, on) => {
  const { ui } = await startShowing([$, on], ['tools'], lines(calls('t1', 'Bash', NOW), calls('t2', 'constructor', NOW), result('t1', NOW, 'no', { toolDenialKind: 'user-rejected' })), () => {
    on('tool.call', () => ({ deny: 'no' }))
  })
  expect(await before(ui, /^tools?$/)).toBe('2')
  await $.tool.call({ tool: 'Bash', command: 'ls' } as never)
  expect(await before(ui, /^tools?$/)).toBe('3')
  await ui.unmount()
})
