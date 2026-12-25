import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

import { ALL_ITEMS, BAND, NOW, START, TRANSCRIPT, after, filesAre, prompted, said, sessionIs, shownTokens, startShowing, storeHolds, textsOf, turn, usageIs } from './kit'

// More of what 0.9.2 fixes: the cases that `fixes.test.tsx` left open, each found by breaking the code on purpose.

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
/** A whole layout with only these on, in this order: nothing is filled in from the default bar. */
const only = (...ids: string[]) => [...ids.map(id => ({ id, on: true })), ...ALL_ITEMS.filter(id => !ids.includes(id)).map(id => ({ id, on: false }))]
const shownIn = (stored: unknown) => (stored as { id: string; on: boolean }[]).filter(item => item.on).map(item => item.id)
const row = (value: object) => JSON.stringify(value)
const stamp = (at: number) => new Date(at).toISOString()
const lines = (...rows: string[]) => ({ [TRANSCRIPT]: `${rows.join('\n')}\n` })

/** Enough of the session's events for a test that starts it by itself. */
const events = (on: On, model: () => string = () => 'claude-opus-5-5') => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('classic.SessionStart', () => ({}))
  on('classic.UserPromptSubmit', () => ({}))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: 'ok' }))
  on('session.model', () => ({ value: model() }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null } as never
  })
}
const toastsOf = (on: On) => {
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text: unknown }).text))
    return { value: undefined } as never
  })
  return toasts
}
/** One model request of the main loop. */
const step = async ($: Parameters<TestBody>[0], model: string, effort?: string) => {
  const stream = $.turn.step({ turnId: 't1', index: 0, model, messageCount: 1, ...(effort === undefined ? {} : { effort }) } as never)
  for await (const _ of stream) {
    // drained
  }
  await stream.result
}

/** A session by itself: its layout, and what its transcripts and git answer, each changeable as the test goes. */
const running = async ([$, on]: Parameters<TestBody>, layout: object[], files: Record<string, () => string | Promise<string>> = {}, beneath?: () => void) => {
  const clock = mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  const store = storeHolds(on, layout)
  const now = { id: 's1', transcriptPath: '/t/s1.jsonl', model: 'claude-opus-5-5' }
  sessionIs(on, () => now)
  events(on, () => now.model)
  const reads: string[] = []
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 0, mtimeMs: 0, isLink: false } }))
  on('fs.read', async (_, e) => {
    const file = files[e.path]
    if (file === undefined) {
      if (e.path.endsWith('plugin.json')) return { value: '{}' }
      throw new Error(`ENOENT: no such file, open '${e.path}'`)
    }
    if ((e.offset ?? 0) === 0) reads.push(e.path)
    return { value: (await file()).slice(e.offset ?? 0) }
  })
  beneath?.()
  return { clock, store, now, reads }
}
const gateOf = () => {
  let open = () => {}
  const gate = new Promise<void>(resolve => (open = resolve))
  return { gate, open: () => open() }
}
declare const setTimeout: (run: () => void, ms: number) => unknown
/** Lets what was started and not awaited get as far as it can. */
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 40))

// --- The ⚙ pane's words

test('yellow and red set to the same %: the descriptions name red alone', { options: { warn_at: 80, alert_at: 80 } }, async ($, on) => {
  const { ui } = await startShowing([$, on], ['five', 'seven'])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'pick-five' })
  expect((await words(pane)).join(' ')).toMatch(/as a gauge and a %\. Red from 80%\./)
  await pane.press({ key: 'pick-seven' })
  expect((await words(pane)).join(' ')).toMatch(/you have used\. Green below 80%, red from there\./)
  await pane.unmount()
  await ui.unmount()
})

