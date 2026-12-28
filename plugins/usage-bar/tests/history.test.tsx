import { expect, mock, test } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'

import { BAND, NOW, START, sessionIs, startShowing, storeHolds, usageIs } from './kit'

// Earlier 5-hour windows: each window's highest reading is kept in the mod's store, for every session, and a click on
// 5h lists the last five that are over.

const HOUR = 3_600_000
/** The current window of the kit's figures ends here. */
const RESET = NOW + 134 * 60_000
const five = (percentUsed: number, at = RESET) => ({ kind: 'five_hour', percentUsed, resetsAt: new Date(at).toISOString() })
const clock = (at: number) => `${String(new Date(at).getHours()).padStart(2, '0')}:${String(new Date(at).getMinutes()).padStart(2, '0')}`
const times = (at: number) => `${clock(at - 5 * HOUR)} – ${clock(at)}`

/** A started session whose 5h figure the test moves; `check()` lets the mod look again. */
const started = async ([$, on]: Parameters<TestBody>, store: Record<string, unknown> = {}, first = five(20)) => {
  const time = mock.clock(on, { now: NOW })
  const figures = { rateLimits: [first] as object[] }
  usageIs(on, 20, undefined, undefined, {}, figures)
  const held = storeHolds(on, undefined, store)
  sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(String(e.text)), { value: undefined }) as never)
  await $.session.start(START)
  return { held, figures, toasts, check: () => time.advance(15_000) }
}

/** A drawn node's text, its children's joined. */
const wordsIn = (node: unknown): string => {
  if (typeof node === 'string') return node
  const children = (node as { children?: unknown; props?: { children?: unknown } } | null)?.children ?? (node as { props?: { children?: unknown } } | null)?.props?.children
  return Array.isArray(children) ? children.map(wordsIn).join('') : children === undefined ? '' : wordsIn(children)
}

/** The lines under 5h's own two, once it is clicked. */
const historyOf = async (ui: Pick<Mounted, 'press' | 'find' | 'findAll'>) => {
  await ui.press({ key: 'item-five' })
  const rows = (await ui.findAll({ type: 'Box' })).filter(box => box.key?.startsWith('past-'))
  return rows.map(row => row.children.map(wordsIn).filter(text => text !== '').join(' '))
}

// --- What is kept

test('a window is kept at its highest reading, and written only when that grows', async ($, on) => {
  let writes = 0
  let reads = 0
  on('store.set', { key: 'history' }, (_, e, next) => (writes++, next(e)))
  on('store.get', { key: 'history' }, (_, e, next) => (reads++, next(e)))
  const { held, figures, check } = await started([$, on])
  expect(held.valueOf_('history')).toEqual([{ at: RESET, percent: 20 }])
  await check()
  expect([writes, reads]).toEqual([1, 1]) // the same reading again: the store isn't even asked
  figures.rateLimits = [five(47.6)]
  await check()
  expect(held.valueOf_('history')).toEqual([{ at: RESET, percent: 48 }])
  figures.rateLimits = [five(12)] // an old reading in a session left open
  await check()
  expect(held.valueOf_('history')).toEqual([{ at: RESET, percent: 48 }])
  expect(writes).toBe(2)
})

test('a reset time moved by a moment is the same window; the next window is another', async ($, on) => {
  const { held, figures, check } = await started([$, on])
  figures.rateLimits = [five(30, RESET + 1000)]
  await check()
  expect(held.valueOf_('history')).toEqual([{ at: RESET + 1000, percent: 30 }])
  figures.rateLimits = [five(4, RESET + 5 * HOUR)]
  await check()
  expect(held.valueOf_('history')).toEqual([{ at: RESET + 5 * HOUR, percent: 4 }, { at: RESET + 1000, percent: 30 }])
})

test('a second account whose window resets 10 or 40 minutes later has a row of its own; back on the first, both stay', async ($, on) => {
  const { held, figures, check } = await started([$, on], {}, five(100))
  for (const [apart, percent] of [[10, 5], [40, 64]] as const) {
    figures.rateLimits = [five(percent, RESET + apart * 60_000)]
    await check()
  }
  figures.rateLimits = [five(100)]
  await check()
  expect(held.valueOf_('history')).toEqual([
    { at: RESET + 40 * 60_000, percent: 64 },
    { at: RESET + 10 * 60_000, percent: 5 },
    { at: RESET, percent: 100, full: NOW },
  ])
})

test('reaching the limit keeps when; 99.6 % shows as 100 but has not reached it', async ($, on) => {
  const { held, figures, check } = await started([$, on], {}, five(99.6))
  expect(held.valueOf_('history')).toEqual([{ at: RESET, percent: 100 }])
  figures.rateLimits = [five(100)]
  await check()
  expect(held.valueOf_('history')).toEqual([{ at: RESET, percent: 100, full: NOW + 15_000 }])
  await check()
  expect(held.valueOf_('history')).toEqual([{ at: RESET, percent: 100, full: NOW + 15_000 }])
})

