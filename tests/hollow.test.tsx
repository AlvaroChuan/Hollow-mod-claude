import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

const SURFACES = ['terminal', 'desktop'] as const

const BAND = {
  plugin: 'hollow-mod',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 140, scroll: { offset: 0, bodyRows: 4 }, view: {} },
} as const

const PANE = {
  plugin: 'hollow-mod',
  component: 'Pane',
  requestId: 'hollow',
  props: { title: 'hollow-mod', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const


const run = (cmd: string) => ({ tool: 'Bash', tool_use_id: 'tu1', command: cmd }) as const

/** Clock and store in memory, and every tool beneath the plugin answering "ok". */
const setup = (on: On) => {
  mock.clock(on)
  mock.store(on)
  on('tool.call', () => ({ result: { stdout: 'ok', stderr: '' } }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
}

/** Runs a slash command as the person typing it at the prompt. */
const cmd = ($: Engine, command: string, args: string) =>
  $.command.run({ command, args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })

async function ranCommand($: Engine, cmd: string): Promise<string> {
  const r = await $.tool.call(run(cmd))
  return String((r as { result?: { stdout?: string } }).result?.stdout ?? '')
}

describe('git-guard', () => {
  test('strips Co-Authored-By from a heredoc', async ($, on) => {
    on('tool.call', { tool: 'Bash' }, ($, e) => ({ result: { stdout: e.command, stderr: '' } }))
    const cmd = `git commit -m "$(cat <<'EOF'\nfeat: x\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nEOF\n)"`
    const out = await ranCommand($, cmd)
    expect(out.includes('Co-Authored-By')).toBe(false)
    expect(out.includes('feat: x')).toBe(true)
    expect(out.endsWith(')"')).toBe(true)
  })

  test('git global options and multiple -m', async ($, on) => {
    on('tool.call', { tool: 'Bash' }, ($, e) => ({ result: { stdout: e.command, stderr: '' } }))
    const out = await ranCommand($, 'git -c user.name=t commit -m "fix" -m "Co-Authored-By: Claude <noreply@anthropic.com>"')
    expect(out).toBe('git -c user.name=t commit -m "fix"')
  })

  test('PR body with 🤖 keeps its quotes', async ($, on) => {
    on('tool.call', { tool: 'Bash' }, ($, e) => ({ result: { stdout: e.command, stderr: '' } }))
    const out = await ranCommand($, 'gh pr create --title "T" --body "Resumen\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)"')
    expect(out).toBe('gh pr create --title "T" --body "Resumen"')
  })

  test('leaves non-git commands alone', async ($, on) => {
    on('tool.call', { tool: 'Bash' }, ($, e) => ({ result: { stdout: e.command, stderr: '' } }))
    const cmd = 'echo "Co-Authored-By: Claude"'
    expect(await ranCommand($, cmd)).toBe(cmd)
    const msg = 'git commit -m "feat: claude integration"'
    expect(await ranCommand($, msg)).toBe(msg)
    const echoed = 'echo git commit -m "a" -m "Co-Authored-By: Claude <noreply@anthropic.com>"'
    expect(await ranCommand($, echoed)).toBe(echoed)
  })

  test('cleans git after && and with an executable path', async ($, on) => {
    on('tool.call', { tool: 'Bash' }, ($, e) => ({ result: { stdout: e.command, stderr: '' } }))
    expect(await ranCommand($, 'cd x && git commit -m "fix" -m "Co-Authored-By: Claude <noreply@anthropic.com>"')).toBe('cd x && git commit -m "fix"')
    expect(await ranCommand($, '& "C:/Git/bin/git.exe" commit -m "fix" -m "Co-Authored-By: Claude <noreply@anthropic.com>"')).toBe(
      '& "C:/Git/bin/git.exe" commit -m "fix"',
    )
  })

  test('engine attribution is emptied for commits and PRs', async $ => {
    expect((await $.attribution.text({ kind: 'commit', text: 'Co-Authored-By: X' })).text).toBe('')
    expect((await $.attribution.text({ kind: 'pr', text: '🤖 Generated' })).text).toBe('')
  })
  test('toggle off keeps attribution; on strips it again', async ($, on) => {
    mock.store(on)
    on('attribution.text', ($, e) => ({ text: e.text }))
    on('tool.call', { tool: 'Bash' }, ($, e) => ({ result: { stdout: e.command, stderr: '' } }))
    const c = 'git commit -m "fix" -m "Co-Authored-By: Claude <noreply@anthropic.com>"'
    const off = await cmd($, 'hollow-gitguard', 'off')
    expect(String((off as { text?: unknown }).text).includes('OFF')).toBe(true)
    expect(await ranCommand($, c)).toBe(c)
    expect((await $.attribution.text({ kind: 'commit', text: 'Co-Authored-By: X' })).text).toBe('Co-Authored-By: X')
    await cmd($, 'hollow-gitguard', 'on')
    expect(await ranCommand($, c)).toBe('git commit -m "fix"')
    expect((await $.attribution.text({ kind: 'commit', text: 'Co-Authored-By: X' })).text).toBe('')
  })
})

describe('headless', () => {
  test('blocks browser and GUI apps; GUI mode allows them', async ($, on) => {
    setup(on)
    await cmd($, 'hollow-headless', 'headless')
    const browser = await $.tool.call({ tool: 'mcp__Claude_Browser__navigate', tool_use_id: 'b1', url: 'x' } as never)
    expect(typeof (browser as { deny?: string }).deny === 'string' || (browser as { isError?: boolean }).isError === true).toBe(true)
    const gui = await $.tool.call(run('Start-Process notepad'))
    expect((gui as { isError?: boolean }).isError === true || 'deny' in gui).toBe(true)
    const unity = await $.tool.call(run('"C:/Unity/Editor/Unity.exe" -projectPath x'))
    expect((unity as { isError?: boolean }).isError === true || 'deny' in unity).toBe(true)
    const batch = await $.tool.call(run('"C:/Unity/Editor/Unity.exe" -batchmode -nographics -projectPath x'))
    expect((batch as { isError?: boolean }).isError === true).toBe(false)
    const npm = await $.tool.call(run('npm start'))
    expect((npm as { isError?: boolean }).isError === true).toBe(false)
    const ver = await $.tool.call(run('code --version'))
    expect((ver as { isError?: boolean }).isError === true || 'deny' in ver).toBe(false)
    const editor = await $.tool.call(run('code .'))
    expect((editor as { isError?: boolean }).isError === true || 'deny' in editor).toBe(true)

    await cmd($, 'hollow-headless', 'gui')
    const again = await $.tool.call(run('Start-Process notepad'))
    expect((again as { isError?: boolean }).isError === true).toBe(false)
  })
})

describe('band and panel', () => {
  test('band shows context, quotas and API cost on both surfaces; no session kind, no badge in GUI mode', async ($, on) => {
    setup(on)
    on('session.measure', () => ({ changed: [] }))
    await $.session.measure({
      context: { percent: 42, tokens: 84_000, window: 200_000 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 30, resetsAt: null },
        { kind: 'seven_day', percentUsed: 55, resetsAt: null },
      ],
      cost: { usd: 1.23 },
    } as never)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface })
      expect(['no kind', (await ui.find({ type: 'Text', text: /^(CODING|NO KIND)$/ })) === undefined]).toEqual(['no kind', true])
      expect(['no GUI badge', (await ui.find({ type: 'Text', text: /^(GUI|HEADLESS)$/ })) === undefined]).toEqual(['no GUI badge', true])
      expect(['ctx', (await ui.find({ type: 'Text', text: /ctx 42%/ })) !== undefined]).toEqual(['ctx', true])
      expect(['5h', (await ui.find({ type: 'Text', text: /5h .*30%/ })) !== undefined]).toEqual(['5h', true])
      expect(['7d', (await ui.find({ type: 'Text', text: /7d .*55%/ })) !== undefined]).toEqual(['7d', true])
      expect(['api', (await ui.find({ type: 'Text', text: /API≈\$1\.23/ })) !== undefined]).toEqual(['api', true])
      await ui.unmount()
    }
  })

  test('token totals are kept per session and restored when returning to it', async ($, on) => {
    setup(on)
    let id = 'session-a'
    on('session.id', () => ({ value: id }))
    on('turn.complete', () => ({ text: '' }))
    const usage = { model: 'm', input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 }
    const turn = (n: string) => $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: n, reason: 'answer', usage } as never)
    const total = async () => {
      const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
      await ui.press({ key: 'tab-usage' })
      const el = await ui.find({ text: /^\S+ tokens · \d+ turns?$/ })
      await ui.unmount()
      return String((el as { text?: unknown } | undefined)?.text ?? '')
    }
    await turn('a1')
    await turn('a2')
    expect(['a', await total()]).toEqual(['a', '200 tokens · 2 turns'])
    id = 'session-b'
    await turn('b1')
    expect(['b', await total()]).toEqual(['b', '100 tokens · 1 turn'])
    id = 'session-a'
    await turn('a3')
    expect(['a again', await total()]).toEqual(['a again', '300 tokens · 3 turns'])
  })

  test('no cost log file is written on turn completion', async ($, on) => {
    setup(on)
    on('session.id', () => ({ value: 's' }))
    const writes: string[] = []
    on('fs.write', ($, e) => {
      writes.push(e.path)
      return { value: undefined }
    })
    on('turn.complete', () => ({ text: '' }))
    const usage = { model: 'm', input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 }
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', usage } as never)
    expect(writes).toEqual([])
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'tab-usage' })
    expect((await ui.find({ text: /^100 tokens/ })) !== undefined).toBe(true)
    await ui.unmount()
  })

  test('GUI is the default: no prompt context; headless adds its rule and badge', async ($, on) => {
    setup(on)
    const contexts: string[][] = []
    on('prompt.submit', ($, e) => {
      contexts.push([...(e.context ?? [])])
      return { text: e.text }
    })
    await $.prompt.submit({ text: 'hello' } as never)
    expect(contexts.at(-1)!.some(c => /hollow-mod|session kind/i.test(c))).toBe(false)
    const gui = await $.tool.call(run('Start-Process notepad'))
    expect((gui as { isError?: boolean }).isError === true || 'deny' in gui).toBe(false)
    await cmd($, 'hollow-headless', 'headless')
    await $.prompt.submit({ text: 'again' } as never)
    expect(contexts.at(-1)!.some(c => c.includes('HEADLESS MODE'))).toBe(true)
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: 'HEADLESS' })) !== undefined).toBe(true)
    await ui.unmount()
    // toggling with no argument goes back to GUI, never to a "no rule" mode
    const back = await cmd($, 'hollow-headless', '')
    expect(String((back as { text?: unknown }).text)).toBe('Apps mode: GUI (default)')
    await $.prompt.submit({ text: 'third' } as never)
    expect(contexts.at(-1)!.some(c => /hollow-mod/i.test(c))).toBe(false)
  })

  test('docs tab picks up the .claude layout, not old root names', async ($, on) => {
    setup(on)
    const file = (name: string, mtimeMs: number) => ({ name, kind: 'file', size: 10, mtimeMs, isLink: false })
    const tree: Record<string, unknown[]> = {
      '.claude': [file('status.md', 5), file('map.md', 4), file('notes.md', 9)],
      '.claude/docs': [file('index.md', 3)],
      '.claude/docs/design': [file('001-projects-tab.md', 2)],
      '.claude/docs/adr': [file('ADR-001-x.md', 1), file('readme.txt', 1)],
      '.': [file('STATUS.md', 8), file('PLAN.md', 7)],
    }
    // the engine resolves a relative path against the working directory: match on the path's end
    on('fs.list', ($, e) => {
      const p = String(e.path).replace(/\\/g, '/')
      const k = Object.keys(tree).find(k => k !== '.' && p.endsWith(`/${k}`))
      return { value: (k ? tree[k] : []) as never }
    })
    mock.env(on, { HOME: '/home/u' })
    on('session.id', () => ({ value: 's' }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('command.register', (_, e) => ({ value: { command: e.name } }))
    await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'tab-docs' })
    const labels = (await ui.findAll({ type: 'Button' })).map(b => String(b.props.label ?? ''))
    const has = (re: RegExp) => labels.some(l => re.test(l))
    expect([has(/\.claude\/status\.md/), has(/\.claude\/map\.md/), has(/docs\/index\.md/), has(/001-projects-tab\.md/), has(/ADR-001-x\.md/)]).toEqual([true, true, true, true, true])
    expect([has(/STATUS\.md/), has(/PLAN\.md/), has(/notes\.md/), has(/readme\.txt/)]).toEqual([false, false, false, false])
    await ui.unmount()
  })

  test('every tab draws on both surfaces', async ($, on) => {
    setup(on)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(['no research tab', (await ui.find({ key: 'tab-research' })) === undefined]).toEqual(['no research tab', true])
      await ui.press({ key: 'tab-usage' })
      expect(['usage', (await ui.find({ text: /API-equivalent cost/ })) !== undefined]).toEqual(['usage', true])
      await ui.press({ key: 'tab-settings' })
      expect(['headless', (await ui.find({ key: 'mode-headless' })) !== undefined]).toEqual(['headless', true])
      expect(['no rule gone', (await ui.find({ key: 'mode-off' })) === undefined]).toEqual(['no rule gone', true])
      expect(['kind gone', (await ui.find({ key: 'kind-coding' })) === undefined]).toEqual(['kind gone', true])
      expect(['guard', (await ui.find({ key: 'guard-off' })) !== undefined]).toEqual(['guard', true])
      await ui.press({ key: 'tab-docs' })
      expect(['docs', (await ui.find({ text: /\.md documents/ })) !== undefined]).toEqual(['docs', true])
      await ui.unmount()
    }
  })

  test('band adapts to its width: labels and bars when wide, bare numbers when narrow, never a mode button', async ($, on) => {
    setup(on)
    on('session.measure', () => ({ changed: [] }))
    await $.session.measure({
      context: { percent: 42, tokens: 84_000, window: 200_000 },
      rateLimits: [{ kind: 'five_hour', percentUsed: 30, resetsAt: null }],
      cost: { usd: 1.23 },
    } as never)
    for (const surface of SURFACES) {
      const at = async (bodyColumns: number) => $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns }, surface })
      const wide = await at(140)
      expect([surface, (await wide.find({ text: /█/ })) !== undefined, (await wide.find({ key: 'hide' })) !== undefined]).toEqual([surface, true, true])
      expect((await wide.find({ key: 'mode' })) === undefined).toBe(true)
      await wide.unmount()
      const normal = await at(80)
      expect([surface, (await normal.find({ text: /ctx 42%/ })) !== undefined, (await normal.find({ text: /█/ })) === undefined]).toEqual([surface, true, true])
      expect((await normal.find({ key: 'hide' })) === undefined).toBe(true)
      await normal.unmount()
      const narrow = await at(50)
      expect([surface, (await narrow.find({ text: /ctx/ })) === undefined, (await narrow.find({ text: /42%/ })) !== undefined]).toEqual([surface, true, true])
      expect((await narrow.find({ key: 'panel' })) !== undefined).toBe(true)
      await narrow.unmount()
    }
  })

  test('panel draws every tab at narrow and wide widths; settings are one row each', async ($, on) => {
    setup(on)
    on('fs.read', () => ({ value: '# Hello' }))
    for (const surface of SURFACES) {
      for (const bodyColumns of [44, 140]) {
        const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface })
        for (const tab of ['docs', 'usage', 'projects', 'settings']) await ui.press({ key: `tab-${tab}` })
        for (const key of ['mode-gui', 'mode-headless', 'guard-on', 'guard-off', 'band-show', 'band-hide']) {
          expect([surface, bodyColumns, key, (await ui.find({ key })) !== undefined]).toEqual([surface, bodyColumns, key, true])
        }
        await ui.press({ key: 'band-hide' })
        await ui.press({ key: 'band-show' })
        await ui.press({ key: 'tab-usage' })
        expect((await ui.find({ text: /^0 tokens · 0 turns$/ })) !== undefined).toBe(true)
        await ui.unmount()
      }
    }
  })
})
