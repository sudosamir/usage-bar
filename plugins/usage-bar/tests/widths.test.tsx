import { expect, test } from 'claude-code/testing'

import { ALL_ITEMS, BAND, IN_2H_14M, IN_3D_4H, gitIs, headOf, startShowing } from './kit'

// Whether a row really fits: each drawn row is measured here with VS Code's own font on Windows (Segoe UI), in the
// width of `0`, as `bodyColumns` counts. Checked against two screen recordings of 2026-12-25, where the ⚙ and
// “0 files” had dropped to a row of their own.

/** Characters by width, the wider of regular and semibold. */
const FONT: readonly (readonly [number, string])[] = [
  [0.45, '.,:'], [0.5, 'ijl '], [0.55, 'I'], [0.65, 'ft'], [0.7, 'r'], [0.75, 'J/'], [0.8, 's*'], [0.85, 'cz'], [0.9, 'L↑↓'], [0.95, 'akvxyEF'], [1, 'eST17'],
  [1.05, 'Y02345689$'], [1.1, 'bdghnopquBPZ'], [1.15, 'CKRX'], [1.2, 'V│'], [1.25, 'A'], [1.3, 'GU+−'], [1.35, 'DH'], [1.4, 'wNOQ'], [1.55, '%'], [1.6, '↻⚙'],
  [1.65, 'm'], [1.7, 'M'], [1.8, 'W'], [1.85, '—'], [0.95, '–'], [0.45, ';’'], [0.75, '-'],
  // The git symbols, measured in Edge on Windows (Segoe UI and the font it falls back to).
  [0.56, '!'], [0.83, '?'], [1, '»⇡⇣'], [1.3, '=⇕'], [1.55, '✘'],
  [1.3, '<>'], // of the budget's `<1%/day`, the pace's `<1m` and a limit's `>99%`
]
const PIXELS = 7 // of one cell: `0` at 13 px
const BESIDE = 0.55 // what VS Code adds after a clickable word, and before one that follows a figure

type Node = string | { type: string; key?: string; props?: Record<string, unknown>; children?: unknown }
const childrenOf = (node: Exclude<Node, string>): Node[] => {
  const all = node.children ?? node.props?.children ?? []
  return (Array.isArray(all) ? all.flat(9) : [all]).filter(child => child !== null && child !== undefined && child !== false) as Node[]
}
const textWidth = (text: string): number =>
  [...text].reduce((sum, char) => {
    const known = FONT.find(([, chars]) => chars.includes(char))
    if (known === undefined) throw new Error(`no width for “${char}”`)
    return sum + known[0]
  }, 0)
const isButton = (node: Node): boolean => typeof node !== 'string' && node.type === 'Button'
const widthOf = (node: Node): number => {
  if (typeof node === 'string') return textWidth(node)
  const { type, props = {} } = node
  if (type === 'Svg') return Number(props.width) / PIXELS
  if (type === 'Box' && typeof props.width === 'number') return props.width
  const children = childrenOf(node)
  if (type === 'Button' && children.length === 0) return textWidth(String(props.label ?? '')) + BESIDE
  const gaps = Math.max(0, children.length - 1) * Number(props.columnGap ?? 0)
  const beside = Number(props.columnGap ?? 0) > 0 ? 0 : children.reduce((sum: number, child, i) => sum + (isButton(child) ? (i > 0 ? 2 : 1) * BESIDE : 0), 0)
  return gaps + beside + children.reduce((sum: number, child) => sum + widthOf(child), 0)
}
const rowsOf = (node: Node): Node[] => {
  if (typeof node === 'string') return []
  return /^row(-\d+)?$/.test(String(node.key ?? node.props?.key ?? '')) ? [node] : childrenOf(node).flatMap(rowsOf)
}

