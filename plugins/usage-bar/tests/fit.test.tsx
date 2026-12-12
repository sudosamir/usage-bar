import { expect, mock, test } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'

import { BAND, layoutIs, NOW, shownTokens, turn, usageIs } from './kit'

// The band's width (`bodyColumns`, in character cells) decides how much the row
// shows: the most detail that fits on one row, then two tidy rows.

/** What the drawn band holds, at a glance. */
const detailOf = async (ui: Pick<Mounted, 'find' | 'findAll'>) => {
  const texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
  const row = await ui.find({ type: 'Box', key: 'row' })
  let rows = 1 // one row is keyed `row`; several are `row-1`, `row-2`, ...
  if (row === undefined) {
    rows = 0
    while ((await ui.find({ type: 'Box', key: `row-${rows + 1}` })) !== undefined) rows++
  }
  return {
    rows,
    gap: row?.props.columnGap,
    resetsWord: texts.includes('resets'),
    sevenReset: texts.includes('3d 4h'),
    exact: texts.includes('12,614,230'),
    ctxWord: texts.includes('ctx'),
    gauge: (await ui.findAll({ type: 'Svg' })).length === 2,
    separators: texts.filter(text => text === '│').length,
  }
}

/** A session with big totals: ↑ 12,614,230 ↓ 102,220, ctx 23 %, 5h 58 % (limit in 2h 0m), 7d 23 % (resets in 3d 4h). */
const bigSession = async (...[$, on]: Parameters<TestBody>) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 23, 58, 23)
  on('turn.complete', () => ({ text: 'ok' }))
  await $.turn.complete(turn(14_230, 12_000_000, 600_000, 102_220))
}

test('a wide panel, or one not measured yet, shows every detail on one row', async ($, on) => {
  await bigSession($, on)

  for (const bodyColumns of [200, 0]) {
    const ui = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns } })
    expect(await detailOf(ui)).toEqual({
      rows: 1,
      gap: 2,
      resetsWord: true,
      sevenReset: true,
      exact: true,
      ctxWord: true,
      gauge: true,
      separators: 6,
    })
    await ui.unmount()
  }
})

test('narrowing the panel drops one detail at a time, least useful first, then splits into two rows', async ($, on) => {
  await bigSession($, on)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: 140 } })

  // The widest panel each detail is gone at, narrowing a column at a time.
  const goneAt: Record<string, number> = {}
  let isOneRow = true
  for (let bodyColumns = 140; bodyColumns >= 20; bodyColumns--) {
    await ui.redraw({ ...BAND.props, bodyColumns })
    const now = await detailOf(ui)
    if (now.rows >= 2) {
      isOneRow = false
      goneAt.oneRow ??= bodyColumns
      // None left dangling at a line's end. Two rows have room for the 7d reset again.
      expect(now.separators).toBe((now.sevenReset ? 7 : 6) - now.rows)
      continue
    }
    expect(isOneRow).toBe(true) // once split, it stays split
    if (now.gap === 1) goneAt.wideGaps ??= bodyColumns
    if (!now.resetsWord) goneAt.resetsWord ??= bodyColumns
    if (!now.sevenReset) goneAt.sevenReset ??= bodyColumns
    if (!now.exact) goneAt.exact ??= bodyColumns
    if (!now.ctxWord) goneAt.ctxWord ??= bodyColumns
    if (!now.gauge) goneAt.gauge ??= bodyColumns
    // Nothing comes back while the panel narrows.
    for (const [detail, at] of Object.entries(goneAt)) {
      if (detail === 'wideGaps') expect(now.gap).toBe(1)
      else expect({ detail, isShown: now[detail as keyof typeof now] === true, at }).toEqual({ detail, isShown: false, at })
    }
  }

  // Where each step starts, from the cell estimates: a part counted too wide or too narrow moves these. Update them
  // when a part's text changes, after checking the real band.
  expect(goneAt).toEqual({ wideGaps: 128, resetsWord: 116, sevenReset: 104, exact: 95, ctxWord: 87, gauge: 78, oneRow: 70 })
  const order = ['wideGaps', 'resetsWord', 'sevenReset', 'exact', 'ctxWord', 'gauge', 'oneRow'].map(detail => goneAt[detail] ?? 0)
  expect(order.every(at => at > 20)).toBe(true)
  expect([...order].sort((a, b) => b - a)).toEqual(order)
  expect(new Set(order).size).toBe(order.length)

  // At the narrowest every figure is still there.
  const texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
  for (const figure of ['23%', '12.6M', '102k', '58%', '2h 14m', '2h 0m']) expect(texts).toContain(figure)
  await ui.unmount()
})

test('compact numbers keep three figures at most and round to the next unit', async ($, on) => {
  mock.clock(on, { now: NOW })
  layoutIs(on)
  usageIs(on, 23, 58, 23)
  on('turn.complete', () => ({ text: 'ok' }))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...BAND.props, bodyColumns: 20 } })

  await $.turn.complete(turn(999, 0, 0, 999))
  expect(await shownTokens(ui)).toEqual(['999', '999'])
  await $.turn.complete(turn(601, 0, 0, 0))
  expect((await shownTokens(ui))[0]).toBe('1.6k')
  await $.turn.complete(turn(98_400, 0, 0, 101_221)) // ↑ 100,000, ↓ 102,220
  expect(await shownTokens(ui)).toEqual(['100k', '102k'])
  await $.turn.complete(turn(899_700, 0, 0, 0)) // 999,700
  expect((await shownTokens(ui))[0]).toBe('1M')
  await $.turn.complete(turn(11_614_530, 0, 0, 0)) // 12,614,230
  expect((await shownTokens(ui))[0]).toBe('12.6M')
  await ui.unmount()
})