test('what fits counts a dash for MCP, and wide characters in a model’s and a branch’s name', async ($, on) => {
  const wide = '汉'.repeat(10)
  const { clock, store } = await running([$, on], only('mcp', 'clock'), {}, () => {
    on('session.surfaces', () => ({ value: ['vscode'] }))
    on('session.root', () => ({ value: '/work' }))
    on('vcs.detect', () => copyOf(wide))
    on('vcs.status', () => ({ changes: [], unpublished: 0 }))
  })
  /** What the pane says of these two items at `columns`, and one column narrower. */
  const fits = async (ids: string[], columns: number) => {
    store.put('layout', only(...ids))
    await $.session.start(START)
    await clock.advance(0)
    const said: (string | undefined)[] = []
    for (const bodyColumns of [columns, columns - 1]) {
      const bar = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns } })
      const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
      said.push((await words(pane)).find(text => /in your panel/.test(text))?.slice(0, 15))
      await pane.unmount()
      await bar.unmount()
    }
    return said
  }
  const both = ['Fits on one row', 'Wraps to 2 rows']
  // The narrowest whole width: `MCP —` 7.6, the separator 3.2, `13:00` 5.5, the ⚙ 4.5; ten wide characters are 20.
  expect(await fits(['mcp', 'clock'], 21)).toEqual(both)
  expect(await fits(['branch', 'clock'], 37)).toEqual(both)
  await step($, wide)
  expect(await fits(['model', 'clock'], 41)).toEqual(both)
})

test('the 7-day reset left out of a bar of two rows is said too; not on the bar at all, it isn’t', async ($, on) => {
  const { ui } = await startShowing([$, on], [])
  await ui.unmount()
  const fits = async (columns: number) => {
    const bar = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: columns } })
    const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
    const line = (await words(pane)).find(text => /in your panel/.test(text))
    await pane.unmount()
    await bar.unmount()
    return line
  }
  const press = async (key: string) => {
    const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
    await pane.press({ key })
    await pane.unmount()
  }
  await press('preset-minimal')
  expect(await fits(40)).toBe('Fits on one row in your panel.')
  await press('preset-limits')
  expect(await fits(26)).toBe(
    'Wraps to 2 rows in your panel; the first ends at 5-hour reset. The 7-day reset is left out to make room. Remove an item or pick a shorter preset.',
  )
})

// --- Names from outside

const copyOf = (branch: string, root = '/work') => ({ vcs: 'git', root, mainRoot: null, revision: 'abc1234def567', branch, defaultBranch: 'main', remote: null })

for (const [what, name, drawn] of [
  ['a line separator', 'main\u2028x', 'main x'],
  ['control characters at its ends', '\u0007main\u0007', 'main'],
  ['marks that set a direction', 'ma\u2066in\u2069\u200e\u061c', 'main'],
  ['20 hearts', '❤️'.repeat(25), `${'❤️'.repeat(19)}…`],
  ['25 Korean characters', '가'.repeat(25), `${'가'.repeat(19)}…`],
  ['40 characters', 'x'.repeat(40), 'x'.repeat(40)],
  ['41 characters', 'x'.repeat(41), `${'x'.repeat(39)}…`],
] as const) {
  test(`a branch’s name with ${what}`, async ($, on) => {
    const { ui } = await startShowing([$, on], ['branch'], undefined, () => {
      on('vcs.detect', () => copyOf(name))
      on('vcs.status', () => ({ changes: [], unpublished: 0 }))
    })
    expect((await after(ui, 'git'))?.text).toBe(drawn)
    await ui.unmount()
  })
}

test('a model’s and an effort’s name with control characters are drawn', async ($, on) => {
  await running([$, on], only('model', 'effort'))
  await $.session.start(START)
  await step($, 'My\u0007model', 'very\u001bhigh')
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect([(await after(ui, 'model'))?.text, (await after(ui, 'effort'))?.text]).toEqual(['My model', 'very high'])
  await ui.unmount()
})

test('a file’s name in the details is cut at 60 characters, each by itself', async ($, on) => {
  const edits = ['x'.repeat(200), 'b.ts'].map(name => row({ type: 'user', toolUseResult: { filePath: `/w/${name}`, structuredPatch: [{ lines: ['+a'] }] } }))
  const { ui } = await startShowing([$, on], ['edits'], lines(...edits))
  await ui.press({ key: 'item-edits' })
  expect(await words(ui)).toContain(`Latest: ${'x'.repeat(59)}…, b.ts.`)
  await ui.unmount()
})

test('why a sound could not play, or the bar not be saved, is said without control characters', async ($, on) => {
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  events(on)
  on('session.id', () => ({ value: 's1' }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows' } }) as never)
  const toasts = toastsOf(on)
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'no\u0007device' } }) as never)
  on('store.get', () => ({ value: undefined, version: 0 }))
  on('store.set', () => {
    throw new Error('disk\u001bfull')
  })
  await $.session.start(START)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'sound-play' })
  await pane.press({ key: 'remove-ctx' })
  expect(toasts.length).toBe(2)
  expect(toasts.filter(text => /[\u0000-\u001f]/.test(text))).toEqual([])
  expect(toasts[0]).toMatch(/^The sound could not play: .*no device/)
  await pane.unmount()
})

