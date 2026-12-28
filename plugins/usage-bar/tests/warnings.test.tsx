import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { NOW, START, sessionIs, storeHolds, textsOf, usageIs } from './kit'

// A toast before a limit is hit, or the context is full: from the red threshold, once per window (over all sessions)
// or per fill of the context. On until turned off in the ⚙ pane, whose switch is kept in the mod's store: VS Code's /config
// opens VS Code's own settings, so a userConfig field couldn't be reached there.

/** The switch as the ⚙ pane saves it; nothing saved is on. */
const OFF = { warnings: false }
const inMinutes = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString()
const five = (percentUsed: number, minutes = 134) => ({ kind: 'five_hour', percentUsed, resetsAt: inMinutes(minutes) })
const seven = (percentUsed: number, minutes = 4560) => ({ kind: 'seven_day', percentUsed, resetsAt: inMinutes(minutes) })
const context = (percent: number) => ({ window: 200_000, percent, tokens: percent * 2_000 })

const PANE = {
  plugin: 'usage-bar',
  component: 'Pane',
  requestId: 'usage-bar',
  props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

/** A started session with these figures; change `usage` or `session.id`, then `check()` lets the mod look again. */
const started = async (
  [$, on]: Parameters<TestBody>,
  usage: { rateLimits?: object[]; context?: object },
  store: Record<string, unknown> = {},
) => {
  const clock = mock.clock(on, { now: NOW })
  const toasts: string[] = []
  const session = { id: 's1', transcriptPath: '' }
  const figures = { rateLimits: [] as object[], context: context(20) as object, ...usage }
  usageIs(on, 20, undefined, undefined, {}, figures)
  const held = storeHolds(on, undefined, store)
  sessionIs(on, () => session)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: unknown }).text))
    return { value: undefined } as never
  })
  await $.session.start(START)
  return { toasts, usage: figures, session, held, clock, check: () => clock.advance(15_000) }
}

test('turned off: no warning', async ($, on) => {
  const { toasts, check } = await started([$, on], { rateLimits: [five(85), seven(90)], context: context(95) }, OFF)
  await check()
  expect(toasts).toEqual([])
})

test('a fresh install, or an update by someone who never touched the switch: on', async ($, on) => {
  const { toasts, held } = await started([$, on], { rateLimits: [five(85)] })
  expect(toasts.length).toBe(1)
  expect(held.valueOf_('warnings')).toBeUndefined()
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await pane.find({ type: 'Button', key: 'warnings' }))?.text).toBe('Turn off')
  await pane.unmount()
})

test('5-hour usage reaching red: one toast, with the time left at this rate', async ($, on) => {
  const { toasts, usage, check } = await started([$, on], { rateLimits: [five(79)] })
  await check()
  expect(toasts).toEqual([])
  usage.rateLimits = [five(82)]
  await check()
  expect(toasts).toEqual(['Your 5-hour usage is at 82%. At this rate you reach the limit in 37m.'])
  usage.rateLimits = [five(90)]
  await check()
  await check()
  expect(toasts.length).toBe(1)
})

test('a slow enough rate: the reset comes first, so the toast names that', async ($, on) => {
  const { toasts } = await started([$, on], { rateLimits: [five(85, 20)] })
  expect(toasts).toEqual(['Your 5-hour usage is at 85%. It resets in 20m.'])
})

test('7-day usage: its own toast, with its reset', async ($, on) => {
  const { toasts } = await started([$, on], { rateLimits: [five(30), seven(80)] })
  expect(toasts).toEqual(['Your 7-day usage is at 80%. It resets in 3d 4h.'])
})

test('straight to 100 %: the limit is reached, not “at this rate”', async ($, on) => {
  const { toasts } = await started([$, on], { rateLimits: [five(100)] })
  expect(toasts).toEqual(['You reached your 5-hour limit. It resets in 2h 14m.'])
})

test('a rate that reaches the limit just at the reset: the toast names the reset', async ($, on) => {
  const { toasts } = await started([$, on], { rateLimits: [five(80, 60)] })
  expect(toasts).toEqual(['Your 5-hour usage is at 80%. It resets in 1h 0m.'])
})

