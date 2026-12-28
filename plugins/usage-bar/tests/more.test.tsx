import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { ALL_ITEMS, NOW, TRANSCRIPT, after, startShowing, textsOf } from './kit'

// MCP servers, tool calls, a toast when a limit resets, and presets in the ⚙ pane.

/** Stands for the engine's own `servers` value. */
const serversAre = (on: On, servers: { name: string; scope: string; state: string }[] | undefined) =>
  on('state.get', (_, e, next) => {
    const ref = e as { plugin: string; key: string }
    return ref.plugin === 'engine' && ref.key === 'servers' ? ({ value: { value: servers, version: 1 } } as never) : next(e)
  })

const words = async (ui: Parameters<typeof textsOf>[0]) => (await textsOf(ui)).map(t => t.text).join(' ')

test('MCP: servers working out of those set up (disabled ones left out); yellow while one is not', async ($, on) => {
  const { ui } = await startShowing([$, on], ['mcp'], undefined, () =>
    serversAre(on, [
      { name: 'github', scope: 'user', state: 'connected' },
      { name: 'slack', scope: 'project', state: 'failed' },
      { name: 'notes', scope: 'user', state: 'disabled' },
    ]),
  )
  expect(await after(ui, 'MCP')).toEqual({ text: '1/2', color: 'yellow' })
  await ui.press({ key: 'item-mcp' })
  expect(await words(ui)).toMatch(/slack: failed/)
  expect(await words(ui)).toMatch(/github: connected/)
  await ui.unmount()
})

test('MCP: all working is green; none set up reads “no MCP”', async ($, on) => {
  const { ui } = await startShowing([$, on], ['mcp'], undefined, () => serversAre(on, [{ name: 'github', scope: 'user', state: 'connected' }]))
  expect(await after(ui, 'MCP')).toEqual({ text: '1/1', color: 'green' })
  await ui.unmount()
})

test('MCP: none set up', async ($, on) => {
  const { ui } = await startShowing([$, on], ['mcp'], undefined, () => serversAre(on, []))
  expect((await textsOf(ui)).map(t => t.text)).toContain('no MCP')
  await ui.unmount()
})

/** An assistant row with one tool call. */
const called = (id: string, tool: string) =>
  JSON.stringify({ type: 'assistant', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name: tool, input: {} }] } })

test('tool calls: from the transcripts (subagents’ too, each call once), then live; the top tools in the details', async ($, on) => {
  const { ui } = await startShowing(
    [$, on],
    ['tools'],
    {
      [TRANSCRIPT]: [called('t1', 'Bash'), called('t2', 'Bash'), called('t2', 'Bash'), called('t3', 'Read')].join('\n'),
      [TRANSCRIPT.replace(/\.jsonl$/, '/subagents/agent-1.jsonl')]: called('t4', 'Edit'),
    },
    () => {
      on('tool.call', () => ({ result: { stdout: '', stderr: '', interrupted: false } }) as never)
    },
  )
  let texts = (await textsOf(ui)).map(t => t.text)
  expect(texts.slice(texts.indexOf('tools') - 1, texts.indexOf('tools') + 1)).toEqual(['4', 'tools'])

  await $.tool.call({ tool: 'Bash', input: { command: 'ls' } } as never)
  texts = (await textsOf(ui)).map(t => t.text)
  expect(texts[texts.indexOf('tools') - 1]).toBe('5')
  await ui.press({ key: 'item-tools' })
  expect(await words(ui)).toMatch(/Bash 3 · Read 1 · Edit 1/)
  await ui.unmount()
})

test('a toast when the 5-hour limit resets while the session is open, once', async ($, on) => {
  const toasts: string[] = []
  const { clock, ui } = await startShowing([$, on], [], undefined, () => {
    on('ui.toast', (_, e) => {
      toasts.push(String((e as { text?: unknown }).text))
      return { value: undefined } as never
    })
  }, { resets: { five: new Date(NOW + 20_000).toISOString() } })
  // A check every 15 seconds: the first comes before the reset, the second after it.
  await clock.advance(15_000)
  expect(toasts).toEqual([])
  await clock.advance(15_000)
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toMatch(/^Your 5-hour limit has reset/) // the app draws the plugin's name before it
  await clock.advance(30_000)
  expect(toasts.length).toBe(1)
  await ui.unmount()
})

test('no toast for a reset that passed before the session opened', async ($, on) => {
  const toasts: string[] = []
  const { clock, ui } = await startShowing([$, on], [], undefined, () => {
    on('ui.toast', (_, e) => {
      toasts.push(String((e as { text?: unknown }).text))
      return { value: undefined } as never
    })
  }, { resets: { five: new Date(NOW - 60_000).toISOString() } })
  await clock.advance(2 * 60_000)
  expect(toasts).toEqual([])
  await ui.unmount()
})

test('reset toasts can be turned off in /config', { options: { reset_alerts: false } }, async ($, on) => {
  const toasts: string[] = []
  const { clock, ui } = await startShowing([$, on], [], undefined, () => {
    on('ui.toast', (_, e) => {
      toasts.push(String((e as { text?: unknown }).text))
      return { value: undefined } as never
    })
  }, { resets: { five: new Date(NOW + 60_000).toISOString() } })
  await clock.advance(2 * 60_000)
  expect(toasts).toEqual([])
  await ui.unmount()
})

test('presets in the ⚙ pane set the bar in one click', async ($, on) => {
  const { ui } = await startShowing([$, on], [])
  const pane = await $.ui.mount({
    plugin: 'usage-bar',
    component: 'Pane',
    requestId: 'usage-bar',
    surface: 'vscode',
    props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
  })
  const onBar = async () => (await pane.findAll({ type: 'Button' })).map(b => b.key).filter(k => k?.startsWith('pick-')).map(k => k?.slice(5))

  await pane.press({ key: 'preset-minimal' })
  expect(await onBar()).toEqual(['ctx', 'five', 'fiveReset'])
  await pane.press({ key: 'preset-limits' })
  expect(await onBar()).toEqual(['five', 'fiveReset', 'pace', 'seven', 'sevenReset', 'budget'])
  await pane.press({ key: 'preset-session' })
  expect(await onBar()).toEqual(['ctx', 'tokens', 'time', 'worked', 'prompts', 'last', 'cost'])
  await pane.press({ key: 'preset-everything' })
  expect((await onBar()).length).toBe(ALL_ITEMS.length)
  await pane.unmount()
  await ui.unmount()
})
