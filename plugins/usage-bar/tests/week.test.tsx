import { expect, mock, test } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'

import { ALL_ITEMS, BAND, NOW, START, sessionIs, startShowing, storeHolds, textsOf, usageIs } from './kit'

// The 7-day limit: `budget 16%/day`, what is left of it for each day until the reset, and what a click on 7d says: that in
// words, and the last four weeks. No forecast on the bar: weeks are too uneven for "at this rate".

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** 4d 2h ahead, 2d 22h into the week. */
const RESET = NOW + 4 * DAY + 2 * HOUR
const seven = (percentUsed: number, at: number | undefined = RESET) => ({
  kind: 'seven_day', percentUsed, ...(at === undefined ? {} : { resetsAt: new Date(at).toISOString() }),
})
const five = (percentUsed: number, at = NOW + 2 * HOUR) => ({ kind: 'five_hour', percentUsed, resetsAt: new Date(at).toISOString() })
const clock = (at: number) => `${String(new Date(at).getHours()).padStart(2, '0')}:${String(new Date(at).getMinutes()).padStart(2, '0')}`
const day = (at: number) => new Date(at).toDateString().slice(0, 3)
/** `Dec 5`. */
const date = (at: number) => `${new Date(at).toDateString().slice(4, 7)} ${new Date(at).getDate()}`

const showing = (body: Parameters<TestBody>, limits: object[], items: string[] = ['seven', 'sevenReset', 'budget'], store: Record<string, unknown> = {}) =>
  startShowing(body, items, undefined, undefined, { usage: { rateLimits: limits }, store })

// --- On the bar

for (const [name, limit, value, color] of [
  ['a calm week', seven(31), '16%/day', 'green'],
  ['a heavy week', seven(62), '9%/day', 'yellow'],
  ['a week nearly used up', seven(80), '4%/day', 'red'],
  ['a week that just began: an even seventh', seven(0, NOW + 7 * DAY), '14%/day', 'green'],
  ['14 a day is still green', seven(2, NOW + 7 * DAY), '14%/day', 'green'],
  ['13 is yellow, rounded down', seven(3, NOW + 7 * DAY), '13%/day', 'yellow'],
  ['7 is still yellow', seven(51, NOW + 7 * DAY), '7%/day', 'yellow'],
  ['6 is red', seven(52, NOW + 7 * DAY), '6%/day', 'red'],
  ['the last day: all that is left', seven(90, NOW + 3 * HOUR), '10%/day', 'yellow'],
  // A reading's decimal counts: no more is promised than there is.
  ['the last day, a decimal: 9.6 left', seven(90.4, NOW + 3 * HOUR), '9%/day', 'yellow'],
  ['the last day is one day, however little of it is left', seven(60.4, NOW + HOUR), '39%/day', 'green'],
  ['one day, 50.6 left', seven(49.4, NOW + DAY), '50%/day', 'green'],
  ['two days, 39.6 left', seven(60.4, NOW + 2 * DAY), '19%/day', 'green'],
  ['two days, 40 left', seven(60, NOW + 2 * DAY), '20%/day', 'green'],
  ['13.9 is yellow, as the 13 it shows', seven(86.1, NOW + DAY), '13%/day', 'yellow'],
  ['6.9 is red, as the 6 it shows', seven(93.1, NOW + DAY), '6%/day', 'red'],
  ['just 1 left', seven(99, NOW + DAY), '1%/day', 'red'],
  ['0.9 left', seven(99.1, NOW + DAY), '<1%/day', 'red'],
  ['0.4 left', seven(99.6, NOW + DAY), '<1%/day', 'red'],
  // 70 / (112 / 24) is 14.999999999999998 to a computer.
  ['just 15, which floating point puts a hair below', seven(30, NOW + 112 * HOUR), '15%/day', 'green'],
  ['less than 1 a day', seven(97), '<1%/day', 'red'],
  ['99.6 %: not used up yet', seven(99.6), '<1%/day', 'red'],
  ['a window that is over', seven(31, NOW - 1), '—', 'gray'],
  ['no reset time', { kind: 'seven_day', percentUsed: 31 }, '—', 'gray'],
  ['no reading of the 7-day limit', five(20), '—', 'gray'],
] as const) {
  test(`budget: ${name}`, async ($, on) => {
    const { ui } = await showing([$, on], [limit])
    const texts = await textsOf(ui)
    const i = texts.findIndex(t => t.text === 'budget')
    expect(i).toBeGreaterThan(-1)
    expect(texts[i + 1]).toEqual({ text: value, color })
    await ui.unmount()
  })
}

