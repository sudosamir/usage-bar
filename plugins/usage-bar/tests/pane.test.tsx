import { expect, test } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'

import { BAND, CLASSIC_LAYOUT, NOW, TRANSCRIPT, said, sessionIs, shownTokens, startShowing, filesAre, storeHolds, usageIs } from './kit'
import { mock } from 'claude-code/testing'

// The ⚙ pane, round two: a Dev mode preset, boxed “Add” buttons, a header, a confirmed Reset, Undo, opening on the item
// whose details are open, live samples, and whether the bar fits one row.

const PANE = {
  plugin: 'usage-bar',
  component: 'Pane',
  requestId: 'usage-bar',
  props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

const onBar = async (pane: Pick<Mounted, 'findAll'>) =>
  (await pane.findAll({ type: 'Button' })).map(b => b.key).filter(k => k?.startsWith('pick-')).map(k => k?.slice(5))
const words = async (ui: Pick<Mounted, 'findAll'>) => (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' ')

test('Dev mode preset: what a developer watches', async ($, on) => {
  const { ui } = await startShowing([$, on], [])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await pane.find({ type: 'Button', key: 'preset-dev' }))?.text).toBe('Dev mode')
  await pane.press({ key: 'preset-dev' })
  expect(await onBar(pane)).toEqual(['ctx', 'branch', 'edits', 'tools', 'agents', 'mcp', 'last', 'cost'])
  await pane.unmount()
  await ui.unmount()
})

test('“Add to the bar” items are boxed buttons, so a narrow pane wraps them cleanly', async ($, on) => {
  const { ui } = await startShowing([$, on], [])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const adds = (await pane.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('add-'))
  expect(adds.length).toBeGreaterThan(0)
  for (const add of adds) expect({ key: add.key, plain: add.props.plain }).toEqual({ key: add.key, plain: undefined })
  await pane.unmount()
  await ui.unmount()
})

test('the list’s heading counts the items on the bar; the footer names the version', async ($, on) => {
  const { ui } = await startShowing([$, on], [], { 'plugin.json': JSON.stringify({ name: 'usage-bar', version: '9.9.9' }) })
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await words(pane)).toMatch(/^On the bar · 8 items/)
  expect((await pane.find({ type: 'Box', key: 'links' }))?.text).toMatch(/^usage-bar 9\.9\.9/)
  await pane.unmount()
  await ui.unmount()
})

test('Reset asks first: No leaves the bar, Yes resets it', async ($, on) => {
  const { ui } = await startShowing([$, on], [])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'preset-limits' })
  await pane.press({ key: 'reset' })
  expect(await onBar(pane)).toEqual(['five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'budget']) // not yet
  expect(await words(pane)).toMatch(/Reset the bar to the default\?/)
  await pane.press({ key: 'reset-no' })
  expect(await pane.find({ type: 'Button', key: 'reset-yes' })).toBeUndefined()
  expect(await onBar(pane)).toEqual(['five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'budget'])
  await pane.press({ key: 'reset' })
  await pane.press({ key: 'reset-yes' })
  expect(await onBar(pane)).toEqual(['five', 'fiveReset', 'pace', 'ctx', 'cost', 'last', 'prompts', 'branch'])
  await pane.unmount()
  await ui.unmount()
})

test('Undo brings back what ✕, a preset or Reset changed; it goes after a few seconds', async ($, on) => {
  const { ui, clock } = await startShowing([$, on], [])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'remove-pace' })
  expect(await words(pane)).toMatch(/Removed 5-hour pace/)
  await pane.press({ key: 'undo' })
  expect(await onBar(pane)).toEqual(['five', 'fiveReset', 'pace', 'ctx', 'cost', 'last', 'prompts', 'branch'])
  expect(await pane.find({ type: 'Button', key: 'undo' })).toBeUndefined()

  await pane.press({ key: 'preset-minimal' })
  expect(await words(pane)).toMatch(/Applied Minimal/)
  await clock.advance(11_000)
  expect(await pane.find({ type: 'Button', key: 'undo' })).toBeUndefined()
  await pane.unmount()
  await ui.unmount()
})

test('⚙ opens the pane on the item whose details are open', async ($, on) => {
  const { ui } = await startShowing([$, on], [], undefined, () => {
    on('ui.open', () => ({ value: { isPlaced: true } }))
  })
  await ui.press({ key: 'item-five' })
  await ui.press({ key: 'gear' })
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await pane.find({ type: 'Button', key: 'pick-five' }))?.text).toMatch(/^▶/)
  await pane.unmount()
  await ui.unmount()
})

