import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { NOW, START, storeHolds, textsOf, usageIs } from './kit'

// A chime with a warning and with a limit's reset, off until turned on in the ⚙ pane. Claude Code has no player on
// Windows and WSL, so there Windows' PowerShell plays the file.

const PANE = {
  plugin: 'usage-bar',
  component: 'Pane',
  requestId: 'usage-bar',
  props: { title: 'usage-bar', isFocused: true, bodyColumns: 60, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const
const ON = { sound: true }
const limit = (kind: string, percentUsed: number, minutes = 134) => ({ kind, percentUsed, resetsAt: new Date(NOW + minutes * 60_000).toISOString() })

/** A started session on `platform`; `heard` has each sound played, by file name, `runs` each program started. */
const started = async (
  [$, on]: Parameters<TestBody>,
  { platform = 'wsl', exitCode = 0, store = {}, rateLimits = [] }: { platform?: string; exitCode?: number; store?: object; rateLimits?: object[] },
) => {
  const clock = mock.clock(on, { now: NOW })
  const runs: string[][] = []
  const heard: string[] = []
  const toasts: string[] = []
  const usage = { rateLimits, context: { window: 200_000, percent: 20, tokens: 40_000 } }
  const nameOf = (text: string) => /(\w+)\.wav/.exec(text)?.[1] ?? text
  usageIs(on, 20, undefined, undefined, {}, usage)
  const held = storeHolds(on, undefined, store as Record<string, unknown>)
  on('session.info', () => ({ value: { transcriptPath: '', platform } }) as never)
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', (_, e) => {
    const argv = [...(e as { argv: readonly string[] }).argv]
    if (!/wslpath|powershell/.test(argv[0] ?? '')) return { value: { exitCode: 1, stdout: '', stderr: '' } } as never
    runs.push(argv)
    if (argv[0] === 'wslpath') return { value: { exitCode: 0, stdout: `\\\\wsl\\it's O’B‘‚‛\\${nameOf(argv[2] ?? '')}.wav\n`, stderr: '' } } as never
    heard.push(nameOf(argv.at(-1) ?? ''))
    return { value: { exitCode, stdout: '', stderr: exitCode === 0 ? '' : 'no device' } } as never
  })
  on('audio.play', (_, e) => {
    heard.push(nameOf(JSON.stringify(e)))
    return { value: undefined } as never
  })
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: unknown }).text))
    return { value: undefined } as never
  })
  await $.session.start(START)
  const settled = () => clock.advance(15_000) // the next check; the sound of the one before it has played by then
  return { runs, heard, toasts, usage, held, clock, settled }
}

test('off until turned on: a warning is silent', async ($, on) => {
  const { heard, toasts, settled } = await started([$, on], { rateLimits: [limit('five_hour', 85)] })
  await settled()
  expect(toasts.length).toBe(1)
  expect(heard).toEqual([])
})

test('on: a warning chimes once', async ($, on) => {
  const { heard, settled } = await started([$, on], { store: ON, rateLimits: [limit('five_hour', 85)] })
  await settled()
  await settled()
  expect(heard).toEqual(['warning'])
})

test('two warnings at once: one chime', async ($, on) => {
  const { heard, toasts, settled } = await started([$, on], { store: ON, rateLimits: [limit('five_hour', 85), limit('seven_day', 90)] })
  await settled()
  expect(toasts.length).toBe(2)
  expect(heard).toEqual(['warning'])
})

test('the context’s warning chimes too', async ($, on) => {
  const { heard, usage, settled } = await started([$, on], { store: ON })
  usage.context = { window: 200_000, percent: 85, tokens: 170_000 }
  await settled()
  await settled()
  expect(heard).toEqual(['warning'])
})

test('warnings turned off: no chime for them', async ($, on) => {
  const { heard, settled } = await started([$, on], { store: { ...ON, warnings: false }, rateLimits: [limit('five_hour', 85)] })
  await settled()
  expect(heard).toEqual([])
})

test('a limit’s reset has its own sound, played by one of the open sessions', async ($, on) => {
  const { heard, toasts, held, settled } = await started([$, on], { store: ON, rateLimits: [limit('five_hour', 40, 0.4)] })
  await settled()
  expect(heard).toEqual([])
  await settled()
  await settled()
  expect(toasts.length).toBe(1)
  expect(heard).toEqual(['reset'])
  expect(held.valueOf_('warned-chime-five_hour')).toBe(NOW + 24_000)
})