const DEFAULT = ['five', 'fiveReset', 'pace', 'ctx', 'cost', 'last', 'prompts', 'branch']
const DEV = ['ctx', 'branch', 'edits', 'tools', 'agents', 'mcp', 'last', 'cost']
for (const [name, items] of [['the default bar', DEFAULT], ['the Dev mode preset', DEV], ['the Everything preset', ALL_ITEMS]] as const) {
  test(`${name}: every row fits in VS Code, at every width of the panel`, { timeoutMs: 30_000 }, async ($, on) => {
    const { ui } = await startShowing([$, on], items)
    const tooWide: string[] = []
    let spare = Infinity // the least room left in a row drawn in full, on one line: what the estimate has too much
    for (let bodyColumns = 170; bodyColumns >= 40; bodyColumns--) {
      await ui.redraw({ ...BAND.props, bodyColumns })
      const rows = rowsOf((await ui.drawn()) as Node)
      expect(rows.length).toBeGreaterThan(0)
      rows.forEach((row, i) => {
        const width = widthOf(row)
        if (rows.length === 1) spare = Math.min(spare, bodyColumns - width)
        if (width > bodyColumns) tooWide.push(`${bodyColumns}: row ${i + 1} takes ${width.toFixed(1)}`)
      })
    }
    expect(tooWide).toEqual([])
    // Not too careful either: details would go, and rows split, before they have to.
    if (items !== ALL_ITEMS) expect(spare).toBeLessThan(5)
    await ui.unmount()
  })
}

// Every symbol git has, one after the other: more than any real repository shows.
const EVERY_SYMBOL =
  headOf('+1 -1') + ['u UU', '1 .D', '2 R.', '1 .M', '1 M.'].map(start => `${start} N... 100644 100644 100644 e8823e17 e8823e17 a.ts\n`).join('') + '? new.ts\n'
for (const [name, status, most] of [['a few git symbols', headOf('+1 -0') + '1 .M N... 1 1 1 e e a.ts\n? b.ts\n', 5], ['every git symbol', EVERY_SYMBOL, 5.5]] as const) {
  test(`the default bar with ${name}: every row fits in VS Code, at every width of the panel`, { timeoutMs: 30_000 }, async ($, on) => {
    const { ui } = await startShowing([$, on], DEFAULT, undefined, () => void gitIs(on, status))
    const tooWide: string[] = []
    let spare = Infinity
    for (let bodyColumns = 170; bodyColumns >= 40; bodyColumns--) {
      await ui.redraw({ ...BAND.props, bodyColumns })
      const rows = rowsOf((await ui.drawn()) as Node)
      rows.forEach((row, i) => {
        const width = widthOf(row)
        if (rows.length === 1) spare = Math.min(spare, bodyColumns - width)
        if (width > bodyColumns) tooWide.push(`${bodyColumns}: row ${i + 1} takes ${width.toFixed(1)}`)
      })
    }
    expect(tooWide).toEqual([])
    expect(spare).toBeLessThan(most)
    await ui.unmount()
  })
}

// The Limits preset with each form the budget takes: `27%/day`, `<1%/day`, `limit reached`, `—`.
for (const [form, seven] of [['27%/day', 12], ['<1%/day', 97], ['reached', 100], ['—', undefined]] as const) {
  test(`the Limits preset, the budget at ${form}: every row fits in VS Code, at every width of the panel`, { timeoutMs: 30_000 }, async ($, on) => {
    const { ui } = await startShowing([$, on], ['five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'budget'], undefined, undefined, {
      usage: { rateLimits: [{ kind: 'five_hour', percentUsed: 38, resetsAt: IN_2H_14M }, ...(seven === undefined ? [] : [{ kind: 'seven_day', percentUsed: seven, resetsAt: IN_3D_4H }])] },
    })
    expect((await ui.find({ type: 'Box', key: 'budget' }))?.text).toMatch(form)
    const tooWide: string[] = []
    let spare = Infinity
    for (let bodyColumns = 170; bodyColumns >= 40; bodyColumns--) {
      await ui.redraw({ ...BAND.props, bodyColumns })
      const rows = rowsOf((await ui.drawn()) as Node)
      if ((await ui.find({ type: 'Box', key: 'budget' })) === undefined) tooWide.push(`${bodyColumns}: no budget`)
      rows.forEach((row, i) => {
        const width = widthOf(row)
        if (rows.length === 1) spare = Math.min(spare, bodyColumns - width)
        if (width > bodyColumns) tooWide.push(`${bodyColumns}: row ${i + 1} takes ${width.toFixed(1)}`)
      })
    }
    expect(tooWide).toEqual([])
    expect(spare).toBeLessThan(5)
    await ui.unmount()
  })
}

