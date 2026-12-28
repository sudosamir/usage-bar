import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { after, BAND, layoutIs, NOW, sessionIs, startShowing, usageIs } from './kit'

// Limit details: the 7d window's reset, and the 5h pace, the current rate carried to the window's end.

const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString()

/** The band in a wide panel with these limits. */
const band = async ([$, on]: Parameters<TestBody>, five: number | undefined, fiveResets: string) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 21, five, 12, { five: fiveResets })
  return $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: 200 } })
}

/** The word the pace shows ("pace", "limit in" or "limit") and the figure after it. */
const paceOf = async (ui: Awaited<ReturnType<typeof band>>) => {
  const found = await ui.findAll({ type: 'Text' })
  const i = found.findIndex(text => ['pace', 'limit in', 'limit'].includes(text.text))
  return i < 0 ? undefined : { word: found[i]?.text, value: found[i + 1]?.text, color: found[i + 1]?.props.color }
}

test('the 7d limit shows when it resets, in days and hours', async ($, on) => {
  const ui = await band([$, on], 38, at(134))
  const texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
  expect(texts.slice(texts.indexOf('7d'))).toEqual(['7d', '12%', '│', '↻', '3d 4h'])
  await ui.unmount()
})

test('pace: where the 5h window ends at this rate', async ($, on) => {
  // 30 % used in the 2h 46m since the window began: 54 % by its end, in 2h 14m.
  const ui = await band([$, on], 30, at(134))
  expect(await paceOf(ui)).toEqual({ word: 'pace', value: '54%', color: 'green' })
  await ui.unmount()
})

test('pace: the limit comes before the reset', async ($, on) => {
  // 58 % in 2h 46m: the other 42 % take 2h 0m more, before the reset in 2h 14m.
  const ui = await band([$, on], 58, at(134))
  expect(await paceOf(ui)).toEqual({ word: 'limit in', value: '2h 0m', color: 'red' })
  await ui.unmount()
})

test('pace: a dash in the first 10 minutes of a window', async ($, on) => {
  const ui = await band([$, on], 5, at(5 * 60 - 9))
  expect(await paceOf(ui)).toEqual({ word: 'pace', value: '—', color: 'gray' })
  await ui.unmount()
})

test('pace: a dash before the first reply', async ($, on) => {
  const ui = await band([$, on], undefined, at(134))
  expect(await paceOf(ui)).toEqual({ word: 'pace', value: '—', color: 'gray' })
  await ui.unmount()
})

test('pace: at the limit already', async ($, on) => {
  const ui = await band([$, on], 100, at(60))
  expect(await paceOf(ui)).toEqual({ word: 'limit', value: 'reached', color: 'red' })
  await ui.unmount()
})

test('under an hour a span shows minutes alone', async ($, on) => {
  // 89 % in 2h 3m: the other 11 % take 15 minutes. The reset is 2h 57m away.
  const ui = await band([$, on], 89, at(177))
  expect(await paceOf(ui)).toEqual({ word: 'limit in', value: '15m', color: 'red' })
  await ui.unmount()
})

test('every countdown keeps its ↻ mark, at every width', { timeoutMs: 30_000 }, async ($, on) => {
  const ui = await band([$, on], 38, at(134))
  const marks = new Set<string>()
  for (let bodyColumns = 200; bodyColumns >= 20; bodyColumns--) {
    await ui.redraw({ ...BAND.props, bodyColumns })
    const texts = await ui.findAll({ type: 'Text' })
    texts.forEach((text, i) => {
      if (text.props.color !== 'cyan') return
      const mark = texts[i - 1]?.text ?? ''
      expect({ bodyColumns, countdown: text.text, mark: mark === '↻' }).toEqual({
        bodyColumns,
        countdown: text.text,
        mark: true,
      })
      marks.add(mark)
    })
  }
  expect([...marks]).toEqual(['↻'])
  await ui.unmount()
})

