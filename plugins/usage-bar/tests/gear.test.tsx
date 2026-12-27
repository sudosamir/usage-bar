import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { BAND, CLASSIC_LAYOUT, NOW, storeHolds, usageIs } from './kit'

// The ⚙ at the row's end opens a pane: the items on the bar, in order (click one to select it, then move or remove it
// with one toolbar), and below them the items to add, in groups. The choice is kept across sessions ($.store).

const PANE = {
  plugin: 'usage-bar',
  component: 'Pane',
  requestId: 'usage-bar',
  props: {
    title: 'usage-bar',
    isFocused: true,
    bodyColumns: 60,
    placement: 'inline',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const START = { cwd: '/work', surface: 'vscode', isInteractive: true } as const

/** A session with figures in every item, started so the layout is loaded. */
const session = async (...[$, on]: Parameters<TestBody>) => {
  mock.clock(on, { now: NOW })
  usageIs(on, 23, 58, 41)
  on('session.id', () => ({ value: 's1' }))
  on('session.info', () => ({ value: { transcriptPath: '' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start(START)
}

/** The labels the bar shows, in order: the first Text of each item. */
const itemsShown = async (ui: { findAll: (q: { type: string }) => Promise<{ text: string }[]> }) =>
  (await ui.findAll({ type: 'Text' }))
    .map(found => found.text)
    .filter(text => ['ctx', '↑', '5h', 'pace', 'limit in', '7d'].includes(text))

test('the ⚙ at the end of the row opens the settings pane', async ($, on) => {
  storeHolds(on, CLASSIC_LAYOUT)
  const opened: string[] = []
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  await session($, on)

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  await ui.press({ key: 'gear' })
  expect(opened).toEqual(['usage-bar'])
  await ui.unmount()
})

test('every row on the bar has its own ✕; one click takes the item off, to “Add to the bar”, and saves it', async ($, on) => {
  const written = storeHolds(on, CLASSIC_LAYOUT)
  await session($, on)

  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const removes = (await pane.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('remove-'))
  expect(removes.map(b => [b.key, b.text, b.props.dimColor])).toEqual(
    ['ctx', 'tokens', 'five', 'fiveReset', 'pace', 'seven', 'sevenReset'].map(id => [`remove-${id}`, '✕', true]),
  )
  expect(await pane.find({ type: 'Button', key: 'add-tokens' })).toBeUndefined()
  await pane.press({ key: 'remove-tokens' }) // no selecting first
  expect(await pane.find({ type: 'Button', key: 'pick-tokens' })).toBeUndefined()
  expect(await pane.find({ type: 'Button', key: 'remove-tokens' })).toBeUndefined()
  expect((await pane.find({ type: 'Button', key: 'add-tokens' }))?.text).toBe('+ Tokens in / out')

  const bar = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await itemsShown(bar)).toEqual(['ctx', '5h', 'limit in', '7d'])
  expect((written.at(-1) as { id: string; on: boolean }[]).find(item => item.id === 'tokens')).toEqual({ id: 'tokens', on: false })
  await bar.unmount()
  await pane.unmount()
})

test('removing the selected item clears the selection: added back, it is not selected', async ($, on) => {
  storeHolds(on, CLASSIC_LAYOUT)
  await session($, on)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'pick-tokens' })
  await pane.press({ key: 'remove-tokens' })
  expect(await pane.find({ type: 'Button', key: 'up' })).toBeUndefined() // no toolbar: nothing selected
  await pane.press({ key: 'add-tokens' })
  expect((await pane.find({ type: 'Button', key: 'pick-tokens' }))?.text).not.toMatch(/^▶/)
  await pane.unmount()
})

test('+ puts an item at the end of the bar', async ($, on) => {
  storeHolds(on, CLASSIC_LAYOUT)
  await session($, on)

  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'remove-ctx' })
  await pane.press({ key: 'add-ctx' })
  const bar = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await itemsShown(bar)).toEqual(['↑', '5h', 'limit in', '7d', 'ctx'])
  await bar.unmount()
  await pane.unmount()
})