test('another session played the reset: this one shows its toast, silent', async ($, on) => {
  const { heard, toasts, settled } = await started([$, on], {
    store: { ...ON, 'warned-chime-five_hour': NOW + 24_000 },
    rateLimits: [limit('five_hour', 40, 0.4)],
  })
  await settled()
  await settled()
  await settled()
  expect(toasts.length).toBe(1)
  expect(heard).toEqual([])
})

test('the ⚙ pane’s switch: on is kept and lets you hear it; off is silent', async ($, on) => {
  const { heard, toasts, held } = await started([$, on], {})
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const words = async () => (await textsOf(pane)).map(t => t.text).join(' ')
  expect(await words()).toMatch(/Off: no chime with a warning/)
  await pane.press({ key: 'sound' })
  expect(held.valueOf_('sound')).toBe(true)
  expect(await words()).toMatch(/On: a chime with a warning/)
  expect(heard).toEqual(['warning'])
  await pane.press({ key: 'sound' })
  expect(held.valueOf_('sound')).toBe(false)
  expect(heard).toEqual(['warning'])
  await pane.press({ key: 'sound-play' }) // to try it while it is off
  expect(heard).toEqual(['warning', 'warning'])
  expect(toasts).toEqual([])
  await pane.unmount()
})

test('turned on in another session: this one’s pane says so', async ($, on) => {
  const { held, settled } = await started([$, on], {})
  const pane = await $.ui.mount({ ...PANE, surface: 'vscode' })
  held.put('sound', true)
  await settled()
  expect((await pane.find({ type: 'Button', key: 'sound' }))?.text).toBe('Turn off')
  await pane.unmount()
})

test('a background run, which no app shows: no message, no chime, and the warning is left for a session that is seen', async ($, on) => {
  const apps: string[] = []
  on('session.surfaces', () => ({ value: [...apps] }) as never)
  const { heard, toasts, held, settled } = await started([$, on], { store: ON, rateLimits: [limit('five_hour', 85), limit('seven_day', 40, 0.4)] })
  await settled()
  await settled()
  expect(toasts).toEqual([])
  expect(held.valueOf_('warned-five_hour')).toBeUndefined()
  apps.push('vscode') // VS Code attaches a moment after the start
  await settled()
  await settled()
  expect(toasts.length).toBe(1)
  expect(heard).toEqual(['warning'])
})

/** Presses “Play it”. */
const tried = async (args: Parameters<TestBody>, setup: { platform: string; exitCode?: number }) => {
  const session = await started(args, setup)
  const pane = await args[0].ui.mount({ ...PANE, surface: 'vscode' })
  await pane.press({ key: 'sound-play' })
  await pane.unmount()
  return session
}

test('WSL: Windows plays it, by its Windows path', async ($, on) => {
  const { runs } = await tried([$, on], { platform: 'wsl' })
  expect(runs.map(argv => argv[0])).toEqual(['wslpath', '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'])
  expect(runs[1]?.at(-1)).toContain("'\\\\wsl\\it''s O’’B‘‘‚‚‛‛\\warning.wav'")
})

test('Windows: PowerShell plays it, with no path to translate', async ($, on) => {
  const { runs } = await tried([$, on], { platform: 'windows' })
  expect(runs.map(argv => argv[0])).toEqual(['powershell.exe'])
})

test('a Mac: Claude Code plays it', async ($, on) => {
  const { runs, heard, toasts } = await tried([$, on], { platform: 'macos' })
  expect(runs).toEqual([])
  expect(heard).toEqual(['warning'])
  expect(toasts).toEqual([])
})

test('no sound to hear: trying it says why', async ($, on) => {
  const { toasts } = await tried([$, on], { platform: 'wsl', exitCode: 1 })
  expect(toasts).toEqual(['The sound could not play: no device'])
})

test('Linux: trying it says there is none', async ($, on) => {
  const { toasts } = await tried([$, on], { platform: 'linux' })
  expect(toasts).toEqual(['Claude Code has no sound on Linux.'])
})