test('budget: at the limit it says so, as the 5-hour pace does', async ($, on) => {
  const { ui } = await showing([$, on], [seven(100)], ['budget'])
  const texts = await textsOf(ui)
  const i = texts.findIndex(t => t.text === 'limit')
  expect(texts[i + 1]).toEqual({ text: 'reached', color: 'red' })
  expect(texts.some(t => t.text === 'budget')).toBe(false)
  await ui.unmount()
})

test('budget: it follows the clock and each new reading', async ($, on) => {
  // 53 left: 13 a day from 53 / 13 days before the reset, 7 seconds from now. A check comes every 15; more of them only take time.
  const reset = NOW + Math.round((53 / 13) * DAY) + 7_000
  const usage = { rateLimits: [seven(47, reset)] as object[] }
  const { ui, clock: time } = await startShowing([$, on], ['budget'], undefined, undefined, { usage: { get rateLimits() { return usage.rateLimits } } })
  const value = async () => {
    const texts = await textsOf(ui)
    return texts[texts.findIndex(t => t.text === 'budget') + 1]?.text
  }
  expect(await value()).toBe('12%/day') // 12.9997
  await time.advance(15_000)
  expect(await value()).toBe('13%/day') // 13.0003
  usage.rateLimits = [seven(55, reset)]
  await time.advance(15_000)
  expect(await value()).toBe('11%/day')
  await ui.unmount()
})

// --- Adding it

test('budget: off until added, for a new install and for a bar saved before it was there', async ($, on) => {
  const { ui } = await startShowing([$, on], [], undefined, undefined, { store: { layout: ALL_ITEMS.filter(id => id !== 'budget').map(id => ({ id, on: true })) } })
  expect((await textsOf(ui)).some(t => t.text === 'budget')).toBe(false)
  const pane = await $.ui.mount({
    plugin: 'usage-bar', component: 'Pane', requestId: 'usage-bar', surface: 'vscode',
    props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  })
  await pane.press({ key: 'add-budget' })
  expect((await textsOf(ui)).some(t => t.text === 'budget')).toBe(true)
  await pane.press({ key: 'pick-budget' })
  expect((await pane.find({ type: 'Button', key: 'pick-budget' }))?.text).toMatch(/7-day budget/)
  const said = (await pane.findAll({ type: 'Text' })).map(t => t.text)
  expect(said.find(text => text.startsWith('How much of your weekly limit'))).toMatch(/Green from 14%.*yellow below.*red below 7%/)
  await pane.press({ key: 'preset-limits' })
  expect((await ui.findAll({ type: 'Box' })).map(box => box.key).filter(key => (ALL_ITEMS as readonly (string | undefined)[]).includes(key))).toEqual([
    'five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'budget',
  ])
  await pane.unmount()
  await ui.unmount()
})

// --- In words

/** The lines a click on an item opens, the list of weeks aside. */
const wordsOf = async (ui: Pick<Mounted, 'press' | 'findAll' | 'find'>, item: string) => {
  await ui.press({ key: `item-${item}` })
  const box = await ui.find({ type: 'Box', key: 'details' })
  const column = box?.children[0] as { children?: { type?: string; props?: { dimColor?: boolean }; children?: unknown[] }[] } | undefined
  const lines = (column?.children ?? []).filter(line => line.type === 'Text' && line.props?.dimColor !== true).map(line => (line.children ?? []).join(''))
  await ui.press({ key: `item-${item}` })
  return lines
}
const first = (percent: number | string, at = RESET, left = '4d 2h') => `7-day limit ${percent}% used; resets at ${day(at)} ${clock(at)}, in ${left}.`