test('Up, Down and To top move the selected item among those on the bar; the selection stays on it', async ($, on) => {
  storeHolds(on, CLASSIC_LAYOUT)
  await session($, on)

  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  // The first item can't go up, the last can't go down: those moves stay in place, dim, and do nothing.
  await pane.press({ key: 'pick-ctx' })
  expect((await pane.find({ type: 'Button', key: 'up' }))?.props.dimColor).toBe(true)
  expect((await pane.find({ type: 'Button', key: 'top' }))?.props.dimColor).toBe(true)
  expect((await pane.find({ type: 'Button', key: 'down' }))?.props.dimColor).toBeFalsy()
  await pane.press({ key: 'up' })
  expect((await pane.findAll({ type: 'Button' })).map(b => b.key).filter(k => k?.startsWith('pick-'))[0]).toBe('pick-ctx')
  await pane.press({ key: 'pick-sevenReset' })
  expect((await pane.find({ type: 'Button', key: 'down' }))?.props.dimColor).toBe(true)

  await pane.press({ key: 'remove-pace' })
  await pane.press({ key: 'pick-seven' })
  await pane.press({ key: 'up' }) // past the 5h reset: the pace, now off, is skipped
  await pane.press({ key: 'up' })
  await pane.press({ key: 'pick-ctx' })
  await pane.press({ key: 'down' })
  const bar = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await itemsShown(bar)).toEqual(['↑', 'ctx', '7d', '5h'])

  await pane.press({ key: 'pick-five' })
  await pane.press({ key: 'top' })
  expect(await itemsShown(bar)).toEqual(['5h', '↑', 'ctx', '7d'])

  await pane.press({ key: 'reset' })
  await pane.press({ key: 'reset-yes' }) // the default: 5h usage, its reset, pace, context, cost, last turn, prompts, branch
  expect(await itemsShown(bar)).toEqual(['5h', 'limit in', 'ctx'])
  await bar.unmount()
  await pane.unmount()
})

test('clicking an item selects it and shows the move toolbar; clicking it again clears the selection', async ($, on) => {
  storeHolds(on, CLASSIC_LAYOUT)
  await session($, on)

  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await pane.find({ type: 'Button', key: 'up' })).toBeUndefined()
  await pane.press({ key: 'pick-tokens' })
  expect((await pane.find({ type: 'Button', key: 'pick-tokens' }))?.text).toMatch(/^▶/)
  expect((await pane.find({ type: 'Button', key: 'pick-ctx' }))?.text).not.toMatch(/^▶/)
  for (const key of ['up', 'down', 'top']) expect(await pane.find({ type: 'Button', key })).toBeDefined()
  expect(await pane.find({ type: 'Button', key: 'remove' })).toBeUndefined() // each row has its own ✕ instead
  await pane.press({ key: 'pick-tokens' })
  expect(await pane.find({ type: 'Button', key: 'up' })).toBeUndefined()
  await pane.unmount()
})

test('“Add to the bar” lists the items not shown, in groups; the rows above show each item as it is now', async ($, on) => {
  storeHolds(on, CLASSIC_LAYOUT)
  await session($, on)

  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const texts = (await pane.findAll({ type: 'Text' })).map(found => found.text)
  expect(texts.filter(text => ['Limits', 'Context', 'Session', 'Work', 'Model', 'Other'].includes(text))).toEqual(['Limits', 'Context', 'Session', 'Work', 'Model', 'Other'])
  const adds = (await pane.findAll({ type: 'Button' })).map(button => button.key).filter(key => key?.startsWith('add-'))
  expect(adds).toEqual([
    'add-budget',
    'add-cost',
    'add-time',
    'add-worked',
    'add-prompts',
    'add-last',
    'add-title',
    'add-edits',
    'add-branch',
    'add-agents',
    'add-tools',
    'add-model',
    'add-effort',
    'add-mcp',
    'add-clock',
  ])
  expect(texts).toContain('58%') // the 5-hour usage as it is now, on its row
  await pane.unmount()
})

test('a saved layout comes back in a new session; one from another version is made whole', async ($, on) => {
  // An item this version doesn't know is dropped; one it has that the saved list lacks is added, shown or not as in
  // the default (tokens: not).
  // A repeat is dropped too: the first entry for an item decides.
  storeHolds(on, [
    { id: 'weather', on: true },
    { id: 'seven', on: false },
    { id: 'ctx', on: true },
    { id: 'seven', on: true },
  ])
  await session($, on)

  const bar = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await itemsShown(bar)).toEqual(['ctx', '5h', 'limit in'])
  await bar.unmount()
})

test('every item ticked off: no row, but the ⚙ stays so they can be brought back', async ($, on) => {
  storeHolds(on, ['ctx', 'tokens', 'five', 'pace', 'seven'].map(id => ({ id, on: false })))
  await session($, on)

  const bar = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await itemsShown(bar)).toEqual([])
  expect(await bar.find({ type: 'Button', key: 'gear' })).toBeDefined()
  await bar.unmount()
})

