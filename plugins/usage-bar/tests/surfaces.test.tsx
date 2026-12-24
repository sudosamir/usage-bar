import { expect, test } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'

import { BAND, START, startShowing } from './kit'

// One layout for every app, drawn with what each has. The desktop app draws a Button around a card (a whole bar item,
// a whole pane row, an add chip) and lights it under the pointer; VS Code and the phone draw a Button's label alone;
// the terminal answers keys. A narrow pane puts samples under names; minimized in the desktop app, the pane is a glance.

const PANE = {
  plugin: 'usage-bar',
  component: 'Pane',
  requestId: 'usage-bar',
  props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

type Drawn = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
/** Every element description under a found element, at any depth. */
const within = (node: { children?: unknown[] } | undefined): Drawn[] =>
  (node?.children ?? []).flatMap(child =>
    typeof child === 'object' && child !== null ? [child as Drawn, ...within(child as Drawn)] : [],
  )

const repoIs = (on: Parameters<TestBody>[1]) => {
  on('vcs.detect', () => ({ vcs: 'git', root: START.cwd, mainRoot: null, revision: 'abc1234', branch: 'main', defaultBranch: 'main', remote: null }))
  on('vcs.status', () => ({ changes: [], unpublished: 0 }))
}

const onBar = async (pane: Pick<Mounted, 'findAll'>) =>
  (await pane.findAll({ type: 'Button' })).map(b => b.key).filter(k => k?.startsWith('pick-')).map(k => k?.slice(5))

test('desktop bar: each item is one button, a card holding its figures in their colors', async ($, on) => {
  const { ui } = await startShowing([$, on], ['five', 'ctx', 'branch'], undefined, () => repoIs(on))
  await ui.unmount()
  const desk = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, bodyColumns: 300 } })
  const items = (await desk.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('item-'))
  const byKey = (key: string) => items.find(b => b.key === key)
  expect(['item-five', 'item-ctx', 'item-branch'].map(key => [byKey(key)?.props.label, byKey(key)?.props.plain])).toEqual([
    ['5-hour usage', true],
    ['Context window', true],
    ['Git branch', true],
  ])
  // No other button on the bar but the ⚙: the labels inside a card are plain text.
  expect((await desk.findAll({ type: 'Button' })).filter(b => !b.key?.startsWith('item-')).map(b => b.key)).toEqual(['gear'])
  expect(within(byKey('item-ctx')).some(el => el.type === 'Text' && el.props?.color === 'green')).toBe(true) // 21 %, inside
  // The branch's mark is drawn, not the `⎇` glyph the app's font draws poorly.
  expect(within(byKey('item-branch')).some(el => el.type === 'Svg' && el.props?.alt === 'Git branch')).toBe(true)
  expect(await desk.find({ type: 'Text', text: '⎇' })).toBeUndefined()
  // A press anywhere on it opens its details.
  await desk.press({ key: 'item-ctx' })
  expect(await desk.find({ type: 'Box', key: 'details' })).toBeDefined()
  await desk.unmount()
})

test('VS Code bar: only the dim label is a button; the branch’s is its dim “git”', async ($, on) => {
  const { ui } = await startShowing([$, on], ['ctx', 'branch'], undefined, () => repoIs(on))
  const items = (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('item-'))
  expect(['item-ctx', 'item-branch'].map(key => items.find(b => b.key === key)?.text)).toEqual(['ctx', 'git'])
  expect((await ui.findAll({ type: 'Svg' })).some(svg => svg.props.alt === 'Git branch')).toBe(false)
  await ui.unmount()
})

test('desktop pane: a whole row is one button holding its sample; adds are boxed, as the presets', async ($, on) => {
  const { ui } = await startShowing([$, on], ['five', 'ctx'])
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const row = await pane.find({ type: 'Button', key: 'pick-ctx' })
  expect(row?.props.label).toBe('Context window')
  expect(within(row).some(el => el.type === 'Text' && el.props?.color === 'green')).toBe(true) // the live sample, inside
  const add = await pane.find({ type: 'Button', key: 'add-tokens' })
  expect([add?.props.plain, add?.props.label]).toEqual([undefined, '+ Tokens in / out'])
  await pane.unmount()
  await ui.unmount()
})

