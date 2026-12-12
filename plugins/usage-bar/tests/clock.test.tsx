import { expect, test } from 'claude-code/testing'

import { NOW, TRANSCRIPT, after, prompted, said, startShowing, textsOf, turn } from './kit'

// The clock, and how long the main loop's last turn took: two items.

const hhmm = (at: number) => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

test('the clock shows the local time and moves with it', async ($, on) => {
  const { ui, clock } = await startShowing([$, on], ['clock'])
  const texts = (await textsOf(ui)).map(t => t.text)
  expect(texts).toContain(hhmm(NOW))
  await clock.advance(5 * 60_000)
  expect((await textsOf(ui)).map(t => t.text)).toContain(hhmm(NOW + 5 * 60_000))
  await ui.unmount()
})

test('last turn: read from the transcript, then each main-loop turn’s length', async ($, on) => {
  const t0 = NOW - 10 * 60_000
  const { ui } = await startShowing([$, on], ['last'], {
    [TRANSCRIPT]: [prompted('first', t0), said('m1', 1, 0, 0, 1, t0 + 5_000), prompted('second', t0 + 60_000), said('m2', 1, 0, 0, 1, t0 + 132_000)].join('\n'),
  })
  expect((await after(ui, 'last'))?.text).toBe('1m 12s')

  await $.turn.complete({ ...turn(1, 0, 0, 1), durationMs: 42_000 })
  expect((await after(ui, 'last'))?.text).toBe('42s')
  await $.turn.complete({ ...turn(1, 0, 0, 1, 'agent-1'), durationMs: 5_000 }) // a subagent's run: not a turn of yours
  expect((await after(ui, 'last'))?.text).toBe('42s')
  await $.turn.complete({ ...turn(1, 0, 0, 1), durationMs: 3_900_000 })
  expect((await after(ui, 'last'))?.text).toBe('1h 5m')
  await ui.unmount()
})

test('last turn before any: a dash', async ($, on) => {
  const { ui } = await startShowing([$, on], ['last'])
  expect(await after(ui, 'last')).toEqual({ text: '—', color: 'gray' })
  await ui.unmount()
})
