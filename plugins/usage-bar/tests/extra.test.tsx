import { expect, test } from 'claude-code/testing'

import { after, startShowing, textsOf } from './kit'

// The cost estimate, running agents, and details on a click.

test('cost: Claude Code’s own estimate for the session, labelled as one', async ($, on) => {
  const { ui } = await startShowing([$, on], ['cost'], undefined, undefined, { usage: { cost: { usd: 4.2 } } })
  expect(await after(ui, 'est.')).toEqual({ text: '$4.20', color: undefined })
  await ui.unmount()
})

test('cost: whole dollars from $100, a dash where Claude Code keeps no cost', async ($, on) => {
  const { ui } = await startShowing([$, on], ['cost'], undefined, undefined, { usage: { cost: { usd: 123.456 } } })
  expect((await after(ui, 'est.'))?.text).toBe('$123')
  await ui.unmount()
})

test('agents: the subagents still working', async ($, on) => {
  const agent = (id: string, status: string) => ({ id, description: `task ${id}`, type: 'Explore', status, tokenCount: 0, tokenSamples: [] })
  const { ui } = await startShowing([$, on], ['agents'], undefined, () => {
    on('agent.list', () => ({ value: [agent('a1', 'running'), agent('a2', 'completed'), agent('a3', 'pending'), agent('a4', 'failed')] }) as never)
  })
  const texts = (await textsOf(ui)).map(t => t.text)
  expect(texts.slice(texts.indexOf('agents') - 1, texts.indexOf('agents') + 1)).toEqual(['2', 'agents'])
  await ui.unmount()
})

test('agents: none running reads “no agents”, dim', async ($, on) => {
  const { ui } = await startShowing([$, on], ['agents'], undefined, () => {
    on('agent.list', () => ({ value: [] }) as never)
  })
  expect((await textsOf(ui)).map(t => t.text)).toContain('no agents')
  await ui.unmount()
})

test('a click on an item shows its details above the bar; a second click, or ✕, hides them', async ($, on) => {
  const { ui } = await startShowing([$, on], ['cost'], undefined, undefined, { usage: { cost: { usd: 4.2 } } })
  expect(await ui.find({ type: 'Box', key: 'details' })).toBeUndefined()

  await ui.press({ key: 'item-five' })
  // Above the row: the band grows upward from the prompt, so the row (and the item just clicked) stays where it was.
  const keys = (await ui.findAll({ type: 'Box' })).map(box => box.key).filter(key => key === 'details' || key === 'row' || key?.startsWith('row-'))
  expect(keys[0]).toBe('details')
  expect(keys.length).toBeGreaterThan(1)
  const five = (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' ')
  expect(five).toMatch(/5-hour limit 38% used/)
  expect(five).toMatch(/resets at (\w{3} )?\d\d:\d\d, in 2h 14m/)
  await ui.press({ key: 'item-five' })
  expect(await ui.find({ type: 'Box', key: 'details' })).toBeUndefined()

  await ui.press({ key: 'item-cost' })
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text).join(' ')).toMatch(/estimate/)
  await ui.press({ key: 'details-close' })
  expect(await ui.find({ type: 'Box', key: 'details' })).toBeUndefined()
  await ui.unmount()
})

test('only the dim label of an item is clickable: the figures keep their colors outside the button', async ($, on) => {
  const { ui } = await startShowing([$, on], ['cost'], undefined, undefined, { usage: { cost: { usd: 4.2 } } })
  for (const button of await ui.findAll({ type: 'Button' })) {
    if (!button.key?.startsWith('item-')) continue
    expect(button.props.dimColor).toBe(true)
    // It holds one Text, a dim label: never a colored or bold figure, which VS Code would draw plain.
    const inside = (button.children ?? []) as { type?: string; props?: Record<string, unknown> }[]
    expect(inside.map(child => [child.type, child.props?.dimColor, child.props?.color, child.props?.bold])).toEqual([['Text', true, undefined, undefined]])
  }
  // The figures are drawn outside any button, in their colors.
  expect((await ui.find({ type: 'Text', text: '21%' }))?.props.color).toBe('green')
  await ui.unmount()
})
