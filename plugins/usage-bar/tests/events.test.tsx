import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

import { BAND, NOW, START, TRANSCRIPT, after, layoutIs, prompted, said, sessionIs, shownTokens, startShowing, storeHolds, textsOf, turn, usageIs } from './kit'

// What each event does to the bar, and what happens when something beneath fails or answers nothing. A stand-in
// registered before `startShowing` answers ahead of the kit's own.

const PANE = {
  plugin: 'usage-bar',
  component: 'Pane',
  requestId: 'usage-bar',
  props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

const limit = (percentUsed: number, minutes = 134) => ({
  kind: 'five_hour',
  percentUsed,
  resetsAt: new Date(NOW + minutes * 60_000).toISOString(),
})

/** A working copy on `main`, as `$.vcs.detect` answers it. */
const copy = (root: string) => ({ vcs: 'git', root, mainRoot: null, revision: 'abc1234', branch: 'main', defaultBranch: 'main', remote: null })

/** The toasts shown, in order. */
const toastsOf = (on: On) => {
  const toasts: { text: string; timeoutMs?: number }[] = []
  on('ui.toast', (_, e) => {
    const { text, timeoutMs } = e as { text?: unknown; timeoutMs?: number }
    toasts.push({ text: String(text), timeoutMs })
    return { value: undefined } as never
  })
  return toasts
}

/** The text before `word` on the bar: a count's figure. */
const before = async (ui: Parameters<typeof textsOf>[0], word: string) => {
  const texts = (await textsOf(ui)).map(t => t.text)
  return texts[texts.indexOf(word) - 1]
}

// Measurements

test('a new measurement redraws the bar at once', async ($, on) => {
  const usage = { rateLimits: [limit(38)] }
  on('session.measure', (_, e) => ({ changed: e.changed }))
  const { ui } = await startShowing([$, on], ['five'], undefined, undefined, { usage })
  usage.rateLimits = [limit(41)]
  await $.session.measure({ context: { window: 200_000 }, rateLimits: usage.rateLimits, changed: ['rateLimits'] } as never)
  expect(await ui.find({ type: 'Text', text: '41%' })).toBeDefined()
  await ui.unmount()
})

test('a new measurement past the threshold warns at once, for 10 seconds', async ($, on) => {
  const toasts = toastsOf(on)
  const usage = { rateLimits: [limit(38)] }
  on('session.measure', (_, e) => ({ changed: e.changed }))
  const { ui } = await startShowing([$, on], ['five'], undefined, undefined, { usage })
  usage.rateLimits = [limit(82)]
  await $.session.measure({ context: { window: 200_000 }, rateLimits: usage.rateLimits, changed: ['rateLimits'] } as never)
  expect(toasts).toEqual([{ text: 'Your 5-hour usage is at 82%. At this rate you reach the limit in 36m.', timeoutMs: 10_000 }])
  await ui.unmount()
})

test('a warning comes as the rounded figure turns red: at 79.5 %, not at 79.4 %', async ($, on) => {
  const toasts = toastsOf(on)
  const usage = { rateLimits: [limit(79.4, 20)] }
  const { ui, clock } = await startShowing([$, on], ['five'], undefined, undefined, { usage })
  expect(toasts).toEqual([])
  usage.rateLimits = [limit(79.5, 20)]
  await clock.advance(15_000)
  expect(toasts.map(t => t.text)).toEqual(['Your 5-hour usage is at 80%. It resets in 20m.'])
  await ui.unmount()
})

test('a limit with no reset time gives no warning: its window can’t be told from the next', async ($, on) => {
  const toasts = toastsOf(on)
  const { ui, clock } = await startShowing([$, on], ['five'], undefined, undefined, { usage: { rateLimits: [{ kind: 'five_hour', percentUsed: 95 }] } })
  await clock.advance(15_000)
  expect(toasts).toEqual([])
  await ui.unmount()
})

test('reset toasts off: none for a reset that passed before the mod was loaded again', { options: { reset_alerts: false } }, async ($, on) => {
  const toasts = toastsOf(on)
  const { ui, clock } = await startShowing([$, on], ['five'], undefined, undefined, { usage: { rateLimits: [limit(38, 1)] } })
  await clock.advance(2 * 60_000)
  await $.session.start(START)
  expect(toasts).toEqual([])
  await ui.unmount()
})

test('a check that starts while a press of the switch is being saved doesn’t undo the press', async ($, on) => {
  const gate = () => {
    let open = () => {}
    const opened = new Promise<void>(resolve => (open = resolve))
    return { open, opened }
  }
  const [saving, save, reading, answer] = [gate(), gate(), gate(), gate()]
  let isHeld = false
  on('store.set', { key: 'warnings' }, async (_, e, next) => {
    saving.open()
    await save.opened
    return next(e)
  })
  on('store.get', { key: 'sound' }, async (_, e, next) => {
    if (isHeld) {
      isHeld = false
      reading.open() // the check has read the switch's old value by now
      await answer.opened
    }
    return next(e)
  })
  toastsOf(on)
  const { ui, clock } = await startShowing([$, on], ['ctx'], undefined, undefined, { store: { warnings: false } })
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const pressing = pane.press({ key: 'warnings' })
  await saving.opened
  isHeld = true
  const checking = clock.advance(15_000)
  await reading.opened
  save.open()
  await pressing
  answer.open()
  await checking
  await pane.redraw(PANE.props)
  expect((await pane.find({ type: 'Button', key: 'warnings' }))?.text).toBe('Turn off')
  await pane.unmount()
  await ui.unmount()
})

// Agents and turns

test('an agent that starts or finishes moves the count at once', async ($, on) => {
  const agent = (id: string) => ({ id, description: `task ${id}`, type: 'Explore', status: 'running', tokenCount: 0, tokenSamples: [] })
  let agents = [agent('a1')]
  on('agent.list', () => ({ value: agents }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  const { ui } = await startShowing([$, on], ['agents'])
  expect(await before(ui, 'agent')).toBe('1')
  agents = [agent('a1'), agent('a2')]
  await $.turn.start({ text: 'go', turnId: 't2', agentId: 'a2' })
  expect(await before(ui, 'agents')).toBe('2')
  agents = [agent('a2')]
  const { usage: _none, ...finished } = turn(0, 0, 0, 0, 'a1') // no usage: no new tokens to redraw the bar
  await $.turn.complete(finished as never)
  expect(await before(ui, 'agent')).toBe('1')
  await ui.unmount()
})

test('a name given during a turn shows as the turn ends', async ($, on) => {
  const files: Record<string, string> = { [TRANSCRIPT]: `${prompted('hi', NOW)}\n` }
  const { ui } = await startShowing([$, on], ['title'], files)
  expect((await after(ui, 'chat'))?.text).toBe('—')
  files[TRANSCRIPT] += `${JSON.stringify({ type: 'ai-title', aiTitle: 'Fix the login page' })}\n`
  await $.turn.complete(turn(1, 0, 0, 1))
  expect((await after(ui, 'chat'))?.text).toBe('Fix the login page')
  await ui.unmount()
})

test('the effort changes with the model unchanged', async ($, on) => {
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null } as never
  })
  const { ui } = await startShowing([$, on], ['effort'])
  for (const effort of ['medium', 'high']) {
    const stream = $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 1, effort } as never)
    for await (const _ of stream) {
      // drained
    }
    await stream.result
    expect((await after(ui, 'effort'))?.text).toBe(effort)
  }
  await ui.unmount()
})

