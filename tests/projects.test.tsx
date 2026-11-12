import { describe, expect, mock, test } from 'claude-code/testing'
import type { FsEntry, On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

// Projects tab (design 001): a fake ~/.claude/projects on Windows, system commands answered by the test.

const SURFACES = ['terminal', 'desktop'] as const
const HOME = 'C:\\Users\\u'
const ROOT = `${HOME}\\.claude\\projects`
const TRASH = `${HOME}\\.claude\\hollow-trash`
const CWD = 'C:\\work\\app'
const CURRENT = 'cur-1111'

const PANE = {
  plugin: 'hollow-mod',
  component: 'Pane',
  requestId: 'hollow',
  props: { title: 'hollow-mod', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const file = (name: string, mtimeMs: number, size = 2048): FsEntry => ({ name, kind: 'file', size, mtimeMs, isLink: false }) as FsEntry
const dir = (name: string): FsEntry => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false }) as FsEntry

const TREE: Record<string, FsEntry[]> = {
  [ROOT]: [dir('C--work-app'), dir('D--other'), dir('C--Users-u-AppData-Local-Claude-Data-x-scratch-workspaces-1-scratch-2026'), dir('empty')],
  [`${ROOT}\\C--work-app`]: [file('old-2222.jsonl', 300), file(`${CURRENT}.jsonl`, 500, 3 << 20), dir('memory'), dir('old-2222')],
  [`${ROOT}\\D--other`]: [file('oth-3333.jsonl', 400), dir('oth-3333'), dir('memory')],
  [`${ROOT}\\C--Users-u-AppData-Local-Claude-Data-x-scratch-workspaces-1-scratch-2026`]: [file('scr-4444.jsonl', 100)],
  [`${ROOT}\\empty`]: [dir('memory')],
  [TRASH]: [dir('C--work-app'), dir('D--gone')],
  [`${TRASH}\\C--work-app`]: [file('del-5555.jsonl', 700), dir('del-5555'), file('old-2222.jsonl.20261110120000', 650)],
  [`${TRASH}\\D--gone`]: [file('g-6666.jsonl', 600)],
}

/** What each transcript holds for the scan: cwd, last custom-title, last prompt. */
const META: Record<string, { cwd: string; title?: string; prompt?: string }> = {
  [`${ROOT}\\C--work-app\\old-2222.jsonl`]: { cwd: CWD, title: 'Old work', prompt: 'fix the thing' },
  [`${ROOT}\\C--work-app\\${CURRENT}.jsonl`]: { cwd: CWD, prompt: 'build the "projects" tab\nplease' },
  [`${ROOT}\\D--other\\oth-3333.jsonl`]: { cwd: 'D:\\other', prompt: 'other prompt' },
  [`${ROOT}\\C--Users-u-AppData-Local-Claude-Data-x-scratch-workspaces-1-scratch-2026\\scr-4444.jsonl`]: { cwd: 'C:\\scratch' },
  [`${TRASH}\\C--work-app\\del-5555.jsonl`]: { cwd: CWD, title: 'Deleted work' },
  [`${TRASH}\\C--work-app\\old-2222.jsonl.20261110120000`]: { cwd: CWD, prompt: 'older copy' },
  [`${TRASH}\\D--gone\\g-6666.jsonl`]: { cwd: 'D:\\gone', prompt: 'gone prompt' },
}

type Ran = { kind: 'scan' | 'move' | 'restore' | 'purge' | 'append' | 'empty' | 'other'; argv: readonly string[]; stdin: string[] }

const frag = (k: string, v: string) => `${JSON.stringify(k)}:${JSON.stringify(v)}`

/** Mocks the world beneath the plugin and returns the system commands it ran. */
function world(on: On, opts: { commands?: string[]; refuses?: string[] } = {}) {
  const clock = mock.clock(on, { now: 1000 })
  mock.store(on)
  mock.env(on, { USERPROFILE: HOME, HOME: '/unused' })
  const ran: Ran[] = []
  const copied: string[] = []
  const runs: { command: string; args: string }[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }))
  on('session.id', () => ({ value: CURRENT }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.copy', (_, e) => {
    copied.push(e.text)
    return { value: { isCopied: true as const } }
  })
  on('fs.list', (_, e) => {
    const list = TREE[e.path]
    return { value: list ?? [] }
  })
  on('fs.exists', (_, e) => {
    const i = e.path.lastIndexOf('\\')
    return { value: e.path === TRASH || e.path === ROOT || (TREE[e.path.slice(0, i)] ?? []).some(x => x.name === e.path.slice(i + 1)) }
  })
  on('command.list', () => ({
    value: (opts.commands ?? ['clear', 'rename']).map(name => ({ name, description: name, source: 'builtin' as const })),
  }))
  on('command.run', (_, e) => {
    if (opts.refuses?.includes(e.command)) throw new Error(`Unknown command: /${e.command}`)
    runs.push({ command: e.command, args: e.args ?? '' })
    return { text: 'ok' }
  })
  on('process.run', (_, e) => {
    const script = e.argv[e.argv.length - 1] ?? ''
    const stdin = (e.init?.stdin ?? '').split('\n').filter(Boolean)
    const kind: Ran['kind'] = script.includes('$restore=1') ? 'restore' : script.includes('StartsWith') ? 'purge' : script.includes('Select-String') ? 'scan' : script.includes('Move-Item') ? 'move' : script.includes('Seek') ? 'append' : script.includes('Remove-Item') ? 'empty' : 'other'
    ran.push({ kind, argv: e.argv, stdin })
    let stdout = ''
    if (kind === 'scan') {
      const [mode, ...files] = stdin
      for (const f of files) {
        const m = META[f]
        stdout += `F\t${f}\r\n`
        if (m) stdout += `C\t${frag('cwd', m.cwd)}\r\n`
        if (m && mode === 'titles') {
          if (m.title) stdout += `T\t${frag('customTitle', m.title)}\r\n`
          if (m.prompt) stdout += `P\t${frag('lastPrompt', m.prompt)}\r\n`
        }
      }
    }
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { ran, copied, runs, clock }
}

const start = ($: Engine) => $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })
const cmd = ($: Engine, command: string, args: string) =>
  $.command.run({ command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })

