import { expect, test } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'

import { BAND, IN_3D_4H, NOW, TRANSCRIPT, after, prompted, said, startShowing, textsOf, turn } from './kit'

// The edges of what the bar draws: a figure exactly at a threshold or where a unit changes, the pictures' shapes, the
// widths where a detail goes, and the details' words in the less usual cases.

const PANE = {
  plugin: 'usage-bar',
  component: 'Pane',
  requestId: 'usage-bar',
  props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

const limit = (kind: 'five_hour' | 'seven_day', percentUsed: number, minutes: number) => ({
  kind,
  percentUsed,
  resetsAt: new Date(NOW + minutes * 60_000).toISOString(),
})
const context = (percent: number) => ({ window: 200_000, percent, tokens: percent * 2_000 })

/** A started session whose bar shows `items`, with these usage figures. */
const showing = async (args: Parameters<TestBody>, items: readonly string[], usage: object) =>
  startShowing(args, items, undefined, undefined, { usage })

/** The lines a click on `item` shows. */
const detailsOf = async (ui: Pick<Mounted, 'press' | 'find'>, item: string) => {
  await ui.press({ key: `item-${item}` })
  return ((await ui.find({ type: 'Box', key: 'details' }))?.text ?? '').replace(/✕\s*$/, '').trim()
}

// Thresholds, units and lengths

test('a figure exactly at a threshold takes its color: yellow at 60 %, red at 80 %', async ($, on) => {
  const { ui } = await showing([$, on], ['five', 'seven'], { rateLimits: [limit('five_hour', 60, 20), limit('seven_day', 80, 3000)] })
  expect((await ui.find({ type: 'Text', text: '60%' }))?.props.color).toBe('yellow')
  expect(await after(ui, '7d')).toEqual({ text: '80%', color: 'red' })
  await ui.unmount()
})

test('compact numbers keep their decimal up to 99.9k and drop it from 100k', { options: { numbers: 'compact' } }, async ($, on) => {
  const { ui } = await startShowing([$, on], ['tokens'])
  await $.turn.complete(turn(99_400, 0, 0, 99_960))
  expect((await after(ui, '↑'))?.text).toBe('99.4k')
  expect((await after(ui, '↓'))?.text).toBe('100k')
  await ui.unmount()
})

test('last turn: seconds under a minute, minutes under an hour, then hours', async ($, on) => {
  const { ui } = await startShowing([$, on], ['last'])
  for (const [seconds, shown] of [[59, '59s'], [60, '1m 0s'], [3599, '59m 59s'], [3600, '1h 0m']] as const) {
    await $.turn.complete({ ...turn(1, 0, 0, 1), durationMs: seconds * 1000 })
    expect((await after(ui, 'last'))?.text).toBe(shown)
  }
  await ui.unmount()
})

test('last turn in a reopened session: the last one answered, not a prompt left without an answer', async ($, on) => {
  const { ui } = await startShowing([$, on], ['last'], {
    [TRANSCRIPT]: [prompted('first', NOW - 600_000), said('m1', 1, 0, 0, 1, NOW - 555_000), prompted('second', NOW - 60_000)].join('\n'),
  })
  expect((await after(ui, 'last'))?.text).toBe('45s')
  await ui.unmount()
})

test('a reset a minute short of a day away is in hours; a day away, in days', async ($, on) => {
  const usage = { rateLimits: [limit('seven_day', 12, 24 * 60 - 1)] }
  const { ui, clock } = await showing([$, on], ['sevenReset'], usage)
  expect(await ui.find({ type: 'Text', text: '23h 59m' })).toBeDefined()
  await clock.advance(15_000)
  usage.rateLimits = [{ ...limit('seven_day', 12, 24 * 60), resetsAt: new Date(NOW + 30_000 + 24 * 3_600_000).toISOString() }]
  await clock.advance(15_000)
  expect(await ui.find({ type: 'Text', text: '1d 0h' })).toBeDefined()
  await ui.unmount()
})

test('cost: cents up to $99.99, whole dollars at $100', async ($, on) => {
  const cost = { usd: 99.99 }
  const { ui, clock } = await showing([$, on], ['cost'], { cost })
  expect((await after(ui, 'est.'))?.text).toBe('$99.99')
  cost.usd = 100
  await clock.advance(15_000)
  expect((await after(ui, 'est.'))?.text).toBe('$100')
  await ui.unmount()
})

test('a session name of 30 characters shows whole; one of 31 is cut', async ($, on) => {
  const named = (customTitle: string) => JSON.stringify({ type: 'custom-title', customTitle })
  const files = { [TRANSCRIPT]: named('Resume page and a footer links') }
  const { ui, clock } = await startShowing([$, on], ['title'], files)
  expect((await after(ui, 'chat'))?.text).toBe('Resume page and a footer links')
  files[TRANSCRIPT] = named('Resume page and the footer link')
  await clock.advance(15_000)
  expect((await after(ui, 'chat'))?.text).toBe('Resume page and the footer li…')
  await ui.unmount()
})

// The pace

test('the pace shows from the tenth minute of a window', async ($, on) => {
  const { ui } = await showing([$, on], ['pace'], { rateLimits: [limit('five_hour', 1, 290)] })
  expect(await after(ui, 'pace')).toEqual({ text: '30%', color: 'green' })
  await ui.unmount()
})

test('a rate that reaches 100 % just as the window ends is a pace of 100 %, not a limit before the reset', async ($, on) => {
  const { ui } = await showing([$, on], ['pace'], { rateLimits: [limit('five_hour', 50, 150)] })
  expect(await after(ui, 'pace')).toEqual({ text: '100%', color: 'red' })
  expect(await after(ui, 'limit in')).toBeUndefined()
  await ui.unmount()
})

// The pictures

for (const [percent, wedge] of [
  [25, 'A6.5 6.5 0 0 1 14.50 8.00z'], // to 3 o'clock, the short way round
  [75, 'A6.5 6.5 0 1 1 1.50 8.00z'], // to 9 o'clock, the long way round
] as const) {
  test(`the pie at ${percent} % fills ${percent} % of the ring`, async ($, on) => {
    const { ui } = await showing([$, on], ['ctx'], { context: context(percent) })
    const pie = await ui.find({ type: 'Svg' })
    expect(String(pie?.props.source)).toContain(wedge)
    await ui.unmount()
  })
}

test('in the terminal a little use shows as a little, not as none', { options: { terminal: true } }, async ($, on) => {
  const usage = { context: context(5), rateLimits: [limit('five_hour', 5, 134)] }
  const { ui, clock } = await showing([$, on], ['ctx', 'five'], usage)
  await ui.unmount()
  const bar = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const glyphs = async () => (await textsOf(bar)).map(t => t.text).filter(text => /^[○◔◑◕●█░]+$/.test(text))
  expect(await glyphs()).toEqual(['◔', '█░░░░'])
  usage.context = context(0)
  usage.rateLimits = [limit('five_hour', 0, 134)]
  await clock.advance(15_000)
  expect(await glyphs()).toEqual(['○', '░░░░░'])
  await bar.unmount()
})

// Widths

// `5h`, the gauge, `38%`, a space between each, and the ⚙. In the terminal 2 + 5 + 3 characters and 3 for the ⚙; in an
// app 2.1 + 6.6 + 3.9 by its letters and 4 for the ⚙, and VS Code adds about one more beside its buttons.
for (const [surface, fits] of [['vscode', 20], ['desktop', 19], ['terminal', 15]] as const) {
  test(`${surface}: the gauge goes when it and the ⚙ no longer fit beside the figure, below ${fits} cells`, { options: { terminal: true } }, async ($, on) => {
    const { ui } = await startShowing([$, on], ['five'], undefined, undefined, {
      store: { layout: ['five', 'fiveReset', 'pace', 'ctx', 'cost', 'last', 'prompts', 'branch'].map(id => ({ id, on: id === 'five' })) },
    })
    await ui.unmount()
    const hasGauge = async (bodyColumns: number) => {
      const bar = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, bodyColumns } })
      const isThere = (await bar.find({ type: 'Svg' })) !== undefined || (await bar.find({ type: 'Text', text: '█░░░░' })) !== undefined
      expect(await bar.find({ type: 'Text', text: '38%' })).toBeDefined()
      await bar.unmount()
      return isThere
    }
    expect([await hasGauge(fits), await hasGauge(fits - 1)]).toEqual([true, false])
  })
}