// Prompts and tool calls

test('a prompt from the phone counts; one that was refused does not', async ($, on) => {
  on('prompt.submit', { text: 'refused' }, () => ({ drop: 'not now' }))
  const { ui } = await startShowing([$, on], ['prompts'])
  await $.prompt.submit({ text: 'from the phone', wait: false, origin: { kind: 'bridge' } } as never)
  expect(await before(ui, 'prompt')).toBe('1')
  await $.prompt.submit({ text: 'refused', wait: false, origin: { kind: 'composer' } } as never)
  expect(await before(ui, 'prompt')).toBe('1')
  await ui.unmount()
})

test('a failed edit counts as a tool call, but not as work done', async ($, on) => {
  const record = { filePath: '/work/a.ts', structuredPatch: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, lines: ['+x'] }] }
  const answers: object[] = [{ result: record, isError: true, text: 'failed' }, { result: record }]
  on('tool.call', () => answers.shift() as never)
  const { ui } = await startShowing([$, on], ['tools', 'edits'])
  const figures = async () => [await before(ui, (await textsOf(ui)).some(t => t.text === 'tool') ? 'tool' : 'tools'), (await textsOf(ui)).find(t => t.text.startsWith('+'))?.text]
  const edit = () => $.tool.call({ tool: 'Edit', file_path: '/work/a.ts', old_string: '', new_string: 'x' } as never)
  await edit()
  expect(await figures()).toEqual(['1', '+0'])
  await edit()
  expect(await figures()).toEqual(['2', '+1'])
  await ui.unmount()
})

// Another session in the same process