// --- Reading the transcript

const oneMinute = [prompted('a', NOW - 10 * DAY), said('m1', 1, 0, 0, 1, NOW - 10 * DAY + MIN)]
test('no prompts: a command written as blocks, a shell line typed while Claude worked, a row an app added by itself', async ($, on) => {
  const { ui } = await startShowing(
    [$, on],
    ['prompts'],
    lines(
      prompted('a', NOW - 60_000),
      row({ type: 'user', timestamp: stamp(NOW - 50_000), origin: { kind: 'human' }, message: { role: 'user', content: [{ type: 'text', text: '<command-name>/review</command-name>' }] } }),
      row({ type: 'attachment', timestamp: stamp(NOW - 40_000), attachment: { type: 'queued_command', commandMode: 'bash', prompt: 'ls', origin: { kind: 'human' } } }),
      row({ type: 'user', timestamp: stamp(NOW - 30_000), promptSource: 'system', message: { role: 'user', content: 'go on' } }),
    ),
  )
  expect(await before(ui, /^prompts?$/)).toBe('1')
  await ui.unmount()
})

test('a hook’s text between two answers doesn’t end the turn, nor lengthen it', async ($, on) => {
  const text = row({ type: 'user', timestamp: stamp(NOW - 5_000), message: { role: 'user', content: 'from a hook' } })
  const { ui } = await startShowing([$, on], ['last'], lines(prompted('a', NOW - MIN), said('m1', 1, 0, 0, 1, NOW - 40_000), text))
  expect((await after(ui, 'last'))?.text).toBe('20s')
  await ui.unmount()
})

test('rows out of order: the turn lasts to its latest', async ($, on) => {
  const { ui } = await startShowing(
    [$, on],
    ['last'],
    lines(prompted('a', NOW - MIN), said('m1', 1, 0, 0, 1, NOW - 20_000), said('m2', 1, 0, 0, 1, NOW - 30_000)),
  )
  expect((await after(ui, 'last'))?.text).toBe('40s')
  await ui.unmount()
})

const failing = (message: string, exists: () => boolean) =>
  async ($: Parameters<TestBody>[0], on: On): Promise<number> => {
    const { clock, reads } = await running([$, on], only('prompts'), {
      '/t/s1.jsonl': () => {
        throw new Error(message)
      },
    }, () => on('fs.exists', () => ({ value: exists() })))
    await $.session.start(START)
    for (let i = 0; i < 3; i++) await clock.advance(15_000)
    return reads.length
  }

test('a transcript not written yet is not a failed read, whichever way it is told: read once', async ($, on) => {
  expect(await failing('fs.read failed: no such file', () => false)($, on)).toBe(1)
})

test('a disk that answers nothing: read again at the next check', async ($, on) => {
  const read = failing('EIO', () => {
    throw new Error('EIO')
  })
  expect(await read($, on)).toBe(4)
})

test('failed reads of one chat don’t count against the next one', async ($, on) => {
  let isLocked = true
  const { clock, now } = await running([$, on], only('prompts'), {
    '/t/s1.jsonl': () => {
      throw new Error('EBUSY')
    },
    '/t/s2.jsonl': () => {
      if (isLocked) throw new Error('EBUSY')
      return `${prompted('a', NOW)}\n`
    },
  }, () => on('fs.exists', () => ({ value: true })))
  await $.session.start(START)
  for (let i = 0; i < 3; i++) await clock.advance(15_000)
  Object.assign(now, { id: 's2', transcriptPath: '/t/s2.jsonl' })
  await clock.advance(15_000)
  isLocked = false
  await clock.advance(15_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await before(ui, /^prompts?$/)).toBe('1')
  await ui.unmount()
})