test('the Limits preset just below both limits (>99%, limit in <1m): every row fits in VS Code, at every width of the panel', { timeoutMs: 30_000 }, async ($, on) => {
  const { ui } = await startShowing([$, on], ['five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'budget'], undefined, undefined, {
    usage: { rateLimits: [{ kind: 'five_hour', percentUsed: 99.6, resetsAt: IN_2H_14M }, { kind: 'seven_day', percentUsed: 99.6, resetsAt: IN_3D_4H }] },
  })
  const wrong: string[] = []
  let spare = Infinity
  for (let bodyColumns = 170; bodyColumns >= 40; bodyColumns--) {
    await ui.redraw({ ...BAND.props, bodyColumns })
    const drawn = (await ui.findAll({ type: 'Text' })).map(text => text.text)
    if (drawn.filter(text => text === '>99%').length !== 2 || !drawn.includes('<1m') || !drawn.includes('<1%/day')) wrong.push(`${bodyColumns}: ${drawn.join(' ')}`)
    const rows = rowsOf((await ui.drawn()) as Node)
    rows.forEach((row, i) => {
      const width = widthOf(row)
      if (rows.length === 1) spare = Math.min(spare, bodyColumns - width)
      if (width > bodyColumns) wrong.push(`${bodyColumns}: row ${i + 1} takes ${width.toFixed(1)}`)
    })
  }
  expect(wrong).toEqual([])
  expect(spare).toBeLessThan(5)
  await ui.unmount()
})

/** The rows a text takes in `columns` cells, broken between words. */
const wrapped = (text: string, columns: number): number => {
  let rows = 1
  let used = 0
  for (const word of text.split(' ')) {
    const isNew = used > 0 && used + textWidth(` ${word}`) > columns
    if (isNew) rows++
    used = used === 0 || isNew ? textWidth(word) : used + textWidth(` ${word}`)
  }
  return rows
}
const wordsIn = (node: Node): string => (typeof node === 'string' ? node : childrenOf(node).map(wordsIn).join(''))
/** The rows the opened details take: the frame 2, each line of words, each listed window with its note beside it. */
const detailRows = (details: Node, bodyColumns: number): { rows: number; listed: number } => {
  const inside = bodyColumns - 7 // the frame, its padding, the ✕ and the gap before it
  const lines = childrenOf(childrenOf(details as Exclude<Node, string>)[0] as Exclude<Node, string>)
  let listed = 0
  const rows = lines.reduce((sum: number, line) => {
    if (typeof line === 'string' || line.type === 'Text') return sum + wrapped(wordsIn(line), inside)
    listed++
    const parts = childrenOf(line)
    const note = wordsIn(parts.at(-1)!)
    if (!note.startsWith('limit')) return sum + 1
    return sum + wrapped(note, inside - parts.slice(0, -1).reduce((cells: number, part) => cells + widthOf(part) + 2, 0))
  }, 2)
  return { rows, listed }
}

for (const item of ['five', 'seven']) {
  test(`a click on ${item}: the list is cut so that nothing scrolls, at every width of the panel`, { timeoutMs: 30_000 }, async ($, on) => {
    const DAY = 24 * 3_600_000
    const kept = (reset: string, ms: number) => [1, 2, 3, 4, 5].map(n => ({ at: Date.parse(reset) - n * ms, percent: 100, full: Date.parse(reset) - n * ms - 3_600_000 }))
    const { ui: first } = await startShowing([$, on], [...DEFAULT, 'seven'], undefined, undefined, {
      usage: { rateLimits: [{ kind: 'five_hour', percentUsed: 62, resetsAt: IN_2H_14M }, { kind: 'seven_day', percentUsed: 62, resetsAt: IN_3D_4H }] },
      store: { history: kept(IN_2H_14M, 5 * 3_600_000), weeks: kept(IN_3D_4H, 7 * DAY) },
    })
    await first.unmount()
    const props = { ...BAND.props, maxRows: 12 }
    const ui = await $.ui.mount({ ...BAND, surface: 'vscode', props: { ...props, bodyColumns: 170 } })
    await ui.press({ key: `item-${item}` })
    const tooHigh: string[] = []
    const shown = new Map<number, number>()
    for (let bodyColumns = 170; bodyColumns >= 40; bodyColumns--) {
      await ui.redraw({ ...props, bodyColumns })
      const tree = (await ui.drawn()) as Exclude<Node, string>
      const { rows, listed } = detailRows(childrenOf(tree)[0]!, bodyColumns)
      shown.set(bodyColumns, listed)
      const all = rows + rowsOf(tree).length
      if (all > 12 && listed > 1) tooHigh.push(`${bodyColumns}: ${all} rows, ${listed} windows`)
    }
    expect(tooHigh).toEqual([])
    expect([shown.get(170), shown.get(100)]).toEqual(item === 'five' ? [5, 5] : [4, 4]) // all of them, where there is room
    await ui.unmount()
  })
}