// The day the limit comes is a day of the machine's own time zone: these are whole days or a few minutes ahead, the same day in each.
const FOUR = NOW + 4 * DAY
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const inTwoDays = WEEKDAYS[new Date(NOW + 2 * DAY).getDay()]!
for (const [name, limit, lines] of [
  ['a calm week', seven(31), [first(31), '69% left for 4d 2h: about 16% a day. So far you used about 11% a day.']],
  ['a heavy week: the day the limit comes', seven(60, FOUR), [first(60, FOUR, '4d 0h'), '40% left for 4d 0h: about 10% a day. So far you used about 20% a day.', `If you go on like that, you reach the limit on ${inTwoDays}.`]],
  ['the limit comes tomorrow', seven(75, FOUR), [first(75, FOUR, '4d 0h'), '25% left for 4d 0h: about 6% a day. So far you used about 25% a day.', 'If you go on like that, you reach the limit tomorrow.']],
  ['the limit comes today', seven(99, NOW + 6 * DAY), [first(99, NOW + 6 * DAY, '6d 0h'), '1% left for 6d 0h: less than 1% a day. So far you used about 99% a day.', 'If you go on like that, you reach the limit today.']],
  ['an even pace, a hair too fast: both figures are the same, so no limit is named', seven(43, FOUR), [first(43, FOUR, '4d 0h'), '57% left for 4d 0h: about 14% a day. So far you used about 14% a day.']],
  ['a reading with a decimal: what is left has it too', seven(31.4), [first(31), '68.6% left for 4d 2h: about 16% a day. So far you used about 11% a day.']],
  ['a decimal that floating point makes 39.599999999999994', seven(60.4, NOW + 2 * DAY), [first(60, NOW + 2 * DAY, '2d 0h'), '39.6% left for 2d 0h: about 19% a day. So far you used about 12% a day.']],
  ['99.6 %', seven(99.6), [first('>99'), 'Less than 1% left for 4d 2h. So far you used about 34% a day.', 'If you go on like that, you reach the limit today.']],
  ['the first day: too early for an average', seven(30, NOW + 6.5 * DAY), [first(30, NOW + 6.5 * DAY, '6d 12h'), '70% left for 6d 12h: about 10% a day.']],
  ['nothing used for two days', seven(0, NOW + 5 * DAY), [first(0, NOW + 5 * DAY, '5d 0h'), '100% left for 5d 0h: about 20% a day.']],
  ['hardly used', seven(1, NOW + 3 * DAY), [first(1, NOW + 3 * DAY, '3d 0h'), '99% left for 3d 0h: about 33% a day. So far you used less than 1% a day.']],
  ['at the limit', seven(100), [first(100), 'The limit is reached.']],
  ['no reset time', { kind: 'seven_day', percentUsed: 31 }, ['7-day limit 31% used.', 'No reset time was reported, so the budget can’t be told.']],
] as const) {
  test(`details of 7d, its reset and the budget: ${name}`, async ($, on) => {
    const { ui } = await showing([$, on], [limit])
    for (const item of ['seven', 'sevenReset', 'budget']) expect([item, await wordsOf(ui, item)]).toEqual([item, [...lines]])
    await ui.unmount()
  })
}

for (const [percent, left] of [[90, '10%'], [90.4, '9.6%']] as const) {
  test(`details on the last day, ${percent} % used: what is left, no “a day”`, async ($, on) => {
    const at = NOW + 3 * HOUR
    const { ui } = await showing([$, on], [seven(percent, at)])
    const words = await wordsOf(ui, 'budget')
    expect(words[0]).toMatch(/^7-day limit 90% used; resets at .*, in 3h 0m\.$/)
    expect(words.slice(1)).toEqual([`${left} left for 3h 0m. So far you used about 13% a day.`])
    await ui.unmount()
  })
}

for (const [name, limit] of [['on the last day too', seven(97, NOW + 20 * HOUR)], ['one figure above the budget', seven(45, FOUR)]] as const) {
  test(`the day the limit comes is named ${name}`, async ($, on) => {
    const { ui } = await showing([$, on], [limit])
    expect((await wordsOf(ui, 'budget'))[2]).toMatch(/^If you go on like that, you reach the limit \w+/)
    await ui.unmount()
  })
}

test('details of the budget: a week that is over, and none reported', async ($, on) => {
  const { ui } = await showing([$, on], [seven(31, NOW - HOUR)])
  expect((await wordsOf(ui, 'budget'))[0]).toMatch(/^Your 7-day limit reset at .* \(last reading: 31%\)\.$/)
  await ui.unmount()
})

test('details of the budget without a 7-day limit', async ($, on) => {
  const { ui } = await showing([$, on], [five(20)])
  expect(await wordsOf(ui, 'budget')).toEqual(['Claude’s last answer reported no 7-day limit.'])
  await ui.unmount()
})

// --- The last weeks