test('another session’s higher reading and its windows stay', async ($, on) => {
  let writes = 0
  on('store.set', { key: 'history' }, (_, e, next) => (writes++, next(e)))
  const other = [{ at: RESET, percent: 70 }, { at: RESET - 6 * HOUR, percent: 33 }]
  const { held, figures, check } = await started([$, on], { history: other })
  expect(held.valueOf_('history')).toEqual(other)
  figures.rateLimits = [five(25)]
  await check()
  expect(held.valueOf_('history')).toEqual(other)
  expect(writes).toBe(0)
  figures.rateLimits = [five(75)]
  await check()
  expect(held.valueOf_('history')).toEqual([{ at: RESET, percent: 75 }, other[1]])
})

test('two sessions saving at once: the later one saves on top of the other’s', async ($, on) => {
  let isFirst = true
  let put: ((key: string, value: unknown) => void) | undefined
  on('store.set', { key: 'history' }, (_, e, next) => {
    if (isFirst && put !== undefined) {
      isFirst = false
      put('history', [{ at: RESET - 6 * HOUR, percent: 81 }])
    }
    return next(e)
  })
  const { held, figures, check } = await started([$, on])
  put = held.put
  figures.rateLimits = [five(50)]
  await check()
  expect(held.valueOf_('history')).toEqual([{ at: RESET, percent: 50 }, { at: RESET - 6 * HOUR, percent: 81 }])
})

test('no more than the newest six are kept: five to show, and the one running', async ($, on) => {
  const old = [1, 2, 3, 4, 5, 6, 7].map(n => ({ at: RESET - n * 6 * HOUR, percent: n }))
  const { held } = await started([$, on], { history: old })
  expect((held.valueOf_('history') as { percent: number }[]).map(one => one.percent)).toEqual([20, 1, 2, 3, 4, 5])
})

test('nothing is kept without a reset time, for a window that is over, or of the 7-day limit in this list', async ($, on) => {
  const { held, figures, check } = await started([$, on], {}, { kind: 'five_hour', percentUsed: 50 } as never)
  figures.rateLimits = [five(60, NOW - 60_000)]
  await check()
  figures.rateLimits = [{ kind: 'seven_day', percentUsed: 60, resetsAt: new Date(RESET).toISOString() }]
  await check()
  expect(held.valueOf_('history')).toBeUndefined()
})

test('a store that can’t be written: tried again at the next check, and the warnings still come', async ($, on) => {
  let isBroken = true
  on('store.set', { key: 'history' }, (_, e, next) => {
    if (isBroken) throw new Error('locked')
    return next(e)
  })
  const { held, toasts, check } = await started([$, on], {}, five(85))
  expect(toasts.length).toBe(1)
  expect(held.valueOf_('history')).toBeUndefined()
  isBroken = false
  await check()
  expect(held.valueOf_('history')).toEqual([{ at: RESET, percent: 85 }])
})

// --- What a click on 5h shows

const DAY = 24 * HOUR
const kept = (...windows: object[]) => ({ store: { history: windows } })
/** The band with the 12 rows VS Code gives it. */
const TALL = { ...BAND, props: { ...BAND.props, maxRows: 12 } }

test('a click on 5h lists the windows that are over, newest first: day, times, gauge, highest %, and the limit', async ($, on) => {
  const [a, b, c] = [NOW - HOUR, NOW - 30 * HOUR, NOW - 9 * DAY]
  const { ui } = await startShowing([$, on], ['five'], undefined, undefined, kept({ at: RESET, percent: 38 }, { at: a, percent: 18 }, { at: b, percent: 100, full: b - 2 * HOUR }, { at: c, percent: 64 }))
  const day = (at: number) => {
    const start = new Date(at - 5 * HOUR)
    if (start.toDateString() === new Date(NOW).toDateString()) return 'Today'
    return NOW - at < 6 * DAY ? start.toDateString().slice(0, 3) : `${start.toDateString().slice(4, 7)} ${start.getDate()}`
  }
  expect(await historyOf(ui)).toEqual([
    `${day(a)} ${times(a)} 18%`,
    `${day(b)} ${times(b)} 100% limit reached by ${clock(b - 2 * HOUR)}`,
    `${day(c)} ${times(c)} 64%`,
  ])
  const box = await ui.find({ type: 'Box', key: 'details' })
  expect(box?.text).toMatch(/5-hour limit 38% used/)
  expect(box?.text).toMatch(/Earlier 5-hour windows, as last seen here/)
  expect((await ui.find({ type: 'Text', text: '18%' }))?.props.color).toBe('green')
  expect((await ui.find({ type: 'Text', text: '64%' }))?.props.color).toBe('yellow')
  expect((await ui.find({ type: 'Text', text: '100%' }))?.props.color).toBe('red')
  expect((await ui.findAll({ type: 'Svg' })).map(svg => svg.props.alt)).toContain('18% of the 5-hour limit used')
  await ui.unmount()
})

