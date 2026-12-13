import { expect, mock, test } from 'claude-code/testing'

import { BAND, CLASSIC_LAYOUT, layoutIs, NOW, sessionIs, shownTokens, storeHolds, turn, usageIs } from './kit'

test('VS Code: context, tokens summed over turns and agents, the 5h and 7d limits', { options: { numbers: 'full' } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 21, 38, 12)
  on('turn.complete', () => ({ text: 'ok' }))

  await $.turn.complete(turn(1_000, 100_000, 3_829, 1_200))
  await $.turn.complete(turn(4_000, 10_000, 0, 392, 'agent-1'))

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })

  const ctx = await ui.find({ type: 'Text', text: '21%' })
  expect(ctx?.props.color).toBe('green')
  // The window's size is in the context item's details, not on the bar, where it took room.
  const texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
  expect(texts[0]).toBe('ctx')
  expect(texts).not.toContain('200k')
  await ui.press({ key: 'item-ctx' })
  expect((await ui.findAll({ type: 'Text' })).map(found => found.text).join(' ')).toMatch(/of the 200k window/)
  await ui.press({ key: 'item-ctx' })
  expect(await shownTokens(ui)).toEqual(['118,829', '1,592'])
  expect((await ui.find({ type: 'Text', text: '38%' }))?.props.color).toBe('green')
  expect(await ui.find({ type: 'Text', text: '2h 14m' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: '12%' }))?.props.color).toBe('green')
  expect(await ui.find({ type: 'Svg' })).toBeDefined()
  await ui.unmount()
})

test('near the limits: yellow from 60 %, red from 80 %, in the theme’s own terminal colors', async ($, on) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 84, 72, 41)

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })

  expect((await ui.find({ type: 'Text', text: '84%' }))?.props.color).toBe('red')
  expect((await ui.find({ type: 'Text', text: '72%' }))?.props.color).toBe('yellow')
  expect((await ui.find({ type: 'Text', text: '41%' }))?.props.color).toBe('green')
  await ui.unmount()
})

test('before the first response: dashes (the pace and both resets too), no countdown', async ($, on) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, undefined, undefined, undefined)

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })

  expect((await ui.findAll({ type: 'Text', text: '—' })).length).toBe(6)
  expect((await ui.findAll({ type: 'Text' })).filter(text => text.props.color === 'cyan')).toEqual([])
  expect(await shownTokens(ui)).toEqual(['0', '0'])
  await ui.unmount()
})

test('the terminal keeps its own status line: no row there', async ($, on) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 21, 38, 12)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

  expect(await ui.find({ type: 'Text', text: '21%' })).toBeUndefined()
  await ui.unmount()
})

test('the countdown moves with the clock', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  storeHolds(on, CLASSIC_LAYOUT)
  usageIs(on, 21, 38, 12)
  sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await ui.find({ type: 'Text', text: '2h 14m' })).toBeDefined()

  await clock.advance(5 * 60_000)
  expect(await ui.find({ type: 'Text', text: '2h 9m' })).toBeDefined()
  await ui.unmount()
})

test('light and dark themes: text takes the theme’s colors, the pictures switch by color scheme', async ($, on) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 84, 72, 41)

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })

  // No fixed hex on any text: a fixed color can't suit both a light and a dark panel.
  for (const text of await ui.findAll({ type: 'Text' })) {
    expect(String(text.props.color ?? '')).not.toMatch(/^#/)
  }
  expect((await ui.find({ type: 'Text', text: '2h 14m' }))?.props.color).toBe('cyan')

  // The pie (red, 84 %) and the gauge (yellow, 72 %): the mockup's colors on a dark
  // panel, darker ones under a light color scheme, and a see-through grey track.
  const [pie, gauge] = (await ui.findAll({ type: 'Svg' })).map(svg => String(svg.props.source))
  expect(pie).toContain('#ff5050')
  expect(pie).toMatch(/@media \(prefers-color-scheme: ?light\)\{[^}]*#d42a2a/)
  expect(gauge).toContain('#f5c211')
  expect(gauge).toMatch(/@media \(prefers-color-scheme: ?light\)\{[^}]*#a06f00/)
  expect(gauge).not.toContain('#3a3a3a')
  expect(gauge).toMatch(/fill-opacity/)
  await ui.unmount()
})