test('a resume into another folder: its name, its model, and git asked about that folder', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const now = { id: 's1', transcriptPath: '' }
  let model = 'claude-opus-5-5'
  usageIs(on, 21, 38, 12)
  storeHolds(on, ['title', 'model', 'branch'].map(id => ({ id, on: true })))
  sessionIs(on, () => now)
  on('session.model', () => ({ value: model }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('classic.SessionStart', () => ({}))
  on('classic.UserPromptSubmit', () => ({}))
  on('vcs.detect', (_, e) => ({ ...copy(e.path), branch: e.path === '/other' ? 'side' : 'main' }))
  on('vcs.status', () => ({ changes: [], unpublished: 0 }))
  await $.session.start(START)
  await $.classic.UserPromptSubmit({ prompt: 'hi', session_id: 's1', transcript_path: '', session_title: 'Main project' } as never)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  const shown = async () => [(await after(ui, 'chat'))?.text, (await after(ui, 'model'))?.text, (await after(ui, 'git'))?.text]
  expect(await shown()).toEqual(['Main project', 'Opus 5.5', 'main'])
  now.id = 's2'
  model = 'claude-sonnet-5'
  await $.classic.SessionStart({ source: 'resume', session_id: 's2', transcript_path: '', cwd: '/other', model, session_title: 'Side project' })
  await clock.advance(60_000)
  expect(await shown()).toEqual(['Side project', 'Sonnet 5', 'side'])
  await ui.unmount()
})

test('the mod failing on a prompt leaves the prompt as it was', async ($, on) => {
  let isBroken = false
  on('state.get', { key: 'running' }, (_, e, next) => (isBroken ? ({ value: { value: null, version: 1 } } as never) : next(e)))
  on('classic.UserPromptSubmit', () => ({ additionalContext: ['from a settings hook'] }))
  const { ui } = await startShowing([$, on], ['ctx'])
  isBroken = true
  expect(await $.classic.UserPromptSubmit({ prompt: 'hi', session_title: 'Fix the login page' } as never)).toEqual({ additionalContext: ['from a settings hook'] })
  isBroken = false
  await ui.unmount()
})

// Reading at the start

test('subagents’ files: one that can’t be read doesn’t lose the others; only .jsonl files are read', { options: { numbers: 'full' } }, async ($, on) => {
  const folder = TRANSCRIPT.replace(/\.jsonl$/, '/subagents')
  const reads: string[] = []
  on('fs.read', { path: /\/subagents\// }, (_, e, next) => {
    reads.push(e.path)
    return next(e)
  })
  on('fs.list', { path: folder }, () => ({
    value: ([['locked.jsonl', 'file'], ['agent-1.jsonl', 'file'], ['agent-1.meta.json', 'file'], ['old.jsonl', 'dir']] as const).map(([name, kind]) => ({
      name, kind, size: 1, mtimeMs: 0, isLink: false,
    })),
  }))
  const { ui } = await startShowing([$, on], ['tokens'], {
    [TRANSCRIPT]: said('m1', 100, 0, 0, 10),
    [`${folder}/agent-1.jsonl`]: said('m2', 20, 0, 0, 2),
    [`${folder}/agent-1.meta.json`]: '{"agentType":"Explore"}',
  }) // no locked.jsonl: reading it rejects
  expect(await shownTokens(ui)).toEqual(['120', '12'])
  expect([...new Set(reads)]).toEqual([`${folder}/locked.jsonl`, `${folder}/agent-1.jsonl`])
  await ui.unmount()
})

test('the saved layout can’t be read: the default bar, with the session’s figures', async ($, on) => {
  on('store.get', { key: 'layout' }, () => {
    throw new Error('locked')
  })
  const { ui } = await startShowing([$, on], [], { [TRANSCRIPT]: [prompted('hi', NOW - 60_000), said('m1', 1, 0, 0, 1, NOW - 20_000)].join('\n') })
  expect(await before(ui, 'prompt')).toBe('1')
  expect((await after(ui, 'last'))?.text).toBe('40s')
  await ui.unmount()
})

test('a session’s name is read from the end of a long transcript', async ($, on) => {
  const named = (aiTitle: string) => JSON.stringify({ type: 'ai-title', aiTitle })
  const { ui } = await startShowing([$, on], ['title'], {
    [TRANSCRIPT]: [named('First name'), ...Array<string>(300).fill(JSON.stringify({ type: 'system', text: 'x'.repeat(1000) })), named('Name now')].join('\n'),
  })
  expect((await after(ui, 'chat'))?.text).toBe('Name now')
  await ui.unmount()
})

// Git

test('in a subfolder, git’s changes are asked about the whole repository', async ($, on) => {
  const asked: string[] = []
  on('vcs.detect', () => copy('/work'))
  on('vcs.status', (_, e) => {
    asked.push(String(e.path))
    return { changes: [], unpublished: 0 }
  })
  const { ui } = await startShowing([$, on], ['branch'])
  await $.session.start({ ...START, cwd: '/work/app/src' })
  expect([...new Set(asked)]).toEqual(['/work'])
  await ui.unmount()
})

for (const [name, answer] of [
  ['git can’t tell the changes', () => ({ unknown: 'too many files' })],
  ['asking git for the changes fails', () => { throw new Error('timeout') }],
] as const) {
  test(`${name}: the branch still shows, without a *`, async ($, on) => {
    on('vcs.detect', () => copy('/work'))
    on('vcs.status', answer as never)
    const { ui } = await startShowing([$, on], ['branch'])
    expect((await after(ui, 'git'))?.text).toBe('main')
    expect(await ui.find({ type: 'Text', text: '*' })).toBeUndefined()
    await ui.unmount()
  })
}

test('git is not asked while the branch is off the bar; adding it asks at once', async ($, on) => {
  let calls = 0
  on('vcs.detect', () => {
    calls++
    return copy('/work')
  })
  on('vcs.status', () => ({ changes: [], unpublished: 0 }))
  const { ui, clock } = await startShowing([$, on], ['ctx'], undefined, undefined, { store: { layout: [{ id: 'ctx', on: true }, { id: 'branch', on: false }] } })
  await $.turn.complete(turn(1, 0, 0, 1))
  await clock.advance(60_000)
  expect(calls).toBe(0)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'add-branch' })
  expect((await after(ui, 'git'))?.text).toBe('main')
  await pane.unmount()
  await ui.unmount()
})