test('the ⚙ pane is narrow below 56 cells, not at 56', async ($, on) => {
  const { ui } = await startShowing([$, on], ['ctx'])
  const direction = async (bodyColumns: number) => {
    const pane = await $.ui.mount({ ...PANE, surface: 'vscode', props: { ...PANE.props, bodyColumns } })
    const group = await pane.find({ type: 'Box', key: 'group-Limits' })
    await pane.unmount()
    return group?.props.flexDirection
  }
  expect([await direction(56), await direction(55)]).toEqual(['row', 'column'])
  await ui.unmount()
})

// The details

test('a reset on another day names the day', async ($, on) => {
  const { ui } = await startShowing([$, on], ['seven'])
  const at = new Date(IN_3D_4H) // the day and hour in the machine's own time zone
  const when = `${at.toDateString().slice(0, 3)} ${at.toTimeString().slice(0, 5)}`
  expect((await detailsOf(ui, 'seven')).startsWith(`7-day limit 12% used; resets at ${when}, in 3d 4h.`)).toBe(true)
  await ui.unmount()
})

test('agents: one waiting on the person is still working; the details name the first five', async ($, on) => {
  const statuses = ['running', 'waiting', 'idle', 'pending', 'running', 'running', 'running', 'killed']
  const { ui } = await startShowing([$, on], ['agents'], undefined, () => {
    on('agent.list', () => ({
      value: statuses.map((status, i) => ({ id: `a${i}`, description: `task ${i}`, type: 'Explore', status, tokenCount: 0, tokenSamples: [] })),
    }) as never)
  })
  expect((await textsOf(ui)).map(t => t.text)).toContain('6')
  const said = await detailsOf(ui, 'agents')
  expect(said.match(/task \d \(\w+\)/g)).toEqual(['task 0 (running)', 'task 1 (waiting)', 'task 3 (pending)', 'task 4 (running)', 'task 5 (running)'])
  await ui.unmount()
})