test('a switch while the first chat is read: the second is read by itself, once, and the first’s end changes nothing', async ($, on) => {
  const first = gateOf()
  const second = gateOf()
  const { clock, now, reads } = await running([$, on], only('prompts'), {
    '/t/s1.jsonl': () => '',
    '/t/s2.jsonl': async () => {
      await first.gate
      return `${prompted('a', NOW)}\n${prompted('b', NOW)}\n${prompted('c', NOW)}\n`
    },
    '/t/s3.jsonl': async () => {
      await second.gate
      return `${prompted('a', NOW)}\n${prompted('b', NOW)}\n`
    },
  })
  await $.session.start(START)
  Object.assign(now, { id: 's2', transcriptPath: '/t/s2.jsonl' })
  void clock.advance(15_000)
  await settle()
  Object.assign(now, { id: 's3', transcriptPath: '/t/s3.jsonl' })
  void clock.advance(15_000)
  await settle()
  first.open()
  await settle()
  void clock.advance(15_000)
  await settle()
  expect(reads.filter(path => path === '/t/s3.jsonl').length).toBe(1)
  second.open()
  await settle()
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await before(ui, /^prompts?$/)).toBe('2')
  await ui.unmount()
})

test('the first chat read last: its totals don’t replace the second’s', async ($, on) => {
  const first = gateOf()
  const { clock, now } = await running([$, on], only('prompts'), {
    '/t/s1.jsonl': () => '',
    '/t/s2.jsonl': async () => {
      await first.gate
      return `${prompted('a', NOW)}\n`
    },
    '/t/s3.jsonl': () => `${prompted('a', NOW)}\n${prompted('b', NOW)}\n`,
  })
  await $.session.start(START)
  Object.assign(now, { id: 's2', transcriptPath: '/t/s2.jsonl' })
  void clock.advance(15_000)
  await settle()
  Object.assign(now, { id: 's3', transcriptPath: '/t/s3.jsonl' })
  await clock.advance(15_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await before(ui, /^prompts?$/)).toBe('2')
  first.open()
  await settle()
  expect(await before(ui, /^prompts?$/)).toBe('2')
  await ui.unmount()
})

test('a tool call that ends while the transcript is read counts once', async ($, on) => {
  const gate = gateOf()
  const call = row({ type: 'assistant', message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } })
  let file = `${prompted('a', NOW)}\n`
  const { clock, now, reads } = await running([$, on], only('tools'), {
    '/t/s1.jsonl': () => '',
    '/t/s2.jsonl': async () => {
      const text = file
      await gate.gate
      return text
    },
  }, () => on('tool.call', () => ({ result: {} }) as never))
  await $.session.start(START)
  Object.assign(now, { id: 's2', transcriptPath: '/t/s2.jsonl' })
  void clock.advance(15_000)
  await settle()
  file += `${call}\n` // its row, after the read began
  await $.tool.call({ tool: 'Bash', command: 'ls' } as never)
  gate.open()
  await settle()
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await before(ui, /^tools?$/)).toBe('1')
  expect(reads.filter(path => path === '/t/s2.jsonl').length).toBe(2)
  await ui.unmount()
})

test('files past those a shared record shows, in two commands’ records: counted once', async ($, on) => {
  const record = row({ type: 'user', toolUseResult: { bashEditDiff: { files: [], changedFiles: ['/w/c'], changedLines: [{ added: 4, removed: 1 }], shared: true } } })
  const { ui } = await startShowing([$, on], ['edits'], lines(record, record))
  const texts = await words(ui)
  expect(texts).toContain('+4')
  expect(texts).toContain('−1')
  await ui.unmount()
})

// --- A window that has reset

test('a limit that reset two days ago: its details name the day', async ($, on) => {
  const at = new Date(NOW - 2 * DAY)
  const { ui } = await startShowing([$, on], ['seven'], undefined, undefined, { usage: { rateLimits: [{ kind: 'seven_day', percentUsed: 92, resetsAt: at.toISOString() }] } })
  await ui.press({ key: 'item-seven' })
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  expect((await words(ui))[0]).toBe(`Your 7-day limit reset at ${at.toDateString().slice(0, 3)} ${time} (last reading: 92%).`)
  await ui.unmount()
})

