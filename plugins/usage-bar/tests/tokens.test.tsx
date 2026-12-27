import { expect, mock, test } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'

import { asked, BAND, CLASSIC_LAYOUT, filesAre, NOW, said, sessionIs, shownTokens, startShowing, storeHolds, textsOf, TRANSCRIPT, turn, usageIs } from './kit'

// The ↑/↓ totals are the session's, not only what happened since the mod
// loaded: when the mod loads, and when a session starts (a resume, a /clear),
// they are read from the transcript files, the main one and each subagent's.

const DIR = '/home/u/.claude/projects/-work'
/** A transcript's text: one row per line. */
const lines = (...rows: string[]) => `${rows.join('\n')}\n`

const START = { cwd: '/work', surface: 'vscode', isInteractive: true } as const

test('a resumed session shows its whole transcript: subagents included, each message once', { options: { numbers: 'full' } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  storeHolds(on, CLASSIC_LAYOUT)
  usageIs(on, 21, 38, 12)
  sessionIs(on, () => ({ id: 's1', transcriptPath: `${DIR}/s1.jsonl` }))
  filesAre(on, {
    // A message is written as one row per content block, each with the same usage.
    [`${DIR}/s1.jsonl`]: [
      asked('hi'),
      said('msg_1', 1, 100_000, 3_000, 1_000),
      said('msg_1', 1, 100_000, 3_000, 1_000),
      asked('more'),
      said('msg_2', 2, 14_000, 0, 500), // the last row, with no newline after it
    ].join('\n'),
    [`${DIR}/s1/subagents/agent-a1.jsonl`]: `${said('msg_3', 4_000, 10_000, 0, 392)}\n`,
    [`${DIR}/s1/subagents/agent-a1.meta.json`]: '{"agentType":"Explore"}',
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: 'ok' }))

  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  // 103,001 + 14,002 + 14,000 in; 1,000 + 500 + 392 out.
  expect(await shownTokens(ui)).toEqual(['131,003', '1,892'])

  // Turns after that add on top.
  await $.turn.complete(turn(1_000, 0, 0, 8))
  expect(await shownTokens(ui)).toEqual(['132,003', '1,900'])
  await ui.unmount()
})

test('a hot reload or a compaction keeps the totals; a cleared conversation counts its own transcript', { options: { numbers: 'full' } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  storeHolds(on, CLASSIC_LAYOUT)
  usageIs(on, 21, 38, 12)
  let now = { id: 's1', transcriptPath: `${DIR}/s1.jsonl` }
  sessionIs(on, () => now)
  const reads = filesAre(on, {
    [`${DIR}/s1.jsonl`]: `${said('msg_1', 1, 100_000, 3_000, 1_000)}\n`,
    [`${DIR}/s2.jsonl`]: `${said('msg_9', 7, 0, 0, 3)}\n`,
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: 'ok' }))
  on('classic.SessionStart', () => ({})) // no settings hooks configured

  await $.session.start(START)
  await $.turn.complete(turn(1_000, 0, 0, 8))

  // A reload runs session.start again; $.state kept the totals, turn included.
  const readsBefore = reads.length
  await $.session.start(START)
  expect(reads.length).toBe(readsBefore)
  // A compaction starts the same session again.
  await $.classic.SessionStart({ source: 'compact', session_id: 's1', transcript_path: now.transcriptPath })
  expect(reads.length).toBe(readsBefore)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await shownTokens(ui)).toEqual(['104,001', '1,008'])

  // /clear starts a new session: its totals are its own transcript's.
  now = { id: 's2', transcriptPath: `${DIR}/s2.jsonl` }
  await $.classic.SessionStart({ source: 'clear', session_id: now.id, transcript_path: now.transcriptPath })
  expect(await shownTokens(ui)).toEqual(['7', '3'])
  await ui.unmount()
})

test('totals an earlier version counted from load are replaced by the transcript’s', { options: { numbers: 'full' } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  storeHolds(on, CLASSIC_LAYOUT)
  usageIs(on, 21, 38, 12)
  sessionIs(on, () => ({ id: 's1', transcriptPath: `${DIR}/s1.jsonl` }))
  filesAre(on, { [`${DIR}/s1.jsonl`]: `${said('msg_1', 1, 100_000, 3_000, 1_000)}\n` })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  // v0.1.0 kept { input, output } under the same key; a reload leaves it there.
  let isServed = false
  on('state.get', (_, e, next) => {
    if (e.key !== 'tokens' || isServed) return next(e)
    isServed = true
    return { value: { value: { input: 5, output: 1 }, version: 1 } }
  })

  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await shownTokens(ui)).toEqual(['103,001', '1,000'])
  await ui.unmount()
})