/** A started session whose figures the test moves; `check()` lets the mod look again. */
const started = async ([$, on]: Parameters<TestBody>, limits: object[], store: Record<string, unknown> = {}) => {
  const time = mock.clock(on, { now: NOW })
  const figures = { rateLimits: limits }
  usageIs(on, 20, undefined, undefined, {}, figures)
  const held = storeHolds(on, undefined, store)
  sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const toasts: string[] = []
  on('ui.toast', (_, e) => (toasts.push(String(e.text)), { value: undefined }) as never)
  await $.session.start(START)
  return { held, figures, toasts, check: () => time.advance(15_000) }
}

test('each week is kept at its highest reading, beside the 5-hour windows and not among them, on any bar', async ($, on) => {
  const { held, figures, check } = await started([$, on], [five(20), seven(31)])
  expect(held.valueOf_('weeks')).toEqual([{ at: RESET, percent: 31 }])
  expect(held.valueOf_('history')).toEqual([{ at: NOW + 2 * HOUR, percent: 20 }])
  figures.rateLimits = [five(20), seven(47.6)]
  await check()
  figures.rateLimits = [five(20), seven(12)] // an old reading, in a session left open
  await check()
  expect(held.valueOf_('weeks')).toEqual([{ at: RESET, percent: 48 }])
  figures.rateLimits = [five(20), seven(100)]
  await check()
  expect(held.valueOf_('weeks')).toEqual([{ at: RESET, percent: 100, full: NOW + 45_000 }])
  figures.rateLimits = [five(20), seven(2, RESET + 7 * DAY)]
  await check()
  expect((held.valueOf_('weeks') as { percent: number }[]).map(week => week.percent)).toEqual([2, 100])
  expect(held.valueOf_('history')).toEqual([{ at: NOW + 2 * HOUR, percent: 20 }])
})

test('the same readings again: neither list is read or written', async ($, on) => {
  let calls = 0
  for (const key of ['weeks', 'history']) {
    on('store.get', { key }, (_, e, next) => (calls++, next(e)))
    on('store.set', { key }, (_, e, next) => (calls++, next(e)))
  }
  const { check } = await started([$, on], [five(20), seven(31)])
  expect(calls).toBe(4)
  await check()
  await check()
  expect(calls).toBe(4)
})

test('the newest five weeks are kept: four to show, and the one running', async ($, on) => {
  const old = [1, 2, 3, 4, 5, 6].map(n => ({ at: RESET - n * 7 * DAY, percent: n }))
  const { held } = await started([$, on], [seven(31)], { weeks: old })
  expect((held.valueOf_('weeks') as { percent: number }[]).map(week => week.percent)).toEqual([31, 1, 2, 3, 4])
})

test('two accounts, a week of each running: the last four that are over are still there', async ($, on) => {
  const old = [1, 2, 3, 4, 5].map(n => ({ at: RESET - n * 7 * DAY, percent: n }))
  const { held, figures, check } = await started([$, on], [seven(31)], { weeks: old })
  figures.rateLimits = [seven(8, RESET + DAY)]
  await check()
  figures.rateLimits = [seven(33)]
  await check()
  expect((held.valueOf_('weeks') as { percent: number }[]).map(week => week.percent)).toEqual([8, 33, 1, 2, 3, 4])
})

for (const [broken, other] of [['weeks', 'history'], ['history', 'weeks']] as const) {
  test(`${broken} can’t be saved: the other list is, and the warnings still come`, async ($, on) => {
    on('store.set', { key: broken }, () => {
      throw new Error('locked')
    })
    const { held, toasts } = await started([$, on], [five(85), seven(31)])
    expect([held.valueOf_(broken), (held.valueOf_(other) as object[]).length, toasts.length]).toEqual([undefined, 1, 1])
  })
}

/** A drawn node's text, its children's joined. */
const wordsIn = (node: unknown): string => {
  if (typeof node === 'string') return node
  const children = (node as { children?: unknown } | null)?.children ?? (node as { props?: { children?: unknown } } | null)?.props?.children
  return Array.isArray(children) ? children.map(wordsIn).join('') : children === undefined ? '' : wordsIn(children)
}
/** The windows a click on an item lists, the weeks under 7d. */
const weeksOf = async (ui: Pick<Mounted, 'press' | 'findAll'>, item = 'seven') => {
  await ui.press({ key: `item-${item}` })
  const rows = (await ui.findAll({ type: 'Box' })).filter(box => box.key?.startsWith('past-'))
  return rows.map(row => row.children.map(wordsIn).filter(text => text !== '').join(' '))
}
const TALL = { ...BAND, props: { ...BAND.props, maxRows: 12, bodyColumns: 120 } }

