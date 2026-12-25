import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { NOW, startShowing } from './kit'

// A figure not known yet draws as `—`. A click on it says why, and whether a figure will come.

const inMinutes = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString()

/** The lines a click on `item` shows, with these usage figures. */
const clicked = async ([$, on]: Parameters<TestBody>, item: string, usage: object) => {
  const { ui } = await startShowing([$, on], ['ctx', 'five', 'fiveReset', 'pace', 'seven', 'sevenReset'], undefined, undefined, { usage })
  await ui.press({ key: `item-${item}` })
  const box = await ui.find({ type: 'Box', key: 'details' })
  expect(box).toBeDefined()
  const said = (box?.text ?? '').replace(/✕\s*$/, '').trim()
  await ui.unmount()
  return said
}

for (const [item, name] of [
  ['five', '5-hour'],
  ['fiveReset', '5-hour'],
  ['pace', '5-hour'],
  ['seven', '7-day'],
  ['sevenReset', '7-day'],
] as const) {
  test(`${item} without any limit reading: when it comes, and that an API key has none`, async ($, on) => {
    const said = await clicked([$, on], item, { rateLimits: [] })
    expect(said).toMatch(new RegExp(`^No ${name} limit reading yet\\. It normally appears after Claude’s first answer\\.`))
    expect(said).toMatch(new RegExp(`Using an API key\\? Then there is no ${name} limit, so this stays empty\\.$`))
    expect(said).not.toMatch(/Too early|pace/) // without a reading, the time of the window is not the reason
  })
}

test('one limit missing while another is known: no word of an API key', async ($, on) => {
  const said = await clicked([$, on], 'five', { rateLimits: [{ kind: 'seven_day', percentUsed: 12, resetsAt: inMinutes(3000) }] })
  expect(said).toBe('Claude’s last answer reported no 5-hour limit.')
})

test('the pace in a window’s first 10 minutes says when it shows', async ($, on) => {
  const said = await clicked([$, on], 'pace', { rateLimits: [{ kind: 'five_hour', percentUsed: 2, resetsAt: inMinutes(5 * 60 - 4) }] })
  expect(said).toMatch(/5-hour limit 2% used/)
  expect(said).toMatch(/Too early to tell the pace\. It appears in 6m, once 10 minutes of this window have passed\.$/)
})

test('the pace seconds before it shows: in 1m, never in 0m', async ($, on) => {
  const said = await clicked([$, on], 'pace', { rateLimits: [{ kind: 'five_hour', percentUsed: 2, resetsAt: inMinutes(5 * 60 - 9.8) }] })
  expect(said).toMatch(/It appears in 1m, once/)
})

test('the pace after the window ended waits for the next answer, not for 10 minutes', async ($, on) => {
  const said = await clicked([$, on], 'pace', { rateLimits: [{ kind: 'five_hour', percentUsed: 40, resetsAt: inMinutes(-3) }] })
  expect(said).toMatch(/^Your 5-hour limit reset at \d\d:\d\d \(last reading: 40%\)\./) // not “resets … in 0m”
  expect(said).toMatch(/Claude’s next answer brings the new window’s figures\.$/)
  expect(said).not.toMatch(/Too early/)
})

test('the pace without a reset time says so', async ($, on) => {
  const said = await clicked([$, on], 'pace', { rateLimits: [{ kind: 'five_hour', percentUsed: 40 }] })
  expect(said).toMatch(/No reset time was reported, so the pace can’t be told\.$/)
})

test('context without a reading says when it comes', async ($, on) => {
  const said = await clicked([$, on], 'ctx', { context: { window: 200_000 } })
  expect(said).toMatch(/^No context reading yet\. It appears after Claude’s first answer\./)
  expect(said).not.toMatch(/—/)
})

test('with readings, nothing about dashes', async ($, on) => {
  const said = await clicked([$, on], 'five', {})
  expect(said).toMatch(/^5-hour limit 38% used; resets at .*At this rate the window ends near 69%\.Your 5-hour windows will be listed here once they end\.$/)
})