test('less than a minute to the limit: <1m, not 0m', async ($, on) => {
  const { toasts } = await started([$, on], { rateLimits: [five(99, 270)] })
  expect(toasts).toEqual(['Your 5-hour usage is at 99%. At this rate you reach the limit in <1m.'])
})

for (const percent of [99.5, 99.9]) {
  test(`${percent} %: near the limit, not at it; still one toast for each window once it is reached`, async ($, on) => {
    const { toasts, usage, held, check } = await started([$, on], { rateLimits: [five(percent), seven(percent)] })
    const said = ['Your 5-hour usage is at >99%. At this rate you reach the limit in <1m.', 'Your 7-day usage is at >99%. It resets in 3d 4h.']
    expect(toasts).toEqual(said)
    expect([held.valueOf_('warned-five_hour'), held.valueOf_('warned-seven_day')]).toEqual([NOW + 134 * 60_000, NOW + 4560 * 60_000])
    usage.rateLimits = [five(100), seven(100)]
    await check()
    expect(toasts).toEqual(said)
  })
}

test('the next window warns again', async ($, on) => {
  const { toasts, usage, check } = await started([$, on], { rateLimits: [five(85)] })
  usage.rateLimits = [five(3, 134 + 300)]
  await check()
  expect(toasts.length).toBe(1)
  usage.rateLimits = [five(81, 134 + 300)]
  await check()
  expect(toasts.length).toBe(2)
})

test('another session warned in this window: no second toast, even if the reset time moved by a second', async ($, on) => {
  const { toasts } = await started([$, on], { rateLimits: [five(85)] }, { 'warned-five_hour': NOW + 134 * 60_000 + 1000 })
  expect(toasts).toEqual([])
})

test('a warning kept from an earlier window doesn’t silence this one', async ($, on) => {
  const { toasts, held } = await started([$, on], { rateLimits: [five(85)] }, { 'warned-five_hour': NOW - 60 * 60_000 })
  expect(toasts.length).toBe(1)
  expect(held.valueOf_('warned-five_hour')).toBe(NOW + 134 * 60_000)
})

// Two accounts, one after the other (/login): nothing names them, so a window is known by its reset time alone. Used up
// within its first hour, account A's window resets shortly before the one account B then starts.
for (const [name, limit, minutes, apart] of [['5-hour', five, 134, 40], ['5-hour', five, 134, 10], ['7-day', seven, 4560, 40]] as const) {
  test(`${name}: a second account whose window resets ${apart} minutes later gets its own warning`, async ($, on) => {
    const { toasts, usage, check, held } = await started([$, on], { rateLimits: [limit(100, minutes)] })
    expect(toasts.splice(0)).toEqual([expect.stringMatching(`^You reached your ${name} limit`)])
    usage.rateLimits = [limit(5, minutes + apart)]
    await check()
    expect(toasts).toEqual([])
    usage.rateLimits = [limit(85, minutes + apart)]
    await check()
    await check()
    expect(toasts).toEqual([expect.stringMatching(`^Your ${name} usage is at 85%`)])
    expect(held.valueOf_(limit === five ? 'warned-five_hour' : 'warned-seven_day')).toBe(NOW + (minutes + apart) * 60_000)
  })
}

test('a reset time that moves by two minutes is still one window: one warning', async ($, on) => {
  const { toasts, usage, check } = await started([$, on], { rateLimits: [five(85)] })
  usage.rateLimits = [five(86, 136)]
  await check()
  expect(toasts.length).toBe(1)
})

test('two sessions at the same moment: the one whose claim fails stays quiet', async ($, on) => {
  on('store.set', { key: 'warned-five_hour' }, () => ({ value: { isSet: false, version: 9 } }) as never)
  const { toasts } = await started([$, on], { rateLimits: [five(85)] })
  expect(toasts).toEqual([])
})

test('a window that is over is old news: no warning', async ($, on) => {
  const { toasts } = await started([$, on], { rateLimits: [five(95, -3)] })
  expect(toasts).toEqual([])
})