test('a click on 7d lists the last four weeks that are over, newest first: dates, gauge, highest %, and the limit', async ($, on) => {
  const at = [0, 1, 2, 3, 4, 5].map(n => RESET - n * 7 * DAY)
  const full = at[3]! - 2 * DAY
  const weeks = [31, 54, 23, 100, 71, 5].map((percent, n) => ({ at: at[n]!, percent, ...(n === 3 ? { full } : {}) }))
  const { ui: wide } = await showing([$, on], [seven(31)], ['seven'], { weeks })
  await wide.unmount()
  const ui = await $.ui.mount({ ...TALL, surface: 'vscode' })
  const range = (n: number) => `${date(at[n]! - 7 * DAY)} – ${date(at[n]!)}`
  expect(await weeksOf(ui)).toEqual([
    `${range(1)} 54%`,
    `${range(2)} 23%`,
    `${range(3)} 100% limit reached by ${day(full)} ${clock(full)}`,
    `${range(4)} 71%`,
  ])
  expect((await ui.find({ type: 'Box', key: 'details' }))?.text).toMatch(/Earlier 7-day windows, as last seen here/)
  expect((await ui.find({ type: 'Text', text: '71%' }))?.props.color).toBe('yellow')
  expect((await ui.findAll({ type: 'Svg' })).map(svg => svg.props.alt)).toContain('54% of the 7-day limit used')
  await ui.unmount()
})

test('a click on 5h lists no weeks, one on 7d no 5-hour windows; the reset and the budget list nothing', async ($, on) => {
  const { ui } = await showing([$, on], [five(20), seven(31)], ['five', 'seven', 'sevenReset', 'budget'], {
    history: [{ at: NOW - HOUR, percent: 55 }], weeks: [{ at: NOW - DAY, percent: 66 }],
  })
  const listed = async (item: string) => (await weeksOf(ui, item)).map(row => row.split(' ').at(-1))
  expect([await listed('five'), await listed('seven'), await listed('sevenReset'), await listed('budget')]).toEqual([['55%'], ['66%'], [], []])
  await ui.unmount()
})

test('no week is over yet: it says they come; without a 7-day limit nothing is promised', async ($, on) => {
  const usage = { rateLimits: [seven(31)] as object[] }
  const { ui, clock: time } = await startShowing([$, on], ['seven'], undefined, undefined, { usage: { get rateLimits() { return usage.rateLimits } } })
  expect(await weeksOf(ui)).toEqual([])
  expect((await ui.find({ type: 'Box', key: 'details' }))?.text).toMatch(/Your 7-day windows will be listed here once they end\./)
  usage.rateLimits = [five(20)]
  await time.advance(15_000)
  expect((await ui.find({ type: 'Box', key: 'details' }))?.text).not.toMatch(/listed here/)
  await ui.unmount()
})

test('the weeks take the room there is above the prompt, one at least', async ($, on) => {
  const weeks = [1, 2, 3, 4].map(n => ({ at: NOW - n * 7 * DAY, percent: 40 }))
  const { ui } = await showing([$, on], [seven(62)], ['seven'], { weeks })
  await ui.unmount()
  // The bar 1, the frame 2, three lines of words, the heading 1.
  for (const [maxRows, listed] of [[12, 4], [10, 3], [7, 1], [4, 1]] as const) {
    const band = await $.ui.mount({ ...TALL, surface: 'vscode', props: { ...TALL.props, maxRows } })
    expect([maxRows, (await weeksOf(band)).length]).toEqual([maxRows, listed])
    await band.press({ key: 'item-seven' })
    await band.unmount()
  }
})

test('a panel not measured yet (0 columns): every week is listed', async ($, on) => {
  const weeks = [1, 2, 3, 4].map(n => ({ at: NOW - n * 7 * DAY, percent: 100, full: NOW - n * 7 * DAY - HOUR }))
  const { ui } = await showing([$, on], [seven(62)], ['seven'], { weeks })
  await ui.unmount()
  const band = await $.ui.mount({ ...TALL, surface: 'vscode', props: { ...TALL.props, bodyColumns: 0 } })
  expect((await weeksOf(band)).length).toBe(4)
  await band.unmount()
})
