import { expect, mock, test } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'

import { BAND, NOW, commanded, filesAre, hidden, prompted, said, sessionIs, storeHolds, toolResult, turn, usageIs } from './kit'

// Session time, Claude's working time and the prompts the person typed: three items, off until ticked in the ⚙ pane.

const START = { cwd: '/work', surface: 'vscode', isInteractive: true } as const
const PATH = '/home/u/.claude/projects/-work/s1.jsonl'
const NEW_ITEMS = ['time', 'worked', 'prompts'] as const

/** A session whose layout shows only the three new items; the transcript as given ('' for none). */
const session = async ([$, on]: Parameters<TestBody>, transcript?: string) => {
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12) // the session began 10 minutes ago
  storeHolds(on, NEW_ITEMS.map(id => ({ id, on: true })))
  filesAre(on, transcript === undefined ? {} : { [PATH]: transcript })
  sessionIs(on, () => ({ id: 's1', transcriptPath: transcript === undefined ? '' : PATH }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: 'ok' }))
  await $.session.start(START)
  return $.ui.mount({ ...BAND, surface: 'vscode' })
}

/** What each new item reads: the figure beside its word. */
const shown = async (ui: Pick<Mounted, 'findAll'>) => {
  const texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
  const after = (word: string) => (texts.includes(word) ? texts[texts.indexOf(word) + 1] : undefined)
  const count = texts.findIndex(text => text === 'prompts' || text === 'prompt')
  return {
    time: after('session'),
    worked: after('worked'),
    prompts: count < 0 ? undefined : `${texts[count - 1]} ${texts[count]}`,
  }
}

test('a reopened session: its prompts and Claude’s working time come from the transcript', async ($, on) => {
  const t0 = NOW - 30 * 60_000
  const min = 60_000
  const ui = await session(
    [$, on],
    [
      prompted('first', t0), // a turn of 1 minute: an answer, a tool, an answer
      said('m1', 10, 0, 0, 5, t0 + 30_000),
      toolResult(t0 + 40_000),
      said('m2', 10, 0, 0, 5, t0 + min),
      commanded('mcp', t0 + 5 * min), // a command that runs no turn: no prompt, no time
      JSON.stringify({
        type: 'user',
        timestamp: new Date(t0 + 8 * min).toISOString(),
        message: { role: 'user', content: '<local-command-stdout>Connected.</local-command-stdout>' },
      }), // its output: no answer, so no time either
      hidden('Base directory for this skill: /x', t0 + 5 * min),
      prompted('second', t0 + 10 * min), // 2 minutes
      said('m3', 10, 0, 0, 5, t0 + 12 * min),
      prompted('<task-notification>done</task-notification>', t0 + 20 * min, 'task-notification'), // Claude works 1 minute
      said('m4', 10, 0, 0, 5, t0 + 21 * min),
      commanded('review', t0 + 25 * min), // a command that runs a turn of 2 minutes: time, but no typed prompt
      said('m5', 10, 0, 0, 5, t0 + 27 * min),
    ].join('\n'),
  )
  expect(await shown(ui)).toEqual({ time: '10m', worked: '6m', prompts: '2 prompts' })
  await ui.unmount()
})

test('live: a typed prompt counts, a command, a hidden prompt or a notification does not; main-loop turns add time', async ($, on) => {
  const ui = await session([$, on])
  expect(await shown(ui)).toEqual({ time: '10m', worked: '0m', prompts: '0 prompts' })

  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' } } as never)
  expect((await shown(ui)).prompts).toBe('1 prompt')
  await $.prompt.submit({ text: 'from the panel', wait: false, origin: { kind: 'sdk' } } as never)
  await $.prompt.submit({ text: '/mcp', wait: false, origin: { kind: 'composer' }, command: { name: 'mcp', args: '' } } as never)
  await $.prompt.submit({ text: 'skill text', wait: false, isMeta: true, origin: { kind: 'composer' } } as never)
  await $.prompt.submit({ text: 'done', wait: false, origin: { kind: 'task-notification' } } as never)
  expect((await shown(ui)).prompts).toBe('2 prompts')

  await $.turn.complete({ ...turn(1, 0, 0, 1), durationMs: 2 * 60_000 })
  await $.turn.complete({ ...turn(1, 0, 0, 1, 'agent-1'), durationMs: 10 * 60_000 }) // a subagent's: inside the main turn
  expect((await shown(ui)).worked).toBe('2m')
  await ui.unmount()
})

test('a fresh layout shows the prompts, not the session or working time, which the pane offers to add', async ($, on) => {
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  storeHolds(on)
  sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start(START)

  const bar = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await shown(bar)).toEqual({ time: undefined, worked: undefined, prompts: '0 prompts' })
  const pane = await $.ui.mount({
    plugin: 'usage-bar',
    component: 'Pane',
    requestId: 'usage-bar',
    surface: 'vscode',
    props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  for (const id of ['time', 'worked']) expect(await pane.find({ type: 'Button', key: `add-${id}` })).toBeDefined()
  expect(await pane.find({ type: 'Button', key: 'add-prompts' })).toBeUndefined() // on the bar already
  await pane.unmount()
  await bar.unmount()
})
