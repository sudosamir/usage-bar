import { expect, test } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'

import { TRANSCRIPT, startShowing } from './kit'

// Model, effort and the session's name, as the terminal status line shows them. Off until added.

const PANE = {
  plugin: 'usage-bar',
  component: 'Pane',
  requestId: 'usage-bar',
  props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

/** The engine beneath: the session's model, and a model request that answers nothing. */
const engineIs = (on: Parameters<TestBody>[1], model = 'claude-opus-5-5[1m]') => {
  on('session.model', () => ({ value: model }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null } as never
  })
  on('classic.UserPromptSubmit', () => ({}))
}

/** One model request of the main loop, or of a subagent's. */
const step = async ($: Parameters<TestBody>[0], model: string, effort?: string, agentId?: string) => {
  const stream = $.turn.step({ turnId: 't1', index: 0, model, messageCount: 1, ...(effort ? { effort } : {}), ...(agentId ? { agentId } : {}) } as never)
  for await (const _ of stream) {
    // drained
  }
  await stream.result
}

const after = async (ui: Pick<Mounted, 'findAll'>, label: string) => {
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const i = texts.indexOf(label)
  return i < 0 ? undefined : texts[i + 1]
}

test('model: the session’s, named as people say it (Opus 5.5); each request keeps it current', async ($, on) => {
  const { ui } = await startShowing([$, on], ['model'], undefined, () => engineIs(on))
  expect(await after(ui, 'model')).toBe('Opus 5.5')
  await step($, 'claude-sonnet-4-20250514')
  expect(await after(ui, 'model')).toBe('Sonnet 4') // a fallback answered: it shows
  await step($, 'claude-haiku-5-5', undefined, 'agent-1')
  expect(await after(ui, 'model')).toBe('Sonnet 4') // a subagent's model is not the session's
  await ui.unmount()
})

test('effort: a dash before the first request, then the level the main loop asks for', async ($, on) => {
  const { ui } = await startShowing([$, on], ['effort'], undefined, () => engineIs(on))
  expect(await after(ui, 'effort')).toBe('—')
  await step($, 'claude-opus-5-5', 'medium')
  expect(await after(ui, 'effort')).toBe('medium')
  await step($, 'claude-haiku-5-5', 'low', 'agent-1')
  expect(await after(ui, 'effort')).toBe('medium')
  await ui.unmount()
})

test('session name: from each prompt, cut to fit; a dash while the session has none', async ($, on) => {
  const { ui } = await startShowing([$, on], ['title'], undefined, () => engineIs(on))
  expect(await after(ui, 'chat')).toBe('—')
  await $.classic.UserPromptSubmit({ prompt: 'hi', session_id: 's1', transcript_path: '', session_title: 'Fix the login page' } as never)
  expect(await after(ui, 'chat')).toBe('Fix the login page')
  await $.classic.UserPromptSubmit({
    prompt: 'more',
    session_id: 's1',
    transcript_path: '',
    session_title: 'Resume page certifications section and the footer links',
  } as never)
  expect(await after(ui, 'chat')).toBe('Resume page certifications se…')
  await ui.press({ key: 'item-title' })
  expect((await ui.find({ type: 'Box', key: 'details' }))?.text).toMatch(/named “Resume page certifications section and the footer links”/)
  await ui.unmount()
})

test('the three are off until added, in their own groups of the ⚙ pane', async ($, on) => {
  const { ui } = await startShowing([$, on], [], undefined, () => engineIs(on))
  expect(await after(ui, 'model')).toBeUndefined()
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await pane.find({ type: 'Box', key: 'adds-Model' }))?.text).toMatch(/\+ Model.*\+ Effort/s)
  expect((await pane.find({ type: 'Box', key: 'adds-Session' }))?.text).toMatch(/\+ Session name/)
  await pane.press({ key: 'add-model' })
  expect(await after(ui, 'model')).toBe('Opus 5.5')
  await pane.unmount()
  await ui.unmount()
})

test('session name: read from the transcript’s end too, when another plugin keeps the prompt event from usage-bar', async ($, on) => {
  const title = (text: string, type = 'ai-title') =>
    JSON.stringify(type === 'ai-title' ? { type, aiTitle: text, sessionId: 's1' } : { type, customTitle: text, sessionId: 's1' })
  const files: Record<string, string> = { [TRANSCRIPT]: `${title('Usage-bar project handoff')}\n` }
  const { ui, clock } = await startShowing([$, on], ['title'], files, () => {
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
  })
  expect(await after(ui, 'chat')).toBe('Usage-bar project handoff')
  // A later name, then a rename the person gave it: within the 15-second tick, the rename wins over later AI titles.
  files[TRANSCRIPT] += `${'{"type":"user"}\n'.repeat(3)}${title('Pane polish')}\n${title('My chat', 'custom-title')}\n${title('Later AI name')}\n`
  await clock.advance(15_000)
  expect(await after(ui, 'chat')).toBe('My chat')
  await ui.unmount()
})
