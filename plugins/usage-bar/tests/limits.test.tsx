import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { BAND, layoutIs, NOW, sessionIs, usageIs } from './kit'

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
  expect(texts.slice(texts.indexOf('7d'))).toEqual(['7d', '12%', '│', 'resets', '3d 4h'])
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

test('every countdown keeps a mark: "resets" where there is room, ↻ where there is not', async ($, on) => {
  const ui = await band([$, on], 38, at(134))
  const marks = new Set<string>()
  for (let bodyColumns = 200; bodyColumns >= 20; bodyColumns--) {
    await ui.redraw({ ...BAND.props, bodyColumns })
    const texts = await ui.findAll({ type: 'Text' })
    texts.forEach((text, i) => {
      if (text.props.color !== 'cyan') return
      const mark = texts[i - 1]?.text ?? ''
      expect({ bodyColumns, countdown: text.text, mark: ['resets', '↻'].includes(mark) }).toEqual({
        bodyColumns,
        countdown: text.text,
        mark: true,
      })
      marks.add(mark)
    })
  }
  expect([...marks].sort()).toEqual(['resets', '↻'])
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
  expect(texts.filter(text => ['ctx', '↑', 'resets', '5h', 'pace', '7d'].includes(text))).toEqual(['ctx', '↑', 'resets', 'pace'])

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
  const firsts = texts.filter(text => ['7d', '5h', 'resets', 'ctx', '↑', 'pace'].includes(text))
  // The 5h reset, on by default, comes in right after the 5h usage; the 7d reset, off by default, stays off.
  expect(firsts).toEqual(['7d', '5h', 'resets', 'ctx', '↑', 'pace'])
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
  expect(texts.slice(0, 5)).toEqual(['7d', '12%', '│', 'resets', '3d 4h'])

  saved = [
    { id: 'seven', on: false },
    { id: 'sevenReset', on: true },
  ]
  await $.session.start({ cwd: '/w', surface: 'vscode', isInteractive: true })
  expect(await keys()).toEqual(['sevenReset'])
  await ui.unmount()
})