test('work done: the details name the last five files, without their folders', async ($, on) => {
  const { ui } = await startShowing([$, on], ['edits'], undefined, () => {
    on('tool.call', (_, e) => ({
      result: { filePath: (e as { file_path?: string }).file_path, structuredPatch: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, lines: ['+x'] }] },
    }) as never)
  })
  for (const n of [1, 2, 3, 4, 5, 6]) {
    await $.tool.call({ tool: 'Edit', file_path: `/work/src/f${n}.ts`, old_string: '', new_string: 'x' } as never)
  }
  expect(await detailsOf(ui, 'edits')).toMatch(/\+6 −0 lines in 6 files\..*Latest: f2\.ts, f3\.ts, f4\.ts, f5\.ts, f6\.ts\.$/s)
  await ui.unmount()
})

test('cost: a model with no known price is said; otherwise not a word of it', async ($, on) => {
  const cost: { usd: number; hasUnknownPrice?: true } = { usd: 4.2 }
  const { ui, clock } = await showing([$, on], ['cost'], { cost })
  expect(await detailsOf(ui, 'cost')).not.toMatch(/no known price/)
  cost.hasUnknownPrice = true
  await clock.advance(15_000)
  expect((await ui.find({ type: 'Box', key: 'details' }))?.text).toMatch(/A model with no known price is counted at another model’s rates\./)
  await ui.unmount()
})

test('MCP: a server waiting for sign-in is said in words', async ($, on) => {
  const { ui } = await startShowing([$, on], ['mcp'], undefined, () => {
    on('state.get', (_, e, next) => {
      const { plugin, key } = e as { plugin: string; key: string }
      if (plugin !== 'engine' || key !== 'servers') return next(e)
      return { value: { value: [{ name: 'github', scope: 'user', state: 'needs-auth' }, { name: 'notes', scope: 'user', state: 'pending' }], version: 1 } } as never
    })
  })
  expect(await detailsOf(ui, 'mcp')).toBe('github: needs sign-in · notes: pending')
  await ui.unmount()
})