test('a tally v0.2 kept, without prompts or working time, is read again from the transcript', { options: { numbers: 'full' } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  storeHolds(on, CLASSIC_LAYOUT)
  usageIs(on, 21, 38, 12)
  sessionIs(on, () => ({ id: 's1', transcriptPath: `${DIR}/s1.jsonl` }))
  filesAre(on, { [`${DIR}/s1.jsonl`]: `${said('msg_1', 1, 100_000, 3_000, 1_000)}\n` })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  // v0.2 kept { session, input, output } under the tag `tokens-2`, for this very session.
  let isServed = false
  on('state.get', (_, e, next) => {
    if (e.key !== 'tokens' || isServed) return next(e)
    isServed = true
    return { value: { value: { shape: 'tokens-2', value: { session: 's1', input: 5, output: 1 } }, version: 1 } }
  })

  await $.session.start(START)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await shownTokens(ui)).toEqual(['103,001', '1,000'])
  await ui.unmount()
})

test('a long transcript is read in pieces, a row cut between two pieces counted once', { options: { numbers: 'full' } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  storeHolds(on, CLASSIC_LAYOUT)
  usageIs(on, 21, 38, 12)
  sessionIs(on, () => ({ id: 's1', transcriptPath: `${DIR}/s1.jsonl` }))
  const PIECE = 3 * 1024 * 1024 // as the mod reads them
  // Prompts up to 50 bytes before a piece’s end, so the next row straddles it.
  const line = `${asked('x'.repeat(1_000))}\n`
  let text = ''
  while (text.length + 2 * line.length < PIECE - 50) text += line
  text += `${asked('y'.repeat(PIECE - 50 - text.length - asked('').length - 1))}\n`
  expect(text.length).toBe(PIECE - 50)
  text += `${said('msg_cut', 1, 2, 3, 4)}\n${said('msg_after', 10, 20, 30, 40)}\n`
  const reads = filesAre(on, { [`${DIR}/s1.jsonl`]: text }) // no subagents folder at all
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start(START)
  expect(reads.length).toBeGreaterThan(1)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await shownTokens(ui)).toEqual(['66', '44'])
  await ui.unmount()
})

test('no transcript yet (a new session) or none on this machine: turns still add up from 0', { options: { numbers: 'full' } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  storeHolds(on, CLASSIC_LAYOUT)
  usageIs(on, 21, 38, 12)
  let now = { id: 's1', transcriptPath: `${DIR}/s1.jsonl` } // not written before the first message
  sessionIs(on, () => now)
  filesAre(on, {})
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('classic.SessionStart', () => ({}))
  on('turn.complete', () => ({ text: 'ok' }))

  await $.session.start(START)
  await $.turn.complete(turn(10, 200, 30, 4))
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await shownTokens(ui)).toEqual(['240', '4'])

  now = { id: 's2', transcriptPath: '' }
  await $.classic.SessionStart({ source: 'clear', session_id: now.id, transcript_path: now.transcriptPath })
  await $.turn.complete(turn(1, 2, 3, 5))
  expect(await shownTokens(ui)).toEqual(['6', '5'])
  await ui.unmount()
})

// A click on the tokens tells the new ones from those Claude read again from its cache: most of ↑ in a long chat.

/** What a click on the tokens says, line by line. */
const split = async (ui: Pick<Mounted, 'press' | 'findAll'>): Promise<string> => {
  const before = (await textsOf(ui)).map(t => t.text)
  await ui.press({ key: 'item-tokens' })
  const after = (await textsOf(ui)).map(t => t.text).filter(text => !before.includes(text))
  await ui.press({ key: 'item-tokens' })
  return after.join('\n')
}

