import { expect, test } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'

import { TRANSCRIPT, startShowing, textsOf } from './kit'

// Work done: lines Claude added and removed with its edit tools, and the files it edited, this session.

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
