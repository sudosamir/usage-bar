import { expect, mock, test } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'

import { ALL_ITEMS, NOW, START, sessionIs, storeHolds, usageIs } from './kit'

// The person's own presets, in the ⚙ pane under the built-in ones: the bar saved under a name, applied with a click,
// updated by saving under the same name, deleted after a question. Kept in the mod's store for every session.

const PANE = {
  plugin: 'usage-bar',
  component: 'Pane',
  requestId: 'usage-bar',
  props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const bar = (...ids: string[]) => ALL_ITEMS.map(id => ({ id, on: ids.includes(id) }))
const WORK = { name: 'Work', items: ['ctx', 'five'] }
const NIGHT = { name: 'Night', items: ['clock', 'cost'] }

/** The ⚙ pane of a session whose bar and own presets are saved so. */
const pane = async ([$, on]: Parameters<TestBody>, presets?: unknown, items = bar('ctx', 'tokens'), surface: 'vscode' | 'desktop' | 'terminal' = 'vscode') => {
  const clock = mock.clock(on, { now: NOW })
  const toasts: string[] = []
  usageIs(on, 23, 58, 41)
  const store = storeHolds(on, items, presets === undefined ? {} : { presets })
  sessionIs(on, () => ({ id: 's1', transcriptPath: '' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', (_, e) => (toasts.push(String(e.text)), { value: undefined }) as never)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface })
  return { ui, store, toasts, clock }
}
const own = async (ui: Pick<Mounted, 'findAll'>) =>
  (await ui.findAll({ type: 'Button' })).filter(b => /^own-\d+$/.test(b.key ?? '')).map(b => b.text)
const onBar = async (ui: Pick<Mounted, 'findAll'>) =>
  (await ui.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('remove-')).map(b => b.key!.slice('remove-'.length))

test('Save this bar: a name and Enter keep the items in their order; the preset is ticked', async ($, on) => {
  const { ui, store } = await pane([$, on])
  expect(await own(ui)).toEqual([])
  expect(await ui.find({ type: 'Input', key: 'preset-name' })).toBeUndefined()
  await ui.press({ key: 'preset-save' })
  await ui.input({ key: 'preset-name', text: '  Work ' })
  expect(store.valueOf_('presets')).toEqual([{ name: 'Work', items: ['ctx', 'tokens'] }])
  expect(await own(ui)).toEqual(['✓ Work'])
  expect(await ui.find({ type: 'Input', key: 'preset-name' })).toBeUndefined()
  await ui.unmount()
})

test('a click applies one, in its order, and Undo takes it back', async ($, on) => {
  const { ui } = await pane([$, on], [WORK, NIGHT])
  expect(await own(ui)).toEqual(['Work', 'Night'])
  await ui.press({ key: 'own-1' })
  expect(await onBar(ui)).toEqual(['clock', 'cost'])
  expect(await own(ui)).toEqual(['Work', '✓ Night'])
  expect(await ui.find({ type: 'Text', text: 'Applied Night.' })).toBeDefined()
  await ui.press({ key: 'undo' })
  expect(await onBar(ui)).toEqual(['ctx', 'tokens'])
  await ui.unmount()
})

test('saving under a name there is updates that preset, whatever its capitals, and says so', async ($, on) => {
  const { ui, store, toasts } = await pane([$, on], [WORK, NIGHT])
  await ui.press({ key: 'preset-save' })
  await ui.input({ key: 'preset-name', text: 'work' })
  expect(store.valueOf_('presets')).toEqual([{ name: 'work', items: ['ctx', 'tokens'] }, NIGHT])
  expect(toasts).toEqual(['Updated your preset “work”.'])
  await ui.unmount()
})

test('a built-in name is refused and the field stays; an empty one does nothing; Cancel closes it', async ($, on) => {
  const { ui, store, toasts } = await pane([$, on])
  await ui.press({ key: 'preset-save' })
  await ui.input({ key: 'preset-name', text: 'dev MODE' })
  expect(toasts).toEqual(['“Dev mode” is a built-in preset. Pick another name.'])
  await ui.input({ key: 'preset-name', text: '   ' })
  expect(store.valueOf_('presets')).toBeUndefined()
  expect(await ui.find({ type: 'Input', key: 'preset-name' })).toBeDefined()
  await ui.press({ key: 'preset-cancel' })
  expect(await ui.find({ type: 'Input', key: 'preset-name' })).toBeUndefined()
  await ui.unmount()
})

test('a name is cut at 20 characters and loses its control characters', async ($, on) => {
  const { ui, store } = await pane([$, on])
  await ui.press({ key: 'preset-save' })
  await ui.input({ key: 'preset-name', text: `a\u001b[31mb${'c'.repeat(40)}` })
  const { name } = (store.valueOf_('presets') as { name: string }[])[0]!
  expect([...name].length).toBe(20)
  expect(/[\u0000-\u001f]/.test(name)).toBe(false)
  await ui.unmount()
})

test('eight at most: a ninth name is refused, an update is not', async ($, on) => {
  const eight = [1, 2, 3, 4, 5, 6, 7, 8].map(n => ({ name: `P${n}`, items: ['ctx'] }))
  const { ui, store, toasts } = await pane([$, on], eight)
  await ui.press({ key: 'preset-save' })
  await ui.input({ key: 'preset-name', text: 'P9' })
  expect(toasts).toEqual(['You have 8 presets, the most there can be. Delete one first.'])
  expect(store.valueOf_('presets')).toEqual(eight)
  await ui.input({ key: 'preset-name', text: 'P3' })
  expect((store.valueOf_('presets') as { items: string[] }[])[2]!.items).toEqual(['ctx', 'tokens'])
  await ui.unmount()
})

test('✕ asks before it deletes: No keeps it, Yes deletes it alone; the bar stays', async ($, on) => {
  const { ui, store } = await pane([$, on], [WORK, NIGHT])
  await ui.press({ key: 'own-delete-0' })
  expect(await ui.find({ type: 'Text', text: 'Delete your preset “Work”?' })).toBeDefined()
  expect(store.valueOf_('presets')).toEqual([WORK, NIGHT])
  await ui.press({ key: 'preset-delete-no' })
  expect(await ui.find({ type: 'Button', key: 'preset-delete-yes' })).toBeUndefined()
  await ui.press({ key: 'own-delete-0' })
  await ui.press({ key: 'preset-delete-yes' })
  expect(store.valueOf_('presets')).toEqual([NIGHT])
  expect(await own(ui)).toEqual(['Night'])
  expect(await onBar(ui)).toEqual(['ctx', 'tokens'])
  await ui.unmount()
})

test('a preset another session saved meanwhile stays, and shows', async ($, on) => {
  const { ui, store, clock } = await pane([$, on], [WORK])
  store.put('presets', [WORK, NIGHT])
  await ui.press({ key: 'preset-save' })
  await ui.input({ key: 'preset-name', text: 'Mine' })
  expect((store.valueOf_('presets') as { name: string }[]).map(p => p.name)).toEqual(['Work', 'Night', 'Mine'])
  store.put('presets', [NIGHT])
  await clock.advance(15_000)
  expect(await own(ui)).toEqual(['Night'])
  await ui.unmount()
})

test('a preset that can’t be saved: a message says so and the field stays', async ($, on) => {
  on('store.set', { key: 'presets' }, () => {
    throw new Error('disk full')
  })
  const { ui, toasts } = await pane([$, on])
  await ui.press({ key: 'preset-save' })
  await ui.input({ key: 'preset-name', text: 'Work' })
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toMatch(/^Your presets could not be saved: ./)
  expect(await ui.find({ type: 'Input', key: 'preset-name' })).toBeDefined()
  await ui.unmount()
})

test('what is saved but makes no sense is left out: items unknown here, repeats, no name, no items', async ($, on) => {
  const { ui } = await pane([$, on], [null, { name: 'A', items: ['ctx', 'nope', 'ctx', 'cost'] }, { name: '', items: ['ctx'] }, { name: 'B', items: ['nope'] }, { name: 'C' }, { name: 'a', items: ['ctx'] }])
  expect(await own(ui)).toEqual(['A'])
  await ui.press({ key: 'own-0' })
  expect(await onBar(ui)).toEqual(['ctx', 'cost'])
  await ui.unmount()
})

test('an empty bar can’t be saved; a question left open is gone in the next session', async ($, on) => {
  const { ui } = await pane([$, on], [WORK], bar())
  expect(await ui.find({ type: 'Button', key: 'preset-save' })).toBeUndefined()
  await ui.press({ key: 'own-delete-0' })
  await $.session.start(START)
  expect(await ui.find({ type: 'Button', key: 'preset-delete-yes' })).toBeUndefined()
  await ui.unmount()
})

test('the phone has no text field: presets apply there, saving is left out', async ($, on) => {
  const { ui } = await pane([$, on], [WORK])
  await ui.unmount()
  const phone = await $.ui.mount({ ...PANE, surface: 'mobile' })
  expect(await own(phone)).toEqual(['Work'])
  expect(await phone.find({ type: 'Button', key: 'preset-save' })).toBeUndefined()
  await phone.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`saving works on the ${surface} as well`, async ($, on) => {
    const { ui, store } = await pane([$, on], undefined, bar('ctx', 'tokens'), surface)
    await ui.press({ key: 'preset-save' })
    await ui.input({ key: 'preset-name', text: 'Work' })
    expect(store.valueOf_('presets')).toEqual([{ name: 'Work', items: ['ctx', 'tokens'] }])
    await ui.unmount()
  })
}