test('a click on the tokens says how many were new and how many cached: the transcript’s, subagents’ and live ones', async ($, on) => {
  const { ui } = await startShowing([$, on], ['tokens'], {
    [TRANSCRIPT]: [
      asked('hi'),
      said('msg_1', 1, 100_000, 3_000, 1_000),
      said('msg_1', 1, 100_000, 3_000, 1_000), // the same message, a row per content block
      said('msg_2', 2, 14_000, 0, 500),
    ].join('\n'),
    [TRANSCRIPT.replace('.jsonl', '/subagents/agent-a1.jsonl')]: `${said('msg_3', 4_000, 10_000, 0, 392)}\n`,
  })
  // New is what the cache didn't hold: 1 + 3,000 written to it, 2, 4,000. Cached: 100,000 + 14,000 + 10,000.
  expect(await split(ui)).toBe(
    'This session: 131,003 tokens in, 1,892 out, subagents included.\n' +
      'In: 7,003 new + 124,000 cached (95%). Cached is the chat so far: Claude reads it again on every call, at a much lower price.',
  )
  await $.turn.complete(turn(10, 50_000, 990, 8))
  await $.turn.complete(turn(5, 1_000, 0, 2, 'a2'))
  expect(await split(ui)).toMatch(/183,008 tokens in, 1,902 out.*\nIn: 8,008 new \+ 175,000 cached \(96%\)\./)
  expect(await shownTokens(ui)).toEqual(['183k', '1.9k']) // the bar keeps one figure: all that came in
  await ui.unmount()
})

test('a message whose rows grow counts its cached tokens once, at their most', async ($, on) => {
  const { ui } = await startShowing([$, on], ['tokens'], { [TRANSCRIPT]: lines(said('m1', 10, 100, 0, 1), said('m1', 10, 900, 90, 5), said('m1', 10, 900, 90, 5)) })
  expect(await split(ui)).toMatch(/^This session: 1,000 tokens in, 5 out.*\nIn: 100 new \+ 900 cached \(90%\)\./)
  await ui.unmount()
})

test('the cached share is 100% or 0% only when it is all or nothing', async ($, on) => {
  const { ui } = await startShowing([$, on], ['tokens'])
  expect(await split(ui)).toBe('This session: 0 tokens in, 0 out, subagents included.') // nothing to split yet
  await $.turn.complete(turn(0, 0, 500, 1))
  expect(await split(ui)).toMatch(/In: 500 new \+ 0 cached \(0%\)\./)
  await $.turn.complete(turn(0, 1, 0, 1))
  expect(await split(ui)).toMatch(/In: 500 new \+ 1 cached \(1%\)\./)
  await $.turn.complete(turn(0, 9_999_999, 0, 1))
  expect(await split(ui)).toMatch(/In: 500 new \+ 10,000,000 cached \(99%\)\./)
  await ui.unmount()
})

test('all of it cached is 100%', async ($, on) => {
  const { ui } = await startShowing([$, on], ['tokens'])
  await $.turn.complete(turn(0, 700, 0, 1))
  expect(await split(ui)).toMatch(/In: 0 new \+ 700 cached \(100%\)\./)
  await ui.unmount()
})

test('a tally 0.12.0 kept, without the cached tokens, is read again from the transcript', async ($, on) => {
  let isServed = false
  const { ui } = await startShowing([$, on], ['tokens'], { [TRANSCRIPT]: lines(said('m1', 100, 900, 0, 7)) }, () => {
    on('state.get', (_, e, next) => {
      if (e.key !== 'tokens' || isServed) return next(e)
      isServed = true
      const value = { session: 's1', input: 5, output: 1, prompts: 0, workedMs: 0, lastTurnMs: null, added: 0, removed: 0, files: [], tools: {} }
      return { value: { value: { shape: 'tally-8', value }, version: 1 } } as never
    })
  })
  expect(isServed).toBe(true)
  expect(await split(ui)).toMatch(/1,000 tokens in, 7 out.*\nIn: 100 new \+ 900 cached \(90%\)\./)
  await ui.unmount()
})

test('the ⚙ pane says where the split is, and when the whole chat is new again', async ($, on) => {
  const { ui } = await startShowing([$, on], ['tokens'])
  const pane = await $.ui.mount({ plugin: 'usage-bar', component: 'Pane', requestId: 'usage-bar', surface: 'vscode', props: { title: 'usage-bar', isFocused: true, bodyColumns: 77, placement: 'inline', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as never)
  await pane.press({ key: 'pick-tokens' })
  expect((await textsOf(pane)).map(t => t.text).join(' ')).toMatch(/Click it on the bar to see how much of ↑ was new\. After a long break the whole conversation is\./)
  await pane.unmount()
  await ui.unmount()
})