describe('projects tab', () => {
  test('lists projects newest first, hides scratch and empty folders, on both surfaces', async ($, on) => {
    const { ran } = world(on)
    await start($)
    const r = await cmd($, 'hollow-projects', '')
    expect(String((r as { text?: unknown }).text)).toBe('Projects tab opened (3 projects).')
    // one scan for every project's newest transcript, in cwd mode
    const scans = ran.filter(x => x.kind === 'scan')
    expect(scans.length).toBe(1)
    expect(scans[0]!.stdin[0]).toBe('cwd')
    expect(scans[0]!.argv[0]).toBe('powershell.exe')
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
      const iApp = texts.indexOf('● app')
      const iOther = texts.indexOf('  other')
      expect([surface, iApp >= 0, iOther > iApp]).toEqual([surface, true, true])
      expect([surface, texts.includes('C:\\work\\app'), texts.includes('D:\\other'), texts.includes('2 sessions')]).toEqual([surface, true, true, true])
      const scratchKey = 'proj-C--Users-u-AppData-Local-Claude-Data-x-scratch-workspaces-1-scratch-2026'
      expect((await ui.find({ key: scratchKey })) === undefined).toBe(true)
      expect((await ui.find({ text: /\(\+1 scratch hidden\)/ })) !== undefined).toBe(true)
      await ui.press({ key: 'proj-scratch' })
      expect((await ui.find({ key: scratchKey })) !== undefined).toBe(true)
      await ui.press({ key: 'proj-scratch' })
      await ui.unmount()
    }
    // paths are cached: a refresh scans nothing new
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'proj-refresh' })
    expect(ran.filter(x => x.kind === 'scan').length).toBe(1)
    await ui.unmount()
  })

  test('sessions of a project: titles from custom-title, then last prompt; current marked and not deletable', async ($, on) => {
    const { ran } = world(on)
    await start($)
    await cmd($, 'hollow-projects', '')
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'proj-C--work-app' })
      expect(ran.at(-1)!.stdin[0]).toBe('titles')
      const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
      const iCur = texts.findIndex(t => t.includes('build the "projects" tab please'))
      const iOld = texts.findIndex(t => t.endsWith('Old work'))
      expect([surface, iCur >= 0, iOld > iCur]).toEqual([surface, true, true])
      expect(texts[iCur]!.startsWith('● ')).toBe(true)
      // actions show only for the selected session
      expect((await ui.find({ key: 'del-old-2222' })) === undefined).toBe(true)
      await ui.press({ key: `sel-${CURRENT}` })
      expect((await ui.find({ key: `rename-${CURRENT}` })) !== undefined).toBe(true)
      expect((await ui.find({ key: `del-${CURRENT}` })) === undefined).toBe(true)
      expect((await ui.find({ key: `resume-${CURRENT}` })) === undefined).toBe(true)
      await ui.press({ key: 'sel-old-2222' })
      expect((await ui.find({ key: 'del-old-2222' })) !== undefined).toBe(true)
      expect((await ui.find({ key: `rename-${CURRENT}` })) === undefined).toBe(true)
      expect((await ui.find({ text: /3\.0 MB/ })) !== undefined).toBe(true)
      expect((await ui.find({ key: 'proj-new' })) === undefined).toBe(true)
      await ui.press({ key: 'proj-back' })
      expect((await ui.find({ key: 'proj-D--other' })) !== undefined).toBe(true)
      await ui.unmount()
    }
  })

  test('delete asks once and moves the transcript and its folder to the trash, never memory/', async ($, on) => {
    const { ran } = world(on)
    await start($)
    await cmd($, 'hollow-projects', '')
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'proj-C--work-app' })
    await ui.press({ key: 'sel-old-2222' })
    await ui.press({ key: 'del-old-2222' })
    expect(ran.some(x => x.kind === 'move')).toBe(false)
    expect((await ui.find({ text: /Delete «Old work»\?/ })) !== undefined).toBe(true)
    expect((await ui.find({ key: 'del-yes' })) === undefined).toBe(true)
    await ui.press({ key: 'del-confirm' })
    const moves = ran.filter(x => x.kind === 'move')
    expect(moves.length).toBe(1)
    expect(moves[0]!.stdin).toEqual([`${TRASH}\\C--work-app`, `${ROOT}\\C--work-app\\old-2222.jsonl`, `${ROOT}\\C--work-app\\old-2222`])
    expect(moves[0]!.stdin.some(l => /memory/i.test(l))).toBe(false)
    expect((await ui.find({ key: 'del-old-2222' })) === undefined).toBe(true)
    expect((await ui.find({ text: /moved to/ })) !== undefined).toBe(true)
    await ui.unmount()
  })

  test('cancelling a delete moves nothing; empty trash has its own confirm', async ($, on) => {
    const { ran } = world(on)
    await start($)
    await cmd($, 'hollow-projects', '')
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'proj-C--work-app' })
    await ui.press({ key: 'sel-old-2222' })
    await ui.press({ key: 'del-old-2222' })
    await ui.press({ key: 'del-no' })
    expect((await ui.find({ key: 'del-confirm' })) === undefined).toBe(true)
    await ui.press({ key: 'proj-back' })
    await ui.press({ key: 'trash-open' })
    await ui.press({ key: 'trash-empty' })
    expect(ran.some(x => x.kind === 'empty')).toBe(false)
    await ui.press({ key: 'trash-no' })
    await ui.press({ key: 'trash-empty' })
    await ui.press({ key: 'trash-yes' })
    const empties = ran.filter(x => x.kind === 'empty')
    expect(empties.map(x => x.stdin)).toEqual([[TRASH]])
    expect(ran.some(x => x.kind === 'move')).toBe(false)
    expect((await ui.find({ text: /Trash emptied/ })) !== undefined).toBe(true)
    await ui.unmount()
  })

  test('rename: another session appends a custom-title line; the current one goes through /rename', async ($, on) => {
    const { ran, runs, clock } = world(on)
    await start($)
    await cmd($, 'hollow-projects', '')
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'proj-C--work-app' })
      await ui.press({ key: 'sel-old-2222' })
      await ui.press({ key: 'rename-old-2222' })
      await ui.input({ key: 'rename-input', text: 'Brand new' })
      const app = ran.filter(x => x.kind === 'append').at(-1)!
      expect(app.stdin[0]).toBe(`${ROOT}\\C--work-app\\old-2222.jsonl`)
      expect(JSON.parse(app.stdin[1]!)).toEqual({ type: 'custom-title', customTitle: 'Brand new', sessionId: 'old-2222' })
      expect([surface, 'retitled', (await ui.find({ type: 'Text', text: /Brand new$/ })) !== undefined]).toEqual([surface, 'retitled', true])
      await ui.press({ key: 'proj-back' })
      await ui.unmount()
    }
    const appends = ran.filter(x => x.kind === 'append').length
    const r = await cmd($, 'hollow-rename', `${CURRENT} My session`)
    expect(String((r as { text?: unknown }).text)).toBe('Renaming the current session to «My session» (via /rename).')
    await clock.advance(0)
    expect(runs).toContainEqual({ command: 'rename', args: 'My session' })
    expect(ran.filter(x => x.kind === 'append').length).toBe(appends)
    const bad = await cmd($, 'hollow-rename', '../x y')
    expect(String((bad as { text?: unknown }).text)).toBe('Invalid session id.')
    const usage = await cmd($, 'hollow-rename', '')
    expect(String((usage as { text?: unknown }).text).startsWith('Usage')).toBe(true)
  })

  test('resume runs /resume straight away even when it is not listed; new session copies without /cd', async ($, on) => {
    const { copied, runs } = world(on, { commands: ['clear', 'rename'] })
    await start($)
    await cmd($, 'hollow-projects', '')
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'proj-D--other' })
    await ui.press({ key: 'sel-oth-3333' })
    await ui.press({ key: 'resume-oth-3333' })
    expect(runs.filter(x => x.command === 'resume')).toEqual([{ command: 'resume', args: 'oth-3333' }])
    expect(copied).toEqual([])
    expect((await ui.find({ text: /Resuming «other prompt»…/ })) !== undefined).toBe(true)
    await ui.press({ key: 'proj-new' })
    expect(copied.at(-1)).toBe('cd "D:\\other"; claude')
    expect((await ui.find({ text: /Copied to the clipboard/ })) !== undefined).toBe(true)
    expect(runs.some(x => x.command === 'cd')).toBe(false)
    await ui.unmount()
  })

  test('with /cd and /resume available: new session asks first, then runs /cd and /clear; resume runs /resume', async ($, on) => {
    const { copied, runs } = world(on, { commands: ['cd', 'clear', 'rename', 'resume'] })
    await start($)
    await cmd($, 'hollow-projects', '')
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'proj-D--other' })
    await ui.press({ key: 'proj-new' })
    expect(runs.some(x => x.command === 'cd')).toBe(false)
    await ui.press({ key: 'new-yes' })
    expect(runs.filter(x => x.command === 'cd' || x.command === 'clear')).toEqual([
      { command: 'cd', args: 'D:\\other' },
      { command: 'clear', args: '' },
    ])
    await ui.press({ key: 'proj-back' })
    await ui.press({ key: 'proj-C--work-app' })
    await ui.press({ key: 'sel-old-2222' })
    await ui.press({ key: 'resume-old-2222' })
    expect(runs.some(x => x.command === 'resume' && x.args === 'old-2222')).toBe(true)
    expect(copied).toEqual([])
    await ui.unmount()
  })

  test('remove project: asks once, moves every session and its folder to the trash, keeps memory/, never the current project', async ($, on) => {
    const { ran } = world(on)
    await start($)
    await cmd($, 'hollow-projects', '')
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'proj-C--work-app' })
    expect((await ui.find({ key: 'proj-remove' })) === undefined).toBe(true)
    await ui.press({ key: 'proj-back' })
    await ui.press({ key: 'proj-D--other' })
    await ui.press({ key: 'proj-remove' })
    await ui.press({ key: 'remove-no' })
    expect((await ui.find({ key: 'remove-confirm' })) === undefined).toBe(true)
    expect(ran.some(x => x.kind === 'move')).toBe(false)
    await ui.press({ key: 'proj-remove' })
    expect((await ui.find({ key: 'remove-yes' })) === undefined).toBe(true)
    await ui.press({ key: 'remove-confirm' })
    const moves = ran.filter(x => x.kind === 'move')
    expect(moves.map(x => x.stdin)).toEqual([[`${TRASH}\\D--other`, `${ROOT}\\D--other\\oth-3333.jsonl`, `${ROOT}\\D--other\\oth-3333`]])
    expect((await ui.find({ text: /Project moved to the trash \(1 session; memory\/ kept\)/ })) !== undefined).toBe(true)
    expect((await ui.find({ key: 'proj-D--other' })) === undefined).toBe(true)
    await ui.unmount()
  })

  test('trash: lists items with titles, restores (never overwriting), deletes for good after a confirm', async ($, on) => {
    const { ran } = world(on)
    await start($)
    const r = await cmd($, 'hollow-trash', '')
    expect(String((r as { text?: unknown }).text)).toBe('Trash opened (3 items).')
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
      const iApp = texts.indexOf('C:\\work\\app')
      const iGone = texts.indexOf('D:\\gone')
      expect([surface, iApp >= 0, iGone > iApp]).toEqual([surface, true, true])
      expect(texts.some(t => t.includes('Deleted work'))).toBe(true)
      expect(texts.some(t => t.includes('older copy'))).toBe(true)
      await ui.unmount()
    }
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    // a newer copy already exists in the project: refused, nothing moved
    expect((await ui.find({ key: 'trestore-C--work-app/del-5555' })) === undefined).toBe(true)
    await ui.press({ key: 'tsel-C--work-app/old-2222.20261110120000' })
    await ui.press({ key: 'trestore-C--work-app/old-2222.20261110120000' })
    expect(ran.some(x => x.kind === 'restore')).toBe(false)
    expect((await ui.find({ text: /old-2222\.jsonl already exists/ })) !== undefined).toBe(true)
    // a session and its folder go back, collision suffix stripped
    await ui.press({ key: 'tsel-C--work-app/del-5555' })
    await ui.press({ key: 'trestore-C--work-app/del-5555' })
    expect(ran.filter(x => x.kind === 'restore').map(x => x.stdin)).toEqual([
      [`${TRASH}\\C--work-app\\del-5555.jsonl`, `${ROOT}\\C--work-app\\del-5555.jsonl`, `${TRASH}\\C--work-app\\del-5555`, `${ROOT}\\C--work-app\\del-5555`],
    ])
    expect((await ui.find({ text: /Restored 1 session to C:\\work\\app/ })) !== undefined).toBe(true)
    // delete forever: confirm first, cancel works
    await ui.press({ key: 'tsel-D--gone/g-6666' })
    await ui.press({ key: 'tpurge-D--gone/g-6666' })
    expect(ran.some(x => x.kind === 'purge')).toBe(false)
    expect((await ui.find({ text: /cannot be undone/ })) !== undefined).toBe(true)
    await ui.press({ key: 'purge-no' })
    expect((await ui.find({ key: 'purge-yes' })) === undefined).toBe(true)
    await ui.press({ key: 'tpurge-D--gone/g-6666' })
    await ui.press({ key: 'purge-yes' })
    expect(ran.filter(x => x.kind === 'purge').at(-1)!.stdin).toEqual([TRASH, `${TRASH}\\D--gone\\g-6666.jsonl`])
    // a whole folder
    await ui.press({ key: 'tpurge-D--gone' })
    await ui.press({ key: 'purge-yes' })
    expect(ran.filter(x => x.kind === 'purge').at(-1)!.stdin).toEqual([TRASH, `${TRASH}\\D--gone`])
    await ui.press({ key: 'trestore-D--gone' })
    expect(ran.filter(x => x.kind === 'restore').at(-1)!.stdin).toEqual([`${TRASH}\\D--gone\\g-6666.jsonl`, `${ROOT}\\D--gone\\g-6666.jsonl`])
    expect(ran.some(x => x.kind === 'empty')).toBe(false)
    // back to the list, and in again from its Trash button
    await ui.press({ key: 'trash-back' })
    expect((await ui.find({ key: 'proj-C--work-app' })) !== undefined).toBe(true)
    await ui.press({ key: 'trash-open' })
    expect((await ui.find({ key: 'trash-back' })) !== undefined).toBe(true)
    await ui.unmount()
  })

  test('wide pane: projects on the left and sessions on the right; trash groups fold', async ($, on) => {
    world(on)
    await start($)
    await cmd($, 'hollow-projects', '')
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 150 }, surface })
      await ui.press({ key: 'proj-C--work-app' })
      expect([surface, (await ui.find({ key: 'proj-D--other' })) !== undefined, (await ui.find({ key: 'sel-old-2222' })) !== undefined]).toEqual([surface, true, true])
      // pressing another project in the left column switches the right side
      await ui.press({ key: 'proj-D--other' })
      expect((await ui.find({ key: 'sel-oth-3333' })) !== undefined).toBe(true)
      await ui.press({ key: 'proj-back' })
      await ui.unmount()
    }
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ key: 'trash-open' }))?.props.label).toBe('Trash (3)')
    await ui.press({ key: 'trash-open' })
    expect((await ui.find({ key: 'tsel-D--gone/g-6666' })) !== undefined).toBe(true)
    await ui.press({ key: 'tfold-D--gone' })
    expect((await ui.find({ key: 'tsel-D--gone/g-6666' })) === undefined).toBe(true)
    await ui.press({ key: 'tfold-D--gone' })
    expect((await ui.find({ key: 'tsel-D--gone/g-6666' })) !== undefined).toBe(true)
    await ui.unmount()
  })

  test('resume: /cd first for another project when /cd exists; copies the command only when the host refuses', async ($, on) => {
    const a = world(on, { commands: ['cd', 'clear'], refuses: [] })
    await start($)
    await cmd($, 'hollow-projects', '')
    let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'proj-D--other' })
    await ui.press({ key: 'sel-oth-3333' })
    await ui.press({ key: 'resume-oth-3333' })
    expect(a.runs.filter(x => x.command === 'cd' || x.command === 'resume')).toEqual([
      { command: 'cd', args: 'D:\\other' },
      { command: 'resume', args: 'oth-3333' },
    ])
    expect(a.copied).toEqual([])
    await ui.unmount()
  })

  test('resume falls back to copying the terminal command when the host has no /resume', async ($, on) => {
    const { copied, runs } = world(on, { commands: ['clear'], refuses: ['resume'] })
    await start($)
    await cmd($, 'hollow-projects', '')
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'proj-C--work-app' })
    await ui.press({ key: 'sel-old-2222' })
    await ui.press({ key: 'resume-old-2222' })
    expect(runs.some(x => x.command === 'resume')).toBe(false)
    expect(copied).toEqual(['claude --resume old-2222'])
    const shown = (await ui.findAll({ type: 'Text' })).map(t => t.text).find(t => t.startsWith('Could not resume here'))
    expect(shown?.endsWith('Copied to the clipboard: claude --resume old-2222')).toBe(true)
    await ui.unmount()
  })
})