test('VS Code and phone pane: the row’s button is its name alone, the sample beside it', async ($, on) => {
  const { ui } = await startShowing([$, on], ['five', 'ctx'])
  for (const surface of ['vscode', 'mobile'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    const row = await pane.find({ type: 'Button', key: 'pick-ctx' })
    expect([row?.text, within(row).filter(el => el.type !== undefined)]).toEqual(['Context window', []])
    expect((await pane.find({ type: 'Box', key: 'line-ctx' }))?.text).toMatch(/Context window.*ctx.*21%/s)
    expect((await pane.find({ type: 'Button', key: 'add-tokens' }))?.props.plain).toBeUndefined() // boxed: wraps cleanly
    await pane.unmount()
  }
  await ui.unmount()
})

test('the selected row is marked and says what it does; its moves sit in the heading, beside “On the bar”', async ($, on) => {
  const { ui } = await startShowing([$, on], ['five', 'ctx', 'cost'])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await pane.find({ type: 'Text', text: '▌' })).toBeUndefined()
  await pane.press({ key: 'pick-ctx' })
  const opened = await pane.find({ type: 'Box', key: 'on-ctx' })
  const inside = within(opened)
  // One accent, on the row itself; the description under it; no moves in the row.
  expect(inside.filter(el => el.type === 'Text' && el.props?.color === 'suggestion' && el.children?.[0] === '▌')).toHaveLength(1)
  expect(inside.some(el => el.type === 'Button' && el.props?.key === 'up')).toBe(false)
  expect((await pane.find({ type: 'Box', key: 'about-ctx' }))?.text).toMatch(/context/i)
  // The moves: all four, in the heading, right after “On the bar · N items”, before the hint. They stay put as the
  // item moves, so the same button can be pressed again.
  const heading = await pane.find({ type: 'Box', key: 'heading' })
  expect(heading?.text).toMatch(/^On the bar\s*· \d+ items\s*↑ Up\s*↓ Down\s*⤒ To top\s*⤓ To end/)
  await pane.press({ key: 'down' })
  expect((await pane.find({ type: 'Box', key: 'heading' }))?.text).toMatch(/↑ Up\s*↓ Down\s*⤒ To top\s*⤓ To end/)
  expect(await pane.find({ type: 'Text', text: '▌' })).toBeDefined()
  expect((await pane.find({ type: 'Box', key: 'on-five' }))?.text).not.toMatch(/▌/)
  await pane.unmount()
  await ui.unmount()
})

test('the preset that is the bar now is marked', async ($, on) => {
  const { ui } = await startShowing([$, on], [])
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const presets = async () => (await pane.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('preset-')).map(b => [b.text, b.props.variant])
  expect((await presets()).every(([text]) => !String(text).startsWith('✓'))).toBe(true) // the default bar is no preset
  await pane.press({ key: 'preset-limits' })
  expect((await presets()).filter(([text]) => String(text).startsWith('✓'))).toEqual([['✓ Limits', 'primary']])
  await pane.press({ key: 'remove-pace' })
  expect((await presets()).filter(([text]) => String(text).startsWith('✓'))).toEqual([]) // changed: no longer Limits
  await pane.unmount()
  await ui.unmount()
})

test('a narrow pane puts each sample under its name, and each group’s adds under its title', async ($, on) => {
  const { ui } = await startShowing([$, on], ['five', 'ctx'])
  const narrow = await $.ui.mount({ ...PANE, surface: 'mobile', props: { ...PANE.props, bodyColumns: 40 } })
  expect((await narrow.find({ type: 'Box', key: 'group-Limits' }))?.props.flexDirection).toBe('column')
  const line = await narrow.find({ type: 'Box', key: 'line-ctx' })
  expect(within(line).some(el => el.type === 'Box' && el.props?.flexDirection === 'column')).toBe(true)
  await narrow.unmount()
  const wide = await $.ui.mount({ ...PANE, surface: 'mobile', props: { ...PANE.props, bodyColumns: 80 } })
  expect((await wide.find({ type: 'Box', key: 'group-Limits' }))?.props.flexDirection).toBe('row')
  await wide.unmount()
  await ui.unmount()
})

test('minimized in the desktop app, the pane is a glance at the limits, with nothing to press', async ($, on) => {
  const { ui } = await startShowing([$, on], ['ctx', 'five', 'fiveReset', 'cost'])
  const widget = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  expect(await widget.findAll({ type: 'Button' })).toEqual([])
  expect((await widget.find({ type: 'Box', key: 'widget' }))?.text).toMatch(/5h.*38%.*↻.*2h 14m.*ctx.*21%/s)
  expect((await widget.find({ type: 'Box', key: 'widget' }))?.text).not.toMatch(/est\./)
  await widget.unmount()
  await ui.unmount()
})

test('in the terminal, keys press the moves, ✕ and Undo; other apps take no keys', async ($, on) => {
  const { ui } = await startShowing([$, on], ['five', 'ctx', 'cost'])
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await term.press({ key: 'pick-ctx' })
  const keys = async (pane: Pick<Mounted, 'findAll'>) =>
    Object.fromEntries((await pane.findAll({ type: 'Button' })).filter(b => b.props.hotkey !== undefined).map(b => [b.key, b.props.hotkey]))
  expect(await keys(term)).toEqual({ expand: 'f', up: 'k', down: 'j', top: 't', bottom: 'e', 'remove-ctx': 'x' })
  await term.unmount()
  const code = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await keys(code)).toEqual({})
  await code.unmount()
  await ui.unmount()
})