test('each row in the pane shows the item as it is now, in its colors', async ($, on) => {
  const { ui } = await startShowing([$, on], []) // 5h 38 % (green), ctx 21 %
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const texts = await pane.findAll({ type: 'Text' })
  expect(texts.find(t => t.text === '38%')?.props.color).toBe('green')
  expect(texts.find(t => t.text === '21%')?.props.color).toBe('green')
  expect(texts.map(t => t.text)).not.toContain('5h ▬▬ 58%') // no fixed example for an item on the bar
  // The samples are pictures, not buttons: a click in the pane selects, it doesn't open details.
  expect(await pane.find({ type: 'Button', key: 'item-five' })).toBeUndefined()
  await pane.unmount()
  await ui.unmount()
})

test('the pane says whether the bar fits one row in your panel', async ($, on) => {
  const { ui } = await startShowing([$, on], [])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await words(pane)).toMatch(/Fits on one row in your panel/)
  await ui.redraw({ ...BAND.props, bodyColumns: 40 })
  await pane.redraw(PANE.props)
  // It names where the first row ends, so you know what to move or remove.
  expect(await words(pane)).toMatch(/Wraps to \d rows in your panel; the first ends at (5-hour usage|5-hour reset|5-hour pace|Context window|Cost estimate)\./)
  await pane.unmount()
  await ui.unmount()
})

test('a new session is noticed even when its start event never reaches the mod', { options: { numbers: 'full' } }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  storeHolds(on, CLASSIC_LAYOUT)
  let now = { id: 's1', transcriptPath: TRANSCRIPT }
  sessionIs(on, () => now)
  const S2 = TRANSCRIPT.replace('s1', 's2')
  filesAre(on, { [TRANSCRIPT]: `${said('m1', 1, 100_000, 3_000, 1_000)}\n`, [S2]: `${said('m9', 7, 0, 0, 3)}\n` })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: 'vscode', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await shownTokens(ui)).toEqual(['103,001', '1,000'])
  now = { id: 's2', transcriptPath: S2 } // a /clear another plugin kept from the mod
  await ui.redraw(BAND.props)
  expect(await shownTokens(ui)).toEqual(['0', '0']) // never the last session's figures
  await clock.advance(15_000) // the next check reads the new session's transcript
  expect(await shownTokens(ui)).toEqual(['7', '3'])
  await ui.unmount()
})

test('each group’s “Add” buttons wrap inside their own column, never back under the group’s name', async ($, on) => {
  const { ui } = await startShowing([$, on], [])
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const row = await pane.find({ type: 'Box', key: 'group-Session' })
  expect(row?.props.flexWrap).toBe('nowrap') // said, not left out: VS Code wraps a row by default
  const adds = await pane.find({ type: 'Box', key: 'adds-Session' })
  expect({ wrap: adds?.props.flexWrap, shrink: adds?.props.flexShrink }).toEqual({ wrap: 'wrap', shrink: 1 })
  expect(adds?.text).toMatch(/^\+ Session time.*\+ Claude’s working time.*\+ Session name$/s)
  await pane.unmount()
  await ui.unmount()
})

test('the settings line names where the settings are in each app', async ($, on) => {
  const { ui } = await startShowing([$, on], [])
  for (const [surface, where] of [
    // VS Code's own /config opens VS Code's settings, which don't hold a plugin's.
    ['vscode', /type \/config in a Claude Code terminal\./],
    ['mobile', /type \/config in a Claude Code terminal\./],
    ['terminal', /are in \/config\./],
    ['desktop', /are in Plugins → Usage bar → Settings\./],
  ] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    expect(await words(pane)).toMatch(where)
    await pane.unmount()
  }
  await ui.unmount()
})

test('VS Code wraps a row by default: rows that end in ✕, and a group beside its name, say they don’t', async ($, on) => {
  const { ui } = await startShowing([$, on], [])
  await ui.press({ key: 'item-five' })
  expect((await ui.find({ type: 'Box', key: 'details' }))?.props.flexWrap).toBe('nowrap')
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  for (const key of ['line-five', 'line-branch', 'group-Limits', 'group-Session', 'group-Other']) {
    expect([key, (await pane.find({ type: 'Box', key }))?.props.flexWrap]).toEqual([key, 'nowrap'])
  }
  await pane.unmount()
  await ui.unmount()
})
