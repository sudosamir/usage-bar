import { expect, test } from 'claude-code/testing'

import { START, startShowing, textsOf, turn } from './kit'

// The git branch of the session's folder, with a yellow * while it has uncommitted changes.

/** The item's texts after its `git` mark. */
const branch = async (ui: Parameters<typeof textsOf>[0]) => {
  const texts = await textsOf(ui)
  const i = texts.findIndex(t => t.text === 'git')
  if (i < 0) return undefined
  const next = texts.slice(i + 1, i + 3)
  return next[1]?.text === '*' ? [next[0]?.text, next[1]] : [next[0]?.text]
}

const copy = (branch: string | null, revision = 'abc1234def567') => ({
  vcs: 'git',
  root: START.cwd,
  mainRoot: null,
  revision,
  branch,
  defaultBranch: 'main',
  remote: null,
})

test('the branch, and a * from the moment the folder has changes: after a turn, or within a minute', async ($, on) => {
  let changes: { path: string; state: 'modified' }[] = []
  const asked: string[] = []
  const { ui, clock } = await startShowing([$, on], ['branch'], undefined, () => {
    on('vcs.detect', (_, e) => {
      asked.push(e.path)
      return copy('feature/bar')
    })
    on('vcs.status', () => ({ changes, unpublished: 0 }))
  })
  expect(asked[0]).toBe(START.cwd) // the session's folder, absolute
  expect(await branch(ui)).toEqual(['feature/bar'])

  changes = [{ path: 'a.ts', state: 'modified' }]
  await $.turn.complete(turn(1, 0, 0, 1))
  expect(await branch(ui)).toEqual(['feature/bar', { text: '*', color: 'yellow' }])

  changes = []
  await clock.advance(60_000)
  expect(await branch(ui)).toEqual(['feature/bar'])
  await ui.unmount()
})

test('a detached head shows its short revision', async ($, on) => {
  const { ui } = await startShowing([$, on], ['branch'], undefined, () => {
    on('vcs.detect', () => copy(null))
    on('vcs.status', () => ({ changes: [], unpublished: 0 }))
  })
  expect(await branch(ui)).toEqual(['abc1234'])
  await ui.unmount()
})

test('outside a repository, or where git can’t be asked, the branch leaves the bar (the ⚙ pane still lists it)', async ($, on) => {
  const { ui } = await startShowing([$, on], ['branch', 'cost'], undefined, () => {
    on('vcs.detect', () => null)
  })
  expect(await branch(ui)).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'no repo' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'est.' })).toBeDefined() // the rest of the bar stays
  const pane = await $.ui.mount({
    plugin: 'usage-bar', component: 'Pane', requestId: 'usage-bar', surface: 'vscode',
    props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  expect(await pane.find({ type: 'Button', key: 'pick-branch' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'no repo' })).toBeDefined()
  await pane.unmount()
  await ui.unmount()
})