for (const [what, first, then] of [
  ['moved again after the message', 20_000, 25_000],
  ['moved to a moment already past', 70_000, 25_000],
] as const) {
  test(`a reset time ${what}: one message`, async ($, on) => {
    const limit = (at: number) => [{ kind: 'five_hour', percentUsed: 40, resetsAt: stamp(NOW + at) }]
    const usage = { rateLimits: limit(first) }
    let toasts: string[] = []
    const { ui, clock } = await startShowing([$, on], ['five'], undefined, () => {
      toasts = toastsOf(on)
      on('session.surfaces', () => ({ value: ['vscode'] }))
    }, { usage })
    for (let i = 0; i < 2; i++) await clock.advance(15_000)
    usage.rateLimits = limit(then)
    for (let i = 0; i < 6; i++) await clock.advance(15_000)
    expect(toasts).toEqual(['Your 5-hour limit has reset. Full budget again.'])
    await ui.unmount()
  })
}

// --- The context and auto-compact

/** A session whose context and auto-compact point the test sets; `asked` counts the looks for that point. */
const filling = async ([$, on]: Parameters<TestBody>, surfaces: string[] = ['vscode'], isFailing = false) => {
  const clock = mock.clock(on, { now: NOW })
  const now = { id: 's1', transcriptPath: '', tokens: 100_000, window: 1_000_000, at: 400_000 as number | undefined, asked: 0, isFailing }
  on('session.usage', (_, e) => {
    const isAsked = (e as { breakdown?: string }).breakdown === 'summary'
    if (isAsked) now.asked++
    if (isAsked && now.isFailing) throw new Error('no breakdown')
    const breakdown = { isAutoCompactEnabled: now.at !== undefined, ...(now.at === undefined ? {} : { autoCompactThreshold: now.at }) }
    const context = { window: now.window, tokens: now.tokens, percent: Math.round((now.tokens / now.window) * 100), ...(isAsked ? { breakdown } : {}) }
    return { value: { startedAt: NOW, context, rateLimits: [] } } as never
  })
  storeHolds(on, only('ctx'))
  sessionIs(on, () => now)
  events(on)
  on('session.surfaces', () => ({ value: surfaces }) as never)
  const toasts = toastsOf(on)
  await $.session.start(START)
  const to = async (tokens: number) => {
    now.tokens = tokens
    await clock.advance(15_000)
  }
  return { now, toasts, to }
}

test('a small dip before auto-compact doesn’t warn again', async ($, on) => {
  const { toasts, to } = await filling([$, on])
  await to(360_000)
  await to(320_000) // 80% of the way: not emptied enough
  await to(360_000)
  expect(toasts.length).toBe(1)
  await to(319_000)
  await to(360_000)
  expect(toasts.length).toBe(2)
})

test('auto-compact turned off since it was asked: the warning at 80% of the window still comes', async ($, on) => {
  const { now, toasts, to } = await filling([$, on])
  await to(350_000)
  now.at = undefined
  await to(362_000)
  expect(toasts).toEqual([])
  await to(800_000)
  expect(toasts).toEqual(['The context is at 80%. Finish this task or start a new chat soon.'])
})

test('another chat, or a model with another window: where auto-compact comes is asked again', async ($, on) => {
  const { now, to } = await filling([$, on])
  expect(now.asked).toBe(1)
  now.id = 's2'
  await to(100_000)
  expect(now.asked).toBe(2)
  now.window = 200_000
  await to(100_000)
  expect(now.asked).toBe(3)
})

test('a background run, which no app shows, doesn’t ask where auto-compact comes', async ($, on) => {
  const { now, to } = await filling([$, on], [])
  await to(300_000)
  expect(now.asked).toBe(0)
})

// --- The bar across sessions, and Undo

const shownNow = async (pane: { findAll: (query: { type: 'Button' }) => Promise<{ key?: string }[]> }) =>
  (await pane.findAll({ type: 'Button' })).flatMap(button => (button.key?.startsWith('remove-') === true ? [button.key.slice(7)] : []))

/** A bar whose save meets `conflicts` saves of another session, each of which adds the next of `theirs`. */
const contested = async ([$, on]: Parameters<TestBody>, theirs: string[]) => {
  const held = { value: only('ctx', 'five') as object[], version: 1 }
  let writes = 0
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
  events(on)
  const toasts = toastsOf(on)
  on('store.get', (_, e) => (e.key === 'layout' ? { ...held } : { value: undefined, version: 0 }))
  on('store.set', (_, e) => {
    if (e.key !== 'layout') return { value: { isSet: true, version: 1 } } as never
    const next = theirs.shift()
    if (next !== undefined) Object.assign(held, { value: only(...shownIn(held.value), ...(next === '' ? [] : [next])), version: held.version + 1 })
    if (e.ifVersion !== undefined && e.ifVersion !== held.version) return { value: { isSet: false, version: held.version } } as never
    writes++
    Object.assign(held, { value: JSON.parse(JSON.stringify(e.value)), version: held.version + 1 })
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: held.version } } as never
  })
  await $.session.start(START)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  return { pane, held, toasts, writes: () => writes }
}

