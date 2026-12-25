import { expect, mock, test } from 'claude-code/testing'

import { BAND, gitIs, headOf, NOW, START, startShowing, textsOf, turn, usageIs } from './kit'

// The git branch of the session's folder, and after it what `git status` says, in Starship's symbols (`main !?⇡`). Where
// `git status` can't be run: a yellow * while there are uncommitted changes.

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

test('git status can’t be run: the branch, and a * from the moment the folder has changes: after a turn, or within a minute', async ($, on) => {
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

// The symbols. The lines are what git 2.43 printed for these cases, the hashes shortened.

const HASHES = 'e8823e1766638e70 e8823e1766638e70'
/** A changed file's line: `xy` is its change in the index, then in the folder. */
const file = (xy: string, name = 'a.ts') => `1 ${xy} N... 100644 100644 100644 ${HASHES} ${name}\n`
const RENAMED = `2 R. N... 100644 100644 100644 ${HASHES} R100 moved.ts\told.ts\n`
const CONFLICT = 'u UU N... 100644 100644 100644 100644 e8823e1766638e70 ba2906d0666cf726 2299c37978265a95 a.ts\n'
const EVERYTHING =
  headOf('+1 -1') + '# stash 2\n' + CONFLICT + file('.M') + file('MM', 'b.ts') + file('.D', 'c.ts') + file('D.', 'e.ts') + RENAMED +
  file('A.', 'new2.ts') + file('.T', 'with space.ts') + '? new.ts\n? "odd\\nname"\n'

/** The symbols after the branch, as one text, and each one's color. */
const marks = async (ui: Parameters<typeof textsOf>[0], label = 'main') => {
  const texts = await textsOf(ui)
  const after = texts.slice(texts.findIndex(t => t.text === label) + 1)
  const end = after.findIndex(t => !/^[=✘»!+?⇡⇣⇕*]$/.test(t.text))
  const found = end < 0 ? after : after.slice(0, end)
  return [found.map(t => t.text).join(''), found.map(t => t.color)]
}

for (const [name, status, symbols, colors] of [
  ['clean and pushed: the branch alone', headOf(), '', []],
  ['a changed file', headOf() + file('.M'), '!', ['yellow']],
  ['a new file', headOf() + '? new.ts\n', '?', ['yellow']],
  ['a staged file', headOf() + file('M.'), '+', ['green']],
  ['a new file, staged', headOf() + file('A.'), '+', ['green']],
  ['a file staged and changed again: both', headOf() + file('MM'), '!+', ['yellow', 'green']],
  ['a file that became a link', headOf() + file('.T'), '!', ['yellow']],
  ['a deleted file', headOf() + file('.D'), '✘', ['red']],
  ['a deleted file, staged: not a + as well', headOf() + file('D.'), '✘', ['red']],
  ['a renamed file', headOf() + RENAMED, '»', ['yellow']],
  ['a conflict', headOf() + CONFLICT, '=', ['red']],
  ['commits to push', headOf('+2 -0'), '⇡', ['cyan']],
  ['commits to pull', headOf('+0 -1'), '⇣', ['cyan']],
  ['commits to push and to pull', headOf('+12 -10'), '⇕', ['cyan']],
  ['a stash: in the details only', headOf() + '# stash 1\n', '', []],
  ['no upstream', '# branch.oid 9b22e8d0\n# branch.head main\n? new.ts\n', '?', ['yellow']],
  ['an upstream that is gone', '# branch.oid 9b22e8d0\n# branch.head main\n# branch.upstream origin/main\n', '', []],
  ['everything at once, in Starship’s order', EVERYTHING, '=✘»!+?⇕', ['red', 'red', 'yellow', 'yellow', 'green', 'yellow', 'cyan']],
] as const) {
  test(`symbols: ${name}`, async ($, on) => {
    // `$.vcs.status` tells of the changes as well: no * beside the symbols.
    const changes = /\n[12u?] /.test(status) ? [{ path: 'a.ts', state: 'modified' }] : []
    const { ui } = await startShowing([$, on], ['branch'], undefined, () => void gitIs(on, status, 'main', changes))
    expect(await marks(ui)).toEqual([symbols, colors])
    await ui.unmount()
  })
}

test('new files whose names look like git’s own lines are new files, nothing more', async ($, on) => {
  const status = '# branch.oid 9b22e8d0\n# branch.head main\n? u UU\n? # branch.upstream origin/x\n? # stash 3\n'
  const { ui } = await startShowing([$, on], ['branch'], undefined, () => void gitIs(on, status))
  expect(await marks(ui)).toEqual(['?', ['yellow']])
  await ui.press({ key: 'item-branch' })
  expect(await ui.find({ type: 'Text', text: 'Branch main. It has no upstream branch' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Not committed: 3 new files.' })).toBeDefined()
  await ui.unmount()
})

test('symbols: they follow the folder after a turn and within a minute', async ($, on) => {
  let git = {} as ReturnType<typeof gitIs>
  const { ui, clock } = await startShowing([$, on], ['branch'], undefined, () => void (git = gitIs(on, headOf())))
  git.status = headOf() + file('.M')
  await $.turn.complete(turn(1, 0, 0, 1))
  await clock.advance(0)
  expect((await marks(ui))[0]).toBe('!')
  git.status = headOf('+1 -0')
  await clock.advance(60_000)
  expect((await marks(ui))[0]).toBe('⇡')
  await ui.unmount()
})

test('git status is run in the repository’s folder, without taking git’s lock', async ($, on) => {
  let git = {} as ReturnType<typeof gitIs>
  const { ui } = await startShowing([$, on], ['branch'], undefined, () => void (git = gitIs(on, headOf())))
  expect(git.ran).toEqual([{ argv: ['git', '--no-optional-locks', 'status', '--porcelain=v2', '--branch', '--show-stash'], cwd: '/work' }])
  await ui.unmount()
})

test('git status is not run in a folder Claude Code doesn’t trust, nor for another version control system', async ($, on) => {
  let ran = 0
  let system = 'git'
  let status: object = { unknown: 'not the trusted workspace' }
  const { ui, clock } = await startShowing([$, on], ['branch'], undefined, () => {
    on('vcs.detect', () => ({ ...copy('main'), vcs: system }))
    on('vcs.status', () => status as never)
    on('process.run', () => {
      ran++
      return { value: { exitCode: 0, stdout: headOf() + file('.M'), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
  })
  expect(await branch(ui)).toEqual(['main'])
  system = 'acme'
  status = { changes: [{ path: 'a.ts', state: 'modified' }], unpublished: 0 }
  await $.turn.complete(turn(1, 0, 0, 1))
  await clock.advance(0)
  expect(await branch(ui)).toEqual(['main', { text: '*', color: 'yellow' }])
  expect(ran).toBe(0)
  await ui.unmount()
})

test('git status ends with an error: the * as before', async ($, on) => {
  const { ui } = await startShowing([$, on], ['branch'], undefined, () => {
    gitIs(on, headOf() + '? new.ts\n', 'main', [{ path: 'new.ts', state: 'untracked' }]).exitCode = 128
  })
  expect(await marks(ui)).toEqual(['*', ['yellow']])
  await ui.unmount()
})

test('a git state kept by the version before, without the symbols’ figures: the bar draws, with a dash until git answers', async ($, on) => {
  mock.clock(on, { now: NOW })
  usageIs(on, 21, 38, 12)
  const kept: Record<string, unknown> = {
    layout: ['ctx', 'branch'].map(id => ({ id, on: true })),
    repo: { known: true, isRepo: true, label: 'main', dirty: true },
  }
  on('state.get', (_, e, next) => {
    const { key } = e as { key: string }
    return key in kept ? ({ value: { value: kept[key], version: 1 } } as never) : next(e)
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  expect(await branch(ui)).toEqual(['—'])
  await ui.unmount()
})

for (const surface of ['desktop', 'mobile', 'terminal'] as const) {
  test(`symbols: drawn in the ${surface} app too, a space after the branch`, { options: { terminal: true } }, async ($, on) => {
    const { ui } = await startShowing([$, on], ['branch'], undefined, () => void gitIs(on, headOf('+1 -0') + file('.M') + '? new.ts\n'))
    await ui.unmount()
    const app = await $.ui.mount({ ...BAND, surface })
    expect(await marks(app)).toEqual(['!?⇡', ['yellow', 'yellow', 'cyan']])
    const item = await app.find({ type: 'Box', key: 'branch' })
    const kinds = (item?.children ?? []).map(child => (typeof child === 'object' && child !== null && 'type' in child ? child.type : 'text'))
    expect(kinds.slice(-5)).toEqual(['Text', 'Box', 'Text', 'Text', 'Text']) // main, the space, ! ? ⇡
    await app.unmount()
  })
}

// A click on the item: the same in words, with the numbers.

for (const [name, status, branchName, lines] of [
  ['clean and pushed', headOf(), 'main', ['Branch main, compared with origin/main.', 'Nothing uncommitted.', 'Nothing to push, and nothing to pull as of the last git fetch.']],
  [
    'changes, commits and a stash', headOf('+2 -0') + '# stash 1\n' + file('.M') + file('.M', 'b.ts') + file('.M', 'c.ts') + '? d.ts\n? e.ts\n', 'main',
    ['Branch main, compared with origin/main.', 'Not committed: 3 changed files, 2 new files.', '2 commits to push. 1 stash.'],
  ],
  [
    'one of each', headOf('+0 -1') + CONFLICT + file('.D') + RENAMED + file('.M') + file('M.') + '? d.ts\n', 'main',
    [
      'Branch main, compared with origin/main.',
      'Not committed: 1 file in conflict, 1 deleted file, 1 renamed file, 1 changed file, 1 staged file, 1 new file.',
      '1 commit to pull, as of the last git fetch.',
    ],
  ],
  [
    'everything', EVERYTHING, 'main',
    [
      'Branch main, compared with origin/main.',
      'Not committed: 1 file in conflict, 2 deleted files, 1 renamed file, 3 changed files, 2 staged files, 2 new files.',
      '1 commit to push, 1 commit to pull, as of the last git fetch. 2 stashes.',
    ],
  ],
  [
    'no upstream', '# branch.oid 9b22e8d0\n# branch.head side\n# stash 1\n', 'side',
    ['Branch side. It has no upstream branch, so git can’t tell what is left to push.', 'Nothing uncommitted.', '1 stash.'],
  ],
  [
    'an upstream that is gone', '# branch.oid 9b22e8d0\n# branch.head gone\n# branch.upstream origin/gone\n', 'gone',
    ['Branch gone. Its upstream origin/gone is not in this repository, so git can’t tell what is left to push.', 'Nothing uncommitted.'],
  ],
  [
    'a detached head', '# branch.oid abc1234def567\n# branch.head (detached)\n? a.ts\n', null,
    ['Not on a branch, at commit abc1234.', 'Not committed: 1 new file.'],
  ],
] as const) {
  test(`details: ${name}`, async ($, on) => {
    const { ui } = await startShowing([$, on], ['branch'], undefined, () => void gitIs(on, status, branchName))
    await ui.press({ key: 'item-branch' })
    const box = await ui.find({ type: 'Box', key: 'details' })
    const said = (await ui.findAll({ type: 'Text' })).map(t => t.text).filter(text => / .*[.]$/.test(text))
    expect(box).toBeDefined()
    expect(said).toEqual([...lines])
    await ui.unmount()
  })
}

test('details: git status can’t be run: whether anything is uncommitted, as before', async ($, on) => {
  const { ui } = await startShowing([$, on], ['branch'], undefined, () => void gitIs(on, undefined, 'main', [{ path: 'a.ts', state: 'modified' }]))
  await ui.press({ key: 'item-branch' })
  expect(await ui.find({ type: 'Text', text: 'Branch main, with uncommitted changes.' })).toBeDefined()
  await ui.unmount()
})

test('details: an upstream’s name with a control character is drawn', async ($, on) => {
  const { ui } = await startShowing([$, on], ['branch'], undefined, () => void gitIs(on, headOf().replace('origin/main', 'ori\u001bgin/main')))
  await ui.press({ key: 'item-branch' })
  expect(await ui.find({ type: 'Text', text: 'Branch main, compared with ori gin/main.' })).toBeDefined()
  await ui.unmount()
})

test('the ⚙ pane says what each symbol means', async ($, on) => {
  const { ui } = await startShowing([$, on], ['branch'], undefined, () => void gitIs(on, headOf()))
  const pane = await $.ui.mount({
    plugin: 'usage-bar', component: 'Pane', requestId: 'usage-bar', surface: 'vscode',
    props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  await pane.press({ key: 'pick-branch' })
  const said = (await pane.findAll({ type: 'Text' })).map(t => t.text).find(text => text.startsWith('The git branch')) ?? ''
  for (const meaning of ['! changed', '? new', '+ staged', '» renamed', '✘ deleted', '= in conflict', '⇡ commits to push', '⇣ to pull', '⇕ both']) {
    expect(said).toContain(meaning)
  }
  await pane.unmount()
  await ui.unmount()
})