test('the 5h usage and its reset are two items: either can be ticked off or moved', async ($, on) => {
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  let saved: unknown = [
    { id: 'ctx', on: true },
    { id: 'tokens', on: true },
    { id: 'fiveReset', on: true },
    { id: 'five', on: false },
  ]
  on('store.get', () => ({ value: saved }))
  on('store.set', () => ({ value: undefined }))
  sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/w', surface: 'vscode', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: 200 } })
  let texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
  expect(texts).toContain('2h 14m')
  expect(texts).not.toContain('5h')
  // Moved before the usage it came from; the items the saved list lacks come after their neighbours in the first order,
  // shown or not as in the default (the pace: shown; the 7d usage and reset: not).
  expect(texts.filter(text => ['ctx', '↑', '↻', '5h', 'pace', '7d'].includes(text))).toEqual(['ctx', '↑', '↻', 'pace'])

  saved = [{ id: 'fiveReset', on: false }]
  await $.session.start({ cwd: '/w', surface: 'vscode', isInteractive: true })
  texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
  expect(texts).toContain('38%')
  expect(texts).not.toContain('2h 14m')
  await ui.unmount()
})

test('a saved layout without the 5h reset gets it right after the 5h usage, not at the end', async ($, on) => {
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  on('store.get', () => ({ value: ['seven', 'five', 'ctx', 'tokens', 'pace'].map(id => ({ id, on: true })) }))
  sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/w', surface: 'vscode', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: 200 } })
  const texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
  const firsts = texts.filter(text => ['7d', '5h', '↻', 'ctx', '↑', 'pace'].includes(text))
  // The 5h reset, on by default, comes in right after the 5h usage; the 7d reset, off by default, stays off.
  expect(firsts).toEqual(['7d', '5h', '↻', 'ctx', '↑', 'pace'])
  await ui.unmount()
})

test('the 7d usage and its reset are two items too: either can be shown alone', async ($, on) => {
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  let saved: unknown = ['seven', 'sevenReset', 'ctx'].map(id => ({ id, on: true }))
  on('store.get', () => ({ value: saved }))
  sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/w', surface: 'vscode', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: 300 } })
  const keys = async () => (await ui.findAll({ type: 'Box' })).map(box => box.key).filter(key => key === 'seven' || key === 'sevenReset')
  expect(await keys()).toEqual(['seven', 'sevenReset'])
  const texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
  expect(texts.slice(0, 5)).toEqual(['7d', '12%', '│', '↻', '3d 4h'])

  saved = [
    { id: 'seven', on: false },
    { id: 'sevenReset', on: true },
  ]
  await $.session.start({ cwd: '/w', surface: 'vscode', isInteractive: true })
  expect(await keys()).toEqual(['sevenReset'])
  await ui.unmount()
})

// --- The edges of the forecast

const MINUTE = 60_000
const five = (percentUsed: number, msLeft: number) => ({ kind: 'five_hour', percentUsed, resetsAt: new Date(NOW + msLeft).toISOString() })

/** The pace with this 5h reading `elapsed` ms into its window: as drawn, and the line a click on it adds. */
const forecast = async (body: Parameters<TestBody>, percentUsed: number, elapsed: number) => {
  const { ui } = await startShowing(body, ['five', 'pace'], undefined, undefined, { usage: { rateLimits: [five(percentUsed, 300 * MINUTE - elapsed)] } })
  const drawn = await paceOf(ui)
  await ui.press({ key: 'item-pace' })
  const said = (await ui.find({ type: 'Box', key: 'details' }))?.text ?? ''
  await ui.unmount()
  return { drawn: `${drawn?.word} ${drawn?.value}`, color: drawn?.color, said: said.slice(said.indexOf('At this rate')).replace(/\s*✕\s*$/, '') }
}

