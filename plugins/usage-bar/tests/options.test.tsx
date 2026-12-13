import { expect, mock, test } from 'claude-code/testing'

import { BAND, layoutIs, NOW, shownTokens, turn, usageIs } from './kit'

// The person's settings (`userConfig` in plugin.json, rows in /config).

const texts = async (ui: { findAll: (q: { type: string }) => Promise<{ text: string }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(found => found.text)

test('yellow and red start where the person sets them', { options: { warn_at: 30, alert_at: 50 } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 84, 41, 20)

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect((await ui.find({ type: 'Text', text: '84%' }))?.props.color).toBe('red')
  expect((await ui.find({ type: 'Text', text: '41%' }))?.props.color).toBe('yellow')
  expect((await ui.find({ type: 'Text', text: '20%' }))?.props.color).toBe('green')
  await ui.unmount()
})

test('token numbers set to full stay in full, however narrow the panel', { options: { numbers: 'full' } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 23, 58, 23)
  on('turn.complete', () => ({ text: 'ok' }))
  await $.turn.complete(turn(14_230, 12_000_000, 600_000, 102_220))

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: 20 } })
  expect(await shownTokens(ui)).toEqual(['12,614,230', '102,220'])
  await ui.unmount()
})

test('token numbers set to compact are compact, however wide the panel', { options: { numbers: 'compact' } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 23, 58, 23)
  on('turn.complete', () => ({ text: 'ok' }))
  await $.turn.complete(turn(14_230, 12_000_000, 600_000, 102_220))

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: 170 } })
  expect(await shownTokens(ui)).toEqual(['12.6M', '102k'])
  await ui.unmount()
})

test('shown in the terminal when asked: text pie and gauge, as the terminal status line draws them', { options: { terminal: true } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 23, 58, 23)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const shown = await texts(ui)
  expect(shown).toContain('◔') // 23 %: a quarter
  expect(shown).toContain('23%')
  expect(shown).toContain('██░░░') // 58 % of 5 cells, as statusline.sh fills them
  expect(shown).toContain('58%')
  expect(shown).toContain('2h 14m')
  expect((await ui.find({ type: 'Text', text: '██░░░' }))?.props.color).toBe('green')
  await ui.unmount()
})

test('by default token numbers are compact on the bar, however wide the panel; the click shows them in full', async ($, on) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 23, 58, 23)
  on('turn.complete', () => ({ text: 'ok' }))
  await $.turn.complete(turn(14_230, 12_000_000, 600_000, 102_220))

  const ui = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: 300 } })
  expect(await shownTokens(ui)).toEqual(['12.6M', '102k'])
  await ui.press({ key: 'item-tokens' })
  expect((await texts(ui)).join(' ')).toMatch(/12,614,230 tokens in, 102,220 out/)
  await ui.unmount()
})