test('Done closes the pane', async ($, on) => {
  storeHolds(on, CLASSIC_LAYOUT)
  const closed: string[] = []
  on('ui.close', (_, e) => {
    closed.push(e.id)
    return { value: undefined }
  })
  await session($, on)

  // The desktop app and VS Code close a pane from its frame: no Done there. The terminal and the phone get one.
  for (const surface of ['vscode', 'desktop'] as const) {
    const framed = await $.ui.mount({ ...PANE, surface })
    expect(await framed.find({ type: 'Button', key: 'done' })).toBeUndefined()
    await framed.unmount()
  }
  for (const surface of ['terminal', 'mobile'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    await pane.press({ key: 'done' })
    await pane.unmount()
  }
  expect(closed).toEqual(['usage-bar', 'usage-bar'])
})

test('a selected item shows what it does, under its row; unselected, the description goes', async ($, on) => {
  storeHolds(on, CLASSIC_LAYOUT)
  await session($, on)

  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const said = async () => (await pane.findAll({ type: 'Text' })).map(found => found.text).filter(text => text.length > 60)
  expect(await said()).toEqual([])

  await pane.press({ key: 'pick-pace' })
  const pace = await said()
  expect(pace.length).toBe(1)
  expect(pace[0]).toMatch(/average rate/)
  // It sits right under the selected row: the row's Box is followed by the description's.
  const keys = (await pane.findAll({ type: 'Box' }))
    .map(box => box.key)
    .filter(key => typeof key === 'string' && (key.startsWith('on-') || key.startsWith('about-')))
  expect(keys[keys.indexOf('on-pace') + 1]).toBe('about-pace')

  await pane.press({ key: 'pick-five' })
  expect((await said())[0]).toMatch(/Yellow from 60%, red from 80%/) // the thresholds as set in /config

  await pane.press({ key: 'pick-five' })
  expect(await said()).toEqual([])
  await pane.unmount()
})

test('the 5h usage description names the thresholds set in /config', { options: { warn_at: 50, alert_at: 90 } }, async ($, on) => {
  storeHolds(on, CLASSIC_LAYOUT)
  await session($, on)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'pick-five' })
  expect((await pane.findAll({ type: 'Text' })).map(found => found.text).join(' ')).toMatch(/Yellow from 50%, red from 90%/)
  await pane.unmount()
})

test('the rows are numbered in a column of their own, so 10 and up line up with 1 to 9', async ($, on) => {
  storeHolds(on, ['ctx', 'tokens', 'five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'time', 'worked', 'prompts', 'edits'].map(id => ({ id, on: true })))
  await session($, on)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const labels = (await pane.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('pick-')).map(b => b.text)
  expect(labels.slice(8, 11)).toEqual(['Claude’s working time', 'Prompts you typed', 'Work done'])
  // Each number sits in a 3-cell column before its name.
  const row = await pane.find({ type: 'Box', key: 'line-prompts' })
  expect(row?.text).toMatch(/^\s*10\s*Prompts you typed/)
  await pane.press({ key: 'pick-prompts' })
  expect((await pane.find({ type: 'Button', key: 'pick-prompts' }))?.text).toBe('▶ Prompts you typed')
  await pane.unmount()
})

test('a fresh install shows the default bar: 5h usage, its reset, pace, context, cost, last turn, prompts, git branch, in that order', async ($, on) => {
  storeHolds(on) // nothing saved yet
  await session($, on)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const onBar = (await pane.findAll({ type: 'Button' })).map(b => b.key).filter(k => k?.startsWith('pick-')).map(k => k?.slice(5))
  expect(onBar).toEqual(['five', 'fiveReset', 'pace', 'ctx', 'cost', 'last', 'prompts', 'branch'])

  // Reset to default brings back the same, after any change.
  await pane.press({ key: 'preset-everything' })
  await pane.press({ key: 'reset' })
  await pane.press({ key: 'reset-yes' })
  expect((await pane.findAll({ type: 'Button' })).map(b => b.key).filter(k => k?.startsWith('pick-')).map(k => k?.slice(5))).toEqual(onBar)
  await pane.unmount()
})

test('To end moves the selected item to the end of the bar; for the last item it is dim', async ($, on) => {
  storeHolds(on, CLASSIC_LAYOUT)
  await session($, on)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const onBar = async () => (await pane.findAll({ type: 'Button' })).map(b => b.key).filter(k => k?.startsWith('pick-')).map(k => k?.slice(5))

  await pane.press({ key: 'pick-sevenReset' })
  expect((await pane.find({ type: 'Button', key: 'bottom' }))?.props.dimColor).toBe(true)
  await pane.press({ key: 'pick-ctx' })
  expect((await pane.find({ type: 'Button', key: 'bottom' }))?.text).toBe('⤓ To end')
  await pane.press({ key: 'bottom' })
  expect(await onBar()).toEqual(['tokens', 'five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'ctx'])
  expect((await pane.find({ type: 'Button', key: 'pick-ctx' }))?.text).toMatch(/^▶/) // still selected
  await pane.unmount()
})

test('the pane ends with links to the GitHub repository and the author’s website', async ($, on) => {
  storeHolds(on)
  await session($, on)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const links = (await pane.findAll({ type: 'Link' })).map(link => [link.props.href, link.text])
  expect(links).toEqual([
    ['https://github.com/sudosamir/usage-bar', 'GitHub'],
    ['https://sudosamir.com', 'sudosamir.com'],
  ])
  await pane.unmount()
})