test('other sessions save between this one’s look and its save, twice: every change stays', async ($, on) => {
  const { pane, held, toasts } = await contested([$, on], ['model', 'effort'])
  await pane.press({ key: 'add-clock' })
  expect(shownIn(held.value)).toEqual(['ctx', 'five', 'model', 'effort', 'clock'])
  expect(await shownNow(pane)).toEqual(['ctx', 'five', 'model', 'effort', 'clock'])
  expect(toasts).toEqual([])
  await pane.unmount()
})

test('another session that never stops saving: after 6 tries a message says so', async ($, on) => {
  const theirs = Array.from({ length: 20 }, () => '')
  const { pane, toasts, writes } = await contested([$, on], theirs)
  await pane.press({ key: 'add-clock' })
  expect(toasts).toEqual(['The bar could not be saved, so this change is for this session only: another session keeps changing it'])
  expect([writes(), 20 - theirs.length]).toEqual([0, 6])
  expect(await shownNow(pane)).toContain('clock')
  await pane.unmount()
})

test('a change that changes nothing isn’t saved', async ($, on) => {
  const { pane, writes } = await contested([$, on], [])
  await pane.press({ key: 'preset-minimal' })
  await pane.press({ key: 'preset-minimal' })
  expect(writes()).toBe(1)
  await pane.unmount()
})

test('a bar saved by another version, with an item this one doesn’t know: a change drops it and keeps the rest', async ($, on) => {
  const { ui, store } = await startShowing([$, on], ['ctx', 'five'])
  store.put('layout', [{ id: 'ctx', on: true }, { id: 'weather', on: true }, { id: 'model', on: true }])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'add-clock' })
  const saved = shownIn(store.valueOf_('layout'))
  expect(saved).not.toContain('weather')
  expect(saved).toEqual(await shownNow(pane))
  expect((store.valueOf_('layout') as object[]).length).toBe(ALL_ITEMS.length)
  await pane.unmount()
  await ui.unmount()
})

test('“To end” on an item another session took off meanwhile doesn’t bring it back', async ($, on) => {
  const { store } = await running([$, on], only('ctx', 'five', 'cost'))
  await $.session.start(START)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'pick-ctx' })
  store.put('layout', only('five', 'cost'))
  await pane.press({ key: 'bottom' })
  expect(shownIn(store.valueOf_('layout'))).toEqual(['five', 'cost'])
  expect(await shownNow(pane)).toEqual(['five', 'cost'])
  await pane.unmount()
})

test('an Undo and a “Reset the bar?” left open by the last load of the mod are gone after the next', async ($, on) => {
  await running([$, on], only('ctx', 'five'))
  await $.session.start(START)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'remove-ctx' })
  await pane.press({ key: 'reset' })
  expect([await pane.find({ type: 'Button', key: 'undo' }), await pane.find({ type: 'Button', key: 'reset-yes' })].map(b => b !== undefined)).toEqual([true, true])
  await $.session.start(START)
  expect([await pane.find({ type: 'Button', key: 'undo' }), await pane.find({ type: 'Button', key: 'reset-yes' })].map(b => b !== undefined)).toEqual([false, false])
  await pane.unmount()
})

test('the branch and the session’s name show at once when added, by + or by a preset', async ($, on) => {
  const { store } = await running([$, on], only('ctx'), { '/t/s1.jsonl': () => `${row({ type: 'ai-title', aiTitle: 'My chat' })}\n` }, () => {
    on('session.surfaces', () => ({ value: ['vscode'] }))
    on('vcs.detect', () => copyOf('main'))
    on('vcs.status', () => ({ changes: [], unpublished: 0 }))
  })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'preset-dev' })
  await settle()
  expect((await after(ui, 'git'))?.text).toBe('main')
  await pane.press({ key: 'add-title' })
  await settle()
  expect((await after(ui, 'chat'))?.text).toBe('My chat')
  expect(shownIn(store.valueOf_('layout'))).toContain('title')
  await pane.unmount()
  await ui.unmount()
})