test('wrapped buttons never touch: every row of buttons keeps a gap across and down', async ($, on) => {
  const { ui } = await startShowing([$, on], ['five', 'ctx'])
  for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, bodyColumns: 40 } })
    // Selected (it stays so from one app's pane to the next): its moves show too.
    if ((await pane.find({ type: 'Box', key: 'toolbar' })) === undefined) await pane.press({ key: 'pick-five' })
    for (const key of ['presets', 'adds-Limits', 'adds-Session', 'actions']) {
      const box = await pane.find({ type: 'Box', key })
      expect([key, box?.props.flexWrap, Number(box?.props.rowGap ?? 0) >= 1, Number(box?.props.columnGap ?? 0) >= 1]).toEqual([key, 'wrap', true, true])
    }
    const bar = await pane.find({ type: 'Box', key: 'toolbar' })
    const moves = within(bar).find(el => el.type === 'Box' && el.props?.flexWrap === 'wrap')
    expect(Number(moves?.props?.rowGap ?? 0)).toBeGreaterThanOrEqual(1)
    await pane.unmount()
  }
  await ui.unmount()
})

test('0.6.1: adds are one-line “+ name” in the terminal, boxed buttons in every other app', async ($, on) => {
  const { ui } = await startShowing([$, on], ['five', 'ctx'])
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const add = await term.find({ type: 'Button', key: 'add-tokens' })
  expect([add?.props.plain, add?.props.label]).toEqual([true, '+ Tokens in / out'])
  expect(within(add).some(el => el.type === 'Box')).toBe(false) // no card, no box: one line
  expect(within(add).some(el => el.type === 'Text' && el.props?.color === 'suggestion')).toBe(true)
  await term.unmount()
  for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    expect((await pane.find({ type: 'Button', key: 'add-tokens' }))?.props.plain).toBeUndefined()
    await pane.unmount()
  }
  await ui.unmount()
})

test('0.6.1: the branch reads “git” where fonts lack ⎇; the desktop pane draws the mark', async ($, on) => {
  const { ui } = await startShowing([$, on], ['ctx', 'branch'], undefined, () => repoIs(on))
  expect((await ui.find({ type: 'Button', key: 'item-branch' }))?.text).toBe('git')
  expect(await ui.find({ type: 'Text', text: '⎇' })).toBeUndefined()
  await ui.unmount()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const row = await pane.find({ type: 'Button', key: 'pick-branch' })
  expect(within(row).some(el => el.type === 'Svg' && el.props?.alt === 'Git branch')).toBe(true)
  await pane.unmount()
})

test('0.6.1: squeezed above the prompt in the terminal, the pane offers the full window', async ($, on) => {
  const opened: unknown[] = []
  const { ui } = await startShowing([$, on], ['five', 'ctx'], undefined, () => {
    on('ui.open', (_, e) => {
      opened.push(e)
      return { value: { isPlaced: true } }
    })
  })
  const docked = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, placement: 'dock' } })
  expect(await docked.find({ type: 'Button', key: 'expand' })).toBeUndefined()
  await docked.unmount()
  const inline = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const expand = await inline.find({ type: 'Button', key: 'expand' })
  expect([expand?.props.label, expand?.props.hotkey]).toEqual(['⤢ Full window', 'f'])
  await inline.press({ key: 'expand' })
  expect(opened).toEqual([expect.objectContaining({ id: 'usage-bar', placement: 'full' })])
  await inline.unmount()
  const code = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await code.find({ type: 'Button', key: 'expand' })).toBeUndefined()
  await code.unmount()
  await ui.unmount()
})

test('in the terminal the footer’s links are their addresses alone (it prints a label and the address)', async ($, on) => {
  const { ui } = await startShowing([$, on], ['five'])
  const links = async (pane: Pick<Mounted, 'findAll'>) => (await pane.findAll({ type: 'Link' })).map(l => [l.props.href, l.props.label])
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await links(term)).toEqual([
    ['https://github.com/sudosamir/usage-bar', undefined],
    ['https://sudosamir.com', undefined],
  ])
  await term.unmount()
  const code = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await links(code)).map(([, label]) => label)).toEqual(['GitHub', 'sudosamir.com'])
  await code.unmount()
  await ui.unmount()
})

test('VS Code: the pane sits in a box with a height, so zooming doesn’t move its rows apart; the other apps get none', async ($, on) => {
  const { ui } = await startShowing([$, on], [])
  const heightOn = async (surface: 'vscode' | 'desktop' | 'terminal' | 'mobile') => {
    const pane = await $.ui.mount({ ...PANE, surface })
    const { props } = (await pane.drawn()) as { props?: { height?: unknown } }
    await pane.unmount()
    return props?.height
  }
  const height = await heightOn('vscode')
  expect(height).toMatch(/^\d+%$/) // a percentage of an open height: it clips and stretches nothing
  expect(height).not.toBe('100%') // the one height VS Code's new look takes for none
  for (const surface of ['desktop', 'terminal', 'mobile'] as const) expect([surface, await heightOn(surface)]).toEqual([surface, undefined])
  await ui.unmount()
})