test('context: one toast per fill; again after a compaction, not for a small dip', async ($, on) => {
  const { toasts, usage, check } = await started([$, on], { context: context(79) })
  const at = async (percent: number) => {
    usage.context = context(percent)
    await check()
    return toasts.length
  }
  expect(await at(80)).toBe(1)
  expect(toasts[0]).toBe('The context is at 80%. Finish this task or start a new chat soon.')
  expect(await at(90)).toBe(1)
  expect(await at(78)).toBe(1)
  expect(await at(81)).toBe(1)
  expect(await at(30)).toBe(1) // compacted
  expect(await at(83)).toBe(2)
})

test('context: another session in the same window of the app warns for itself', async ($, on) => {
  const { toasts, session, check } = await started([$, on], { context: context(85) })
  expect(toasts.length).toBe(1)
  session.id = 's2' // a /resume into another long chat
  await check()
  expect(toasts.length).toBe(2)
})

test('the threshold is “Red from (%)”', { options: { alert_at: 90 } }, async ($, on) => {
  const { toasts, usage, check } = await started([$, on], { rateLimits: [five(89)], context: context(89) })
  expect(toasts).toEqual([])
  usage.rateLimits = [five(90)]
  usage.context = context(90)
  await check()
  expect(toasts.length).toBe(2)
})

test('a store that can’t be used: still one toast, not one at every check', async ($, on) => {
  on('store.set', { key: 'warned-five_hour' }, () => {
    throw new Error('locked')
  })
  const { toasts, check } = await started([$, on], { rateLimits: [five(85)] })
  await check()
  await check()
  expect(toasts.length).toBe(1)
})

test('the ⚙ pane’s switch: on shows a sample message and is kept; off stops the warnings', async ($, on) => {
  const { toasts, usage, held, check } = await started([$, on], {}, OFF)
  for (const surface of ['vscode', 'desktop', 'terminal', 'mobile'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    expect([surface, (await pane.find({ type: 'Button', key: 'warnings' }))?.text]).toEqual([surface, 'Turn on'])
    await pane.unmount()
  }

  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const words = async () => (await textsOf(pane)).map(t => t.text).join(' ')
  expect(await words()).toMatch(/Off: no message at 80% of a limit or near auto-compact/)
  await pane.press({ key: 'warnings' })
  expect(held.valueOf_('warnings')).toBe(true)
  expect(toasts).toEqual(['Sample: a warning shows here when your 5-hour or 7-day limit reaches 80%, or the context is nearly full.'])
  expect(await words()).toMatch(/On: a message at 80% of a limit or near auto-compact/)
  usage.rateLimits = [five(82)]
  await check()
  expect(toasts.length).toBe(2)

  await pane.press({ key: 'warnings' })
  expect(held.valueOf_('warnings')).toBe(false)
  usage.context = context(90)
  await check()
  expect(toasts.length).toBe(2) // no sample for off, no warning after it
  expect((await pane.find({ type: 'Button', key: 'warnings' }))?.text).toBe('Turn on')
  await pane.unmount()
})

test('turned on in another session: this one warns too, and its pane says so', async ($, on) => {
  const { toasts, held, check } = await started([$, on], { rateLimits: [five(85)] }, OFF)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  held.put('warnings', true)
  await check()
  expect(toasts.length).toBe(1)
  expect((await pane.find({ type: 'Button', key: 'warnings' }))?.text).toBe('Turn off')
  await pane.unmount()
})

test('the switch pressed while a check is reading the old value: the press stands', async ($, on) => {
  let isHeld = false
  let release = () => {}
  const gate = new Promise<void>(resolve => (release = resolve))
  let reading = () => {}
  const isReading = new Promise<void>(resolve => (reading = resolve))
  on('store.get', { key: 'warnings' }, async (_, e, next) => {
    const answer = await next(e) // read before the press...
    if (isHeld) {
      isHeld = false
      reading()
      await gate // ...and answered after it
    }
    return answer
  })
  const { check } = await started([$, on], {}, OFF)
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  isHeld = true
  const checking = check()
  await isReading
  await pane.press({ key: 'warnings' })
  release()
  await checking
  await pane.redraw(PANE.props)
  expect((await pane.find({ type: 'Button', key: 'warnings' }))?.text).toBe('Turn off')
  await pane.unmount()
})