test('a window last seen just below the limit: >99%, its gauge not full; 100% only where the limit was reached', { options: { terminal: true } }, async ($, on) => {
  // Both are kept as 100: `full`, kept since the first version for a reading of 100, tells them apart.
  const [near, full] = [NOW - HOUR, NOW - 7 * HOUR]
  const { ui } = await startShowing([$, on], ['five'], undefined, undefined, kept({ at: near, percent: 100 }, { at: full, percent: 100, full: full - HOUR }))
  expect((await historyOf(ui)).map(row => row.split('–')[1]?.trim())).toEqual([`${clock(near)} >99%`, `${clock(full)} 100% limit reached by ${clock(full - HOUR)}`])
  expect((await ui.find({ type: 'Text', text: '>99%' }))?.props.color).toBe('red')
  const alts = (await ui.findAll({ type: 'Svg' })).map(svg => svg.props.alt)
  expect(alts.filter(alt => String(alt).includes('of the 5-hour'))).toEqual(['>99% of the 5-hour limit used', '100% of the 5-hour limit used'])
  await ui.press({ key: 'item-five' })
  await ui.unmount()
  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await historyOf(terminal)).map(row => /[█░]+ >?\d+%/.exec(row)?.[0])).toEqual(['████░ >99%', '█████ 100%'])
  await terminal.unmount()
})

test('five at most; the current window is not among them', async ($, on) => {
  const windows = [0, 1, 2, 3, 4, 5, 6].map(n => ({ at: RESET - n * 6 * HOUR, percent: 10 + n }))
  const first = await startShowing([$, on], ['five'], undefined, undefined, kept(...windows))
  await first.ui.unmount()
  const ui = await $.ui.mount({ ...TALL, surface: 'vscode' })
  expect((await historyOf(ui)).map(row => row.split(' ').at(-1))).toEqual(['11%', '12%', '13%', '14%', '15%'])
  await ui.unmount()
})

test('none yet: it says they come; other items’ details have no history', async ($, on) => {
  const { ui } = await startShowing([$, on], ['five', 'pace', 'seven'])
  expect(await historyOf(ui)).toEqual([])
  expect((await ui.find({ type: 'Box', key: 'details' }))?.text).toMatch(/Your 5-hour windows will be listed here once they end\./)
  await ui.press({ key: 'item-pace' })
  expect((await ui.find({ type: 'Box', key: 'details' }))?.text).not.toMatch(/windows/)
  await ui.unmount()
})

test('no 5h reading: earlier windows still show; with none (an API key) nothing is promised', async ($, on) => {
  const { ui, store } = await startShowing([$, on], ['five'], undefined, undefined, { usage: { rateLimits: [] } })
  expect(await historyOf(ui)).toEqual([])
  expect((await ui.find({ type: 'Box', key: 'details' }))?.text).not.toMatch(/listed here/)
  await ui.press({ key: 'item-five' })
  store.put('history', [{ at: NOW - HOUR, percent: 55 }])
  expect((await historyOf(ui)).length).toBe(1)
  await ui.unmount()
})

test('what is saved but makes no sense is left out', async ($, on) => {
  const { ui } = await startShowing([$, on], ['five'], undefined, undefined, kept(null as never, { at: 'x', percent: 5 }, { at: NOW - HOUR }, { at: NOW - 8 * HOUR, percent: 1e9, full: 'y' }))
  // 1e9 is cut to 100; without a time in `full` nothing says the limit was reached.
  expect((await historyOf(ui)).map(row => row.split(' ').at(-1))).toEqual(['>99%'])
  await ui.unmount()
})

test('a store that can’t be read: the details show without the history', async ($, on) => {
  on('store.get', { key: 'history' }, () => {
    throw new Error('locked')
  })
  const { ui } = await startShowing([$, on], ['five'])
  await historyOf(ui)
  expect((await ui.find({ type: 'Box', key: 'details' }))?.text).toMatch(/5-hour limit 38% used/)
  await ui.unmount()
})

test('a narrow panel leaves the gauge out; the terminal draws it in glyphs and lists what fits above the prompt', { options: { terminal: true } }, async ($, on) => {
  const windows = [1, 2, 3, 4, 5].map(n => ({ at: NOW - n * 6 * HOUR, percent: 40 }))
  const { ui } = await startShowing([$, on], ['five'], undefined, undefined, kept(...windows))
  await ui.unmount()
  const narrow = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...TALL.props, bodyColumns: 45 } })
  expect((await historyOf(narrow)).length).toBe(4) // the bar and the words take a second row each: no room for the fifth
  expect((await narrow.findAll({ type: 'Svg' })).filter(svg => String(svg.props.alt).includes('of the 5-hour limit')).length).toBe(0)
  await narrow.press({ key: 'item-five' })
  await narrow.unmount()
  // 10 rows: the bar 1, the frame 2, today's two lines, the heading 1 leave 4.
  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const rows = await historyOf(terminal)
  expect(rows.length).toBe(4)
  expect(rows[0]).toMatch(/██░░░ 40%$/)
  await terminal.unmount()
})