// --- Git

/** The branch of a session whose `git` the test answers; `looks` counts the times it was asked. */
const branching = async ([$, on]: Parameters<TestBody>, surfaces: string[], root: () => string) => {
  const git = { branch: 'main', looks: 0, gate: Promise.resolve() }
  const started = await running([$, on], only('branch'), {}, () => {
    on('session.surfaces', () => ({ value: surfaces }) as never)
    on('session.root', () => ({ value: root() }))
    on('vcs.detect', (_, e) => {
      git.looks++
      return copyOf(git.branch, e.path)
    })
    on('vcs.status', async () => {
      await git.gate
      return { changes: [], unpublished: 0 }
    })
  })
  return { ...started, git }
}

test('a look at git asked for during another one follows it', async ($, on) => {
  const { git } = await branching([$, on], ['vscode'], () => '/work')
  const slow = gateOf()
  git.gate = slow.gate
  await $.session.start(START)
  await settle()
  git.branch = 'feature' // Claude switched it while git was still looking
  await $.turn.complete(turn(1, 0, 0, 1))
  slow.open()
  await settle()
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect((await after(ui, 'git'))?.text).toBe('feature')
  expect(git.looks).toBe(2)
  await ui.unmount()
})

test('git is not asked every minute in a background run', async ($, on) => {
  const { clock, git } = await branching([$, on], [], () => '/work')
  await $.session.start(START)
  await settle()
  const first = git.looks
  for (let i = 0; i < 3; i++) await clock.advance(MIN)
  expect([first, git.looks]).toEqual([1, 1])
})

test('where the session is can’t be told: the folder it started in; no folder yet: a dash, not “no repo”', async ($, on) => {
  let root = () => ''
  const { clock, git } = await branching([$, on], ['vscode'], () => root())
  await $.session.start(START)
  await settle()
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect([(await after(ui, 'git'))?.text, git.looks]).toEqual(['—', 0])
  root = () => {
    throw new Error('not in this version')
  }
  await clock.advance(MIN)
  await settle()
  expect((await after(ui, 'git'))?.text).toBe('main')
  await ui.unmount()
})

test('a chat resumed in another folder: its branch shows at once', async ($, on) => {
  let root = '/work'
  const { git, now } = await branching([$, on], ['vscode'], () => root)
  await $.session.start(START)
  await settle()
  root = '/other'
  git.branch = 'other'
  Object.assign(now, { id: 's2', transcriptPath: '/t/s2.jsonl' })
  await $.classic.SessionStart({ source: 'resume', session_id: 's2', transcript_path: '/t/s2.jsonl', cwd: '/other' } as never)
  await settle()
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect((await after(ui, 'git'))?.text).toBe('other')
  await ui.unmount()
})

// --- The model, the effort and the name

test('a /clear hidden from the mod drops the effort; one it sees drops the name, and the new chat’s own name stays', async ($, on) => {
  const { clock, now } = await running([$, on], only('title', 'effort'))
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  const drawn = async () => [(await after(ui, 'chat'))?.text, (await after(ui, 'effort'))?.text]
  await step($, 'claude-opus-5-5', 'high')
  await $.classic.UserPromptSubmit({ session_title: 'First', prompt: 'x' } as never)
  expect(await drawn()).toEqual(['First', 'high'])
  Object.assign(now, { id: 's2', transcriptPath: '/t/s2.jsonl' })
  await clock.advance(15_000)
  expect(await drawn()).toEqual(['—', '—'])
  Object.assign(now, { id: 's3', transcriptPath: '/t/s3.jsonl' })
  await $.classic.SessionStart({ source: 'resume', session_id: 's3', session_title: 'Third', transcript_path: '/t/s3.jsonl', cwd: '/work' } as never)
  await clock.advance(15_000)
  expect(await drawn()).toEqual(['Third', '—'])
  Object.assign(now, { id: 's4', transcriptPath: '/t/s4.jsonl' })
  await $.classic.SessionStart({ source: 'clear', session_id: 's4', transcript_path: '/t/s4.jsonl', cwd: '/work' } as never)
  expect(await drawn()).toEqual(['—', '—'])
  await ui.unmount()
})