for (const [name, percent, elapsed, drawn, said] of [
  // Half of the window is gone: 50 % ends at 100 % just as it resets.
  ['just below: it ends short of the limit', 49.9, 150 * MINUTE, 'pace 100%', 'At this rate the window ends near 100%.'],
  ['just at the reset: not before it', 50, 150 * MINUTE, 'pace 100%', 'At this rate the window ends near 100%.'],
  ['just above: before the reset', 50.1, 150 * MINUTE, 'limit in 2h 29m', 'At this rate you reach the limit in 2h 29m, before the reset.'],
  ['well above', 75, 150 * MINUTE, 'limit in 50m', 'At this rate you reach the limit in 50m, before the reset.'],
  // Counted in minutes, floating point puts these a hair above 100 %.
  ['just at the reset, 12.9 minutes in', 4.3, 774_000, 'pace 100%', 'At this rate the window ends near 100%.'],
  ['just at the reset, 13.2 minutes in', 4.4, 792_000, 'pace 100%', 'At this rate the window ends near 100%.'],
  // Less than a minute to the limit is some time, never none.
  ['2 seconds left', 99.9, 30 * MINUTE, 'limit in <1m', 'At this rate you reach the limit in <1m, before the reset.'],
  ['18 seconds left', 99, 30 * MINUTE, 'limit in <1m', 'At this rate you reach the limit in <1m, before the reset.'],
  ['45 seconds left', 99, 74.25 * MINUTE, 'limit in <1m', 'At this rate you reach the limit in <1m, before the reset.'],
  ['just below 60 seconds left', 99, 98.9 * MINUTE, 'limit in <1m', 'At this rate you reach the limit in <1m, before the reset.'],
  ['60 seconds left', 99, 99 * MINUTE, 'limit in 1m', 'At this rate you reach the limit in 1m, before the reset.'],
  ['60 seconds left, which floating point puts a hair below', 98.4, 61.5 * MINUTE, 'limit in 1m', 'At this rate you reach the limit in 1m, before the reset.'],
] as const) {
  test(`pace: ${name} (${percent} % used)`, async ($, on) => {
    expect(await forecast([$, on], percent, elapsed)).toEqual({ drawn, color: 'red', said })
  })
}

test('pace: no forecast in the first 10 minutes, however much is used', async ($, on) => {
  expect((await forecast([$, on], 99, 9.9 * MINUTE)).drawn).toBe('pace —')
})

// --- Near the limit, and at it

for (const [percent, shown, cells] of [[99.4, '99%', '████░'], [99.5, '>99%', '████░'], [99.6, '>99%', '████░'], [99.9, '>99%', '████░'], [100, '100%', '█████']] as const) {
  test(`${percent} % used reads ${shown} on both limits: 100% is for a limit that is reached`, { options: { terminal: true } }, async ($, on) => {
    const seven = { kind: 'seven_day', percentUsed: percent, resetsAt: at(3 * 24 * 60) }
    const { ui } = await startShowing([$, on], ['five', 'seven', 'pace', 'budget'], undefined, undefined, { usage: { rateLimits: [five(percent, 60 * MINUTE), seven] } })
    expect([await after(ui, '5h'), await after(ui, '7d')]).toEqual([{ text: shown, color: 'red' }, { text: shown, color: 'red' }])
    expect((await ui.findAll({ type: 'Text', text: 'reached' })).length).toBe(percent === 100 ? 2 : 0) // the pace and the budget
    expect((await ui.findAll({ type: 'Svg' })).map(svg => svg.props.alt)).toContain(`5-hour limit ${shown} used`)
    for (const [item, name] of [['five', '5-hour'], ['pace', '5-hour'], ['seven', '7-day'], ['budget', '7-day']] as const) {
      await ui.press({ key: `item-${item}` })
      const said = (await ui.find({ type: 'Box', key: 'details' }))?.text ?? ''
      expect([item, said.startsWith(`${name} limit ${shown} used;`), said.includes('The limit is reached.')]).toEqual([item, true, percent === 100])
      await ui.press({ key: `item-${item}` })
    }
    await ui.unmount()
    const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect((await after(terminal, '5h'))?.text).toBe(cells)
    await terminal.unmount()
  })
}

for (const [kind, name] of [['five_hour', '5-hour'], ['seven_day', '7-day']] as const) {
  test(`the last reading of a ${name} window that is over: 99.6 % is not 100%`, async ($, on) => {
    const { ui } = await startShowing([$, on], ['five', 'seven'], undefined, undefined, { usage: { rateLimits: [{ kind, percentUsed: 99.6, resetsAt: at(-3) }] } })
    await ui.press({ key: kind === 'five_hour' ? 'item-five' : 'item-seven' })
    expect((await ui.find({ type: 'Box', key: 'details' }))?.text).toMatch(/\(last reading: >99%\)/)
    await ui.unmount()
  })
}
