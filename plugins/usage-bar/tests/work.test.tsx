import { expect, test } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'

import { TRANSCRIPT, startShowing, textsOf } from './kit'

// Work done: lines Claude added and removed with its edit tools and its shell commands, and the files, this session.

const patch = (lines: string[]) => (lines.length === 0 ? [] : [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines }])
/** An Edit's record (the tool's result, as the transcript and `tool.call` carry it). */
const edited = (filePath: string, lines: string[], extra: object = {}) => ({
  filePath,
  oldString: 'a',
  newString: 'b',
  originalFile: 'a',
  structuredPatch: patch(lines),
  userModified: false,
  replaceAll: false,
  ...extra,
})
/** A Write's record for a new file: no patch, the whole content added. */
const created = (filePath: string, content: string) => ({ type: 'create', filePath, content, structuredPatch: [], originalFile: null })
/** A shell command's record with the changes it made, as Claude Code 2.1.357 writes it (`bashEditDiff`). */
const ran = (files: Record<string, string[]>, extra: object = {}) => ({
  stdout: '',
  stderr: '',
  interrupted: false,
  bashEditDiff: {
    files: Object.entries(files).map(([filePath, lines]) => ({ filePath, hunks: patch(lines) })),
    moreFiles: 0,
    changedFiles: Object.keys(files),
    screened: false,
    ...extra,
  },
})
/** A tool result's row in a transcript. */
const resultRow = (record: object) =>
  JSON.stringify({ type: 'user', toolUseResult: record, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }] } })

/** What the item reads: `+7 −2 3 files`, with the colors of the first two. */
const work = async (ui: Pick<Mounted, 'findAll'>) => {
  const texts = await textsOf(ui)
  const i = texts.findIndex(t => t.text.startsWith('+'))
  return i < 0 ? undefined : texts.slice(i, i + 3)
}

test('a reopened session: its edits come from the transcripts, subagents’ included', async ($, on) => {
  const { ui } = await startShowing([$, on], ['edits'], {
    [TRANSCRIPT]: [
      resultRow(edited('/work/a.ts', [' kept', '-old', '+new', '+newer'])), // +2 −1
      resultRow(created('/work/b.ts', 'l1\nl2\nl3\n')), // +3
      resultRow(edited('/work/a.ts', ['+z'])), // +1, a file already counted
      resultRow(edited('/work/d.ts', ['+held'], { staged: true })), // held for review, not written
      resultRow({ type: 'text', file: { filePath: '/work/e.ts', content: 'read' } }), // a Read: no change
    ].join('\n'),
    [TRANSCRIPT.replace(/\.jsonl$/, '/subagents/agent-1.jsonl')]: resultRow({
      type: 'update',
      filePath: '/work/c.ts',
      content: 'b',
      originalFile: 'a',
      structuredPatch: patch(['-a', '+b']),
    }), // +1 −1
  })
  expect(await work(ui)).toEqual([
    { text: '+7', color: 'green' },
    { text: '−2', color: 'red' },
    { text: '3 files', color: undefined },
  ])
  await ui.unmount()
})

test('live: each edit adds its lines and its file once; other tools add nothing', async ($, on) => {
  const answers: object[] = [
    edited('/work/a.ts', ['-x', '+y', '+z']),
    { stdout: '+1 −1 a.ts', stderr: '', interrupted: false }, // a Bash call that prints a diff
    created('/work/n.ts', 'a\nb'),
    edited('/work/a.ts', ['-q']),
  ]
  const { ui } = await startShowing([$, on], ['edits'], undefined, () => {
    on('tool.call', () => ({ result: answers.shift() }) as never)
  })
  expect((await work(ui))?.map(t => t.text)).toEqual(['+0', '−0', '0 files'])

  await $.tool.call({ tool: 'Edit', input: { file_path: '/work/a.ts', old_string: 'x', new_string: 'y\nz' } } as never)
  expect((await work(ui))?.map(t => t.text)).toEqual(['+2', '−1', '1 file'])
  await $.tool.call({ tool: 'Bash', input: { command: 'git diff --stat' } } as never)
  await $.tool.call({ tool: 'Write', input: { file_path: '/work/n.ts', content: 'a\nb' } } as never)
  await $.tool.call({ tool: 'Edit', input: { file_path: '/work/a.ts', old_string: 'q', new_string: '' } } as never)
  expect((await work(ui))?.map(t => t.text)).toEqual(['+4', '−2', '2 files'])
  await ui.unmount()
})

test('shell commands’ changes count too: from the transcript, then live', async ($, on) => {
  const answers: object[] = [ran({ '/work/a.ts': ['-x', '+y'], '/work/c.ts': ['+n'] }), { stdout: 'M a.ts', stderr: '', interrupted: false }]
  const { ui } = await startShowing(
    [$, on],
    ['edits'],
    { [TRANSCRIPT]: [resultRow(ran({ '/work/a.ts': [' a', '-b', '+B', '+d'], '/work/b.ts': ['+new'] })), resultRow(edited('/work/a.ts', ['+z']))].join('\n') },
    () => {
      on('tool.call', () => ({ result: answers.shift() }) as never)
    },
  )
  expect((await work(ui))?.map(t => t.text)).toEqual(['+4', '−1', '2 files'])
  await $.tool.call({ tool: 'Bash', command: 'sed -i s/x/y/ a.ts' } as never)
  expect((await work(ui))?.map(t => t.text)).toEqual(['+6', '−2', '3 files'])
  await $.tool.call({ tool: 'Bash', command: 'git status --short' } as never)
  expect((await work(ui))?.map(t => t.text)).toEqual(['+6', '−2', '3 files'])
  await ui.unmount()
})

test('two commands at once both carry the changes of both: counted once, live and from the transcript', async ($, on) => {
  const both = () => ran({ '/work/a.ts': ['+p1'], '/work/h.ts': ['+p2'] }, { shared: true })
  const later = () => ran({ '/work/a.ts': ['+p3'] }, { shared: true })
  const answers = [later(), later()]
  const { ui } = await startShowing([$, on], ['edits'], { [TRANSCRIPT]: [resultRow(both()), resultRow(both())].join('\n') }, () => {
    on('tool.call', () => ({ result: answers.shift() }) as never)
  })
  expect((await work(ui))?.map(t => t.text)).toEqual(['+2', '−0', '2 files'])
  await Promise.all([1, 2].map(n => $.tool.call({ tool: 'Bash', command: `echo ${n}` } as never)))
  expect((await work(ui))?.map(t => t.text)).toEqual(['+3', '−0', '2 files'])
  await ui.unmount()
})

test('the same change made twice, one command after the other, counts twice', async ($, on) => {
  const same = () => resultRow(ran({ '/work/a.ts': ['+x'] }))
  const { ui } = await startShowing([$, on], ['edits'], { [TRANSCRIPT]: [same(), same()].join('\n') })
  expect((await work(ui))?.map(t => t.text)).toEqual(['+2', '−0', '1 file'])
  await ui.unmount()
})

test('a command that changed more files than it shows: the rest count by their numbers, or as files alone', async ($, on) => {
  const record = ran({ '/work/a.ts': ['+x'] }, {
    moreFiles: 2,
    changedFiles: ['/work/a.ts', '/work/b.ts', '/work/c.ts'],
    changedLines: [{ added: 1, removed: 0 }, { added: 40, removed: 7 }, null],
  })
  const { ui } = await startShowing([$, on], ['edits'], { [TRANSCRIPT]: resultRow(record) })
  expect((await work(ui))?.map(t => t.text)).toEqual(['+41', '−7', '3 files'])
  await ui.unmount()
})