test('the mod loaded again in the middle of a chat keeps its name, and the model that answers', async ($, on) => {
  await running([$, on], only('title', 'model'))
  await step($, 'claude-haiku-5-5')
  await $.classic.UserPromptSubmit({ session_title: 'Mine', prompt: 'x' } as never)
  await $.session.measure({ context: { window: 200_000 }, rateLimits: [], changed: ['context'] } as never) // before the start is through
  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect([(await after(ui, 'chat'))?.text, (await after(ui, 'model'))?.text]).toEqual(['Mine', 'Haiku 5.5'])
  await ui.unmount()
})

test('a model chosen in the first 15 seconds shows; a moment without a model changes nothing', async ($, on) => {
  const { clock, now } = await running([$, on], only('model'))
  await $.session.start(START)
  await step($, 'claude-haiku-5-5')
  now.model = 'claude-sonnet-5-6'
  await clock.advance(15_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect((await after(ui, 'model'))?.text).toBe('Sonnet 5.6')
  now.model = ''
  await clock.advance(15_000)
  expect((await after(ui, 'model'))?.text).toBe('Sonnet 5.6')
  await ui.unmount()
})

test('two commands at once that change one file, each its own way: both changes count', async ($, on) => {
  const record = (...added: string[]) =>
    row({ type: 'user', toolUseResult: { bashEditDiff: { files: [{ filePath: '/w/a', hunks: [{ lines: added }] }], shared: true } } })
  const { ui } = await startShowing([$, on], ['edits'], lines(record('+1', '+2'), record('+3', '+4', '+5')))
  const texts = await words(ui)
  expect(texts).toContain('+5')
  expect(texts).toContain('1 file')
  await ui.unmount()
})

test('a message whose later row has a smaller input: the larger one counts', { options: { numbers: 'full' } }, async ($, on) => {
  const { ui } = await startShowing([$, on], ['tokens'], lines(said('m1', 1_000, 0, 0, 1), said('m1', 0, 0, 0, 50)))
  expect(await shownTokens(ui)).toEqual(['1,000', '50'])
  await ui.unmount()
})

test('the first prompt after a /clear hidden from the mod, written as it enters: counted once', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  storeHolds(on, only('prompts'))
  let now = { id: 's1', transcriptPath: '' }
  sessionIs(on, () => now)
  const files: Record<string, string> = {}
  filesAre(on, files)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    files['/t/s2.jsonl'] = `${prompted('hi', NOW)}\n`
    return { text: e.text }
  })
  await $.session.start(START)
  now = { id: 's2', transcriptPath: '/t/s2.jsonl' }
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } } as never)
  await clock.advance(15_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await before(ui, /^prompts?$/)).toBe('1')
  await ui.unmount()
})

test('the next window’s figures come with the reset itself: still one message', async ($, on) => {
  const limit = (at: number) => [{ kind: 'five_hour', percentUsed: 40, resetsAt: stamp(NOW + at) }]
  const usage = { rateLimits: limit(20_000) }
  let toasts: string[] = []
  const { ui, clock } = await startShowing([$, on], ['five'], undefined, () => {
    toasts = toastsOf(on)
    on('session.surfaces', () => ({ value: ['vscode'] }))
  }, { usage })
  await clock.advance(15_000)
  usage.rateLimits = limit(20_000 + 300 * MIN)
  for (let i = 0; i < 4; i++) await clock.advance(15_000)
  expect(toasts).toEqual(['Your 5-hour limit has reset. Full budget again.'])
  await ui.unmount()
})

test('with auto-compact off the context’s details name no point of 0 tokens', async ($, on) => {
  const { now, to } = await filling([$, on])
  now.at = undefined
  await to(200_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  await ui.press({ key: 'item-ctx' })
  const said = (await words(ui)).join(' ')
  expect(said).toMatch(/Context 20% of the 1M window \(200,000 tokens\)\./)
  expect(said).not.toMatch(/at about/)
  await ui.unmount()
})

test('a Claude Code that doesn’t tell where it compacts: the warning at 80% of the window', async ($, on) => {
  const { toasts, to } = await filling([$, on], ['vscode'], true)
  await to(800_000)
  expect(toasts).toEqual(['The context is at 80%. Finish this task or start a new chat soon.'])
})