test('before git has answered, the branch keeps its place with a dash', async ($, on) => {
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  layoutIs(on, ['branch'])
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect((await after(ui, 'git'))?.text).toBe('—')
  await ui.unmount()
})

// The band and the pane

test('while Claude Code asks for feedback above the prompt, the bar stays out of the way', async ($, on) => {
  const { ui } = await startShowing([$, on], ['ctx'])
  expect(await ui.find({ type: 'Button', key: 'gear' })).toBeDefined()
  await ui.redraw({ ...BAND.props, hasSurvey: true })
  expect(await ui.find({ type: 'Button', key: 'gear' })).toBeUndefined()
  await ui.unmount()
})

test('two changes within 10 seconds: the second keeps its own 10 seconds of Undo', async ($, on) => {
  const { ui, clock } = await startShowing([$, on], [])
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'remove-pace' })
  await clock.advance(6_000)
  await pane.press({ key: 'remove-ctx' })
  await clock.advance(6_000) // 12 s after the first, 6 s after the second
  expect((await pane.find({ type: 'Box', key: 'undo-line' }))?.text).toContain('Removed Context window')
  await clock.advance(6_000)
  expect(await pane.find({ type: 'Box', key: 'undo-line' })).toBeUndefined()
  await pane.unmount()
  await ui.unmount()
})

// The sound

/** Presses “Play it” on `platform`; the programs run, and the toasts. */
const played = async ([$, on]: Parameters<TestBody>, platform: string, wslpath: object = {}) => {
  const runs: string[][] = []
  const toasts = toastsOf(on)
  on('session.info', () => ({ value: { transcriptPath: '', platform } }) as never)
  on('process.run', (_, e) => {
    const argv = [...(e as { argv: readonly string[] }).argv]
    runs.push(argv)
    return { value: { exitCode: 0, stdout: 'C:\\warning.wav\n', stderr: '', ...(argv[0] === 'wslpath' ? wslpath : {}) } } as never
  })
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'sound-play' })
  await pane.unmount()
  return { runs, toasts }
}

test('PowerShell starts without the person’s profile and waits for the sound to end', async ($, on) => {
  const { runs } = await played([$, on], 'windows')
  expect(runs.length).toBe(1)
  expect(runs[0]?.slice(1, -1)).toEqual(['-NoProfile', '-NonInteractive', '-Command'])
  expect(runs[0]?.at(-1)).toMatch(/\.PlaySync\(\)$/) // Play() returns at once, and the sound dies with the process
})

test('WSL can’t give the sound’s Windows path: trying it says why, and nothing is played', async ($, on) => {
  const { runs, toasts } = await played([$, on], 'wsl', { exitCode: 1, stdout: '', stderr: 'wslpath: no such file\n' })
  expect(runs.map(argv => argv[0])).toEqual(['wslpath'])
  expect(toasts.map(t => t.text)).toEqual(['The sound could not play: wslpath: no such file'])
})
