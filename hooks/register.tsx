import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, Register, RenderChildren, RenderSurface } from 'claude-code'

import type {
  HeadlessMode,
  HollowDoc,
  HollowProject,
  HollowSession,
  HollowTab,
  HollowTokens,
  HollowTrashFolder,
  HollowTrashItem,
} from '../types'

type $T = EngineInterface

// ───────────────────────── state ─────────────────────────

const usageA = atom({ plugin: 'hollow-mod', key: 'usage' } as const, null)
const ZERO_TOKENS: HollowTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 }
const tokensA = atom({ plugin: 'hollow-mod', key: 'tokens' } as const, ZERO_TOKENS)
const docsA = atom({ plugin: 'hollow-mod', key: 'docs' } as const, [])
const docSelA = atom({ plugin: 'hollow-mod', key: 'docSelected' } as const, null)
const docRevA = atom({ plugin: 'hollow-mod', key: 'docRev' } as const, 0)
const headlessA = atom({ plugin: 'hollow-mod', key: 'headless' } as const, 'gui')
const gitGuardA = atom({ plugin: 'hollow-mod', key: 'gitGuard' } as const, true)
const tabA = atom({ plugin: 'hollow-mod', key: 'tab' } as const, 'docs')
const bandHiddenA = atom({ plugin: 'hollow-mod', key: 'isBandHidden' } as const, false)

const PANE = 'hollow'
const MIN = 60_000

// module-local (reset on reload; everything durable lives in state/store)
let cwd = ''
/** Session whose token totals are loaded in tokensA. */
let tokensFor = ''

// ───────────────────────── helpers ─────────────────────────

const fmtTok = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${n}`

const bar = (frac: number, width: number) => {
  const f = Math.max(0, Math.min(1, frac))
  const full = Math.round(f * width)
  return '█'.repeat(full) + '░'.repeat(Math.max(0, width - full))
}

const pad2 = (n: number) => String(n).padStart(2, '0')
const hhmm = (ms: number) => {
  const d = new Date(ms)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}
const stamp = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hhmm(ms)}`
}
/** Reset time: HH:MM if within a day, otherwise weekday + HH:MM. */
const resetLabel = (iso: string | null, now: number) => {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  if (t - now < 24 * 60 * MIN) return ` ↻${hhmm(t)}`
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(t).getDay()]
  return ` ↻${day} ${hhmm(t)}`
}
const ago = (now: number, at: number) => {
  const m = Math.round((now - at) / MIN)
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`
}
const pctColor = (p: number, warn: number, crit: number) => (p >= crit ? 'red' : p >= warn ? 'yellow' : undefined)

const sep = () => (cwd.includes('\\') ? '\\' : '/')
const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase()
const abs = (p: string) => (/^([a-zA-Z]:[\\/]|[\\/])/.test(p) ? p : `${cwd}${sep()}${p}`)
const rel = (p: string) => {
  const base = norm(cwd).replace(/\/$/, '') + '/'
  return norm(p).startsWith(base) ? p.slice(base.length) : p
}

// ───────────────────────── git guard ─────────────────────────

// git may carry global options before the subcommand: `git -c k=v -C dir --no-pager commit`.
// Only at command position (start, after ; & | ( or a newline, or PowerShell's `&`), so `echo git commit …` is left alone.
const GIT_TEXT_CMD =
  /(?:^|[;&|\n(])\s*(?:\S*[\\/])?(git(\.exe)?["']?((\s+-[cC]\s+\S+)|(\s+--?[\w-]+(=\S+)?))*\s+(commit|tag|merge|notes)|gh(\.exe)?\s+(pr|release|issue)\s+(create|edit|comment))\b/i
const ATTRIB_LINE =
  /(co-authored-by:.*\b(claude|anthropic|codex|openai|copilot|chatgpt|gpt)\b|noreply@anthropic\.com|generated (with|by) .*\b(claude|codex|copilot|chatgpt)\b|🤖)/i
// Each pattern stops at a quote or line end, so quoting of the command is never broken.
const ATTRIB_INLINE = [
  /[ \t]*Co-Authored-By:[^"'\n]*?\b(claude|anthropic|codex|openai|copilot|chatgpt)\b[^"'\n]*/gi,
  /[ \t]*🤖[^"'\n]*/g,
  /[ \t]*Generated (with|by) \[?(Claude Code|Claude|Codex|Copilot|ChatGPT)\]?(\([^)"'\n]*\))?\.?/gi,
]

/** Strips AI attribution from a git/gh command; returns the input unchanged when nothing matched. */
export function scrubAttribution(cmd: string): string {
  if (!GIT_TEXT_CMD.test(cmd) || !ATTRIB_LINE.test(cmd)) return cmd
  let out = cmd
  for (const re of ATTRIB_INLINE) out = out.replace(re, '')
  return out
    .replace(/\s+-m\s+(""|'')(?=\s|$)/g, '')
    .replace(/\n[ \t]*\n([ \t]*\n)+/g, '\n\n')
    .replace(/(\S)[ \t]*(\n[ \t]*)+(["'])(?=\s|\)|$)/g, '$1$3')
    .replace(/(\n[ \t]*){2,}(?=[A-Z_]*EOF[A-Z0-9_]*[ \t]*(\n|$)|'@|"@)/g, '\n')
}

async function setGitGuard($: $T, on: boolean) {
  await update($, gitGuardA, () => on)
  await $.store.set('gitGuard', on)
}

// ───────────────────────── session tokens ─────────────────────────

// Per-session totals in the plugin store, keyed by transcript id, so a resumed
// session continues its count. Only the most recent sessions are kept.
const TOKENS_KEY = 'tokens'
const TOKENS_KEEP = 50
type TokensMap = Record<string, HollowTokens & { at: number }>

/** Loads the current session's totals into tokensA when the session changed (start, resume, /clear). */
async function syncTokens($: $T) {
  const id = await $.session.id()
  if (id === tokensFor) return
  tokensFor = id
  const map = ((await $.store.get(TOKENS_KEY)) as TokensMap | undefined) ?? {}
  const saved = map[id]
  await update($, tokensA, () =>
    saved
      ? { input: saved.input, output: saved.output, cacheRead: saved.cacheRead, cacheWrite: saved.cacheWrite, turns: saved.turns }
      : ZERO_TOKENS,
  )
}

async function saveTokens($: $T) {
  const t = await read($, tokensA)
  const map = ((await $.store.get(TOKENS_KEY)) as TokensMap | undefined) ?? {}
  map[tokensFor] = { ...t, at: await $.clock.now() }
  const kept = Object.entries(map)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, TOKENS_KEEP)
  await $.store.set(TOKENS_KEY, Object.fromEntries(kept))
}

// ───────────────────────── docs ─────────────────────────

async function saveDocs($: $T) {
  await $.store.set(`docs:${norm(cwd)}`, (await read($, docsA)).slice(0, 60))
}

async function addDoc($: $T, path: string, tool: string) {
  const at = await $.clock.now()
  const p = abs(path)
  await update($, docsA, list => [{ path: p, at, tool }, ...list.filter(d => norm(d.path) !== norm(p))].slice(0, 60))
  const sel = await read($, docSelA)
  if (sel && norm(sel) === norm(p)) await update($, docRevA, n => n + 1)
  await saveDocs($)
}

async function scanDocs($: $T) {
  const stored = ((await $.store.get(`docs:${norm(cwd)}`)) as HollowDoc[] | undefined) ?? []
  const found: HollowDoc[] = [...stored]
  const take = async (dir: string, filter: (n: string) => boolean) => {
    try {
      for (const ent of await $.fs.list(dir)) {
        if (ent.kind === 'file' && filter(ent.name)) {
          const p = abs(dir === '.' ? ent.name : `${dir}${sep()}${ent.name}`)
          if (!found.some(d => norm(d.path) === norm(p))) found.push({ path: p, at: ent.mtimeMs, tool: 'scan' })
        }
      }
    } catch {
      /* missing dir */
    }
  }
  // the project layout: .claude/status.md, map.md, docs/index.md and every design doc, ADR and reference doc
  await take('.claude', n => /^(status|map)\.md$/i.test(n))
  await take(`.claude${sep()}docs`, n => /^index\.md$/i.test(n))
  for (const sub of ['design', 'adr', 'reference']) await take(`.claude${sep()}docs${sep()}${sub}`, n => /\.md$/i.test(n))
  found.sort((a, b) => b.at - a.at)
  await update($, docsA, () => found.slice(0, 60))
}

// ───────────────────────── headless ─────────────────────────

const GUI_TOOL = /^mcp__(Claude_Browser|claude-in-chrome|computer-use|remote-devices)__/
const CMD_POS = String.raw`(?:^|[;&|\n(]\s*|&\s*)`
const GUI_CMD = [
  new RegExp(CMD_POS + String.raw`(start(?!-)\s+(?!-)|Start-Process\b|Invoke-Item\b|ii\s|explorer(\.exe)?\s|xdg-open\s|open\s+(?!-)|code(\.cmd)?\s(?!\s*(-v|-h|--version|--help|--status|--list-extensions|--install-extension|--uninstall-extension)\b))`, 'i'),
  /\bUnity(\.exe)?\b(?![^\n]*-batchmode)/i,
  /\bgodot[\w.]*(\.exe)?["']?\s(?![^\n]*--headless)/i,
  /\b(chrome|msedge|firefox)(\.exe)?["']?\s(?![^\n]*--headless)/i,
]

/** Added to every prompt in headless mode. GUI is the normal behaviour and adds nothing. */
const HEADLESS_CONTEXT =
  'hollow-mod: HEADLESS MODE active. Do not open GUI applications (browsers, editors, Unity/Godot with a window, file explorer). ' +
    'Use headless/batch variants (`--headless`, `-batchmode -nographics`, CLIs, tests). Browser and computer-use tools are blocked.'

// ───────────────────────── projects (design 001, ADR-001, ADR-002) ─────────────────────────

const projectsA = atom({ plugin: 'hollow-mod', key: 'projects' } as const, null)
const projectSelA = atom({ plugin: 'hollow-mod', key: 'projectSel' } as const, null)
const sessionsA = atom({ plugin: 'hollow-mod', key: 'sessions' } as const, [])
const confirmDeleteA = atom({ plugin: 'hollow-mod', key: 'confirmDelete' } as const, null)
const confirmTrashA = atom({ plugin: 'hollow-mod', key: 'confirmTrash' } as const, false)
const renamingA = atom({ plugin: 'hollow-mod', key: 'renaming' } as const, null)
const confirmNewA = atom({ plugin: 'hollow-mod', key: 'confirmNew' } as const, false)
const showScratchA = atom({ plugin: 'hollow-mod', key: 'showScratch' } as const, false)
const projectsPageA = atom({ plugin: 'hollow-mod', key: 'projectsPage' } as const, 0)
const projectsNoteA = atom({ plugin: 'hollow-mod', key: 'projectsNote' } as const, null)
const confirmRemoveA = atom({ plugin: 'hollow-mod', key: 'confirmRemove' } as const, null)
const trashA = atom({ plugin: 'hollow-mod', key: 'trash' } as const, [])
const trashOpenA = atom({ plugin: 'hollow-mod', key: 'isTrashOpen' } as const, false)
const confirmPurgeA = atom({ plugin: 'hollow-mod', key: 'confirmPurge' } as const, null)
const sessionSelA = atom({ plugin: 'hollow-mod', key: 'sessionSel' } as const, null)
const trashSelA = atom({ plugin: 'hollow-mod', key: 'trashSel' } as const, null)
const trashFoldedA = atom({ plugin: 'hollow-mod', key: 'trashFolded' } as const, [])
const trashCountA = atom({ plugin: 'hollow-mod', key: 'trashCount' } as const, 0)

/** Home directory, resolved on session.start from USERPROFILE / HOME. */
let home = ''
let isWin = false

/** Desktop-app scratch workspaces: `…-Claude-Data-…-scratch-…`. */
const SCRATCH = /Claude-Data.*-scratch-/i
/** A session id we are willing to build paths from (never `memory`, never anything with a separator). */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const PATHS_KEY = 'projectPaths'

const join = (...parts: string[]) => parts.join(isWin ? '\\' : '/')
const projectsDir = () => join(home, '.claude', 'projects')
const trashDir = () => join(home, '.claude', 'hollow-trash')
const isSafeId = (id: string) => SAFE_ID.test(id) && id.toLowerCase() !== 'memory'
const baseName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p
const oneLine = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

// System commands (no shell for argv; scripts read their paths from stdin, so nothing is quoted into them).
const PS_HEAD =
  "$ErrorActionPreference='SilentlyContinue';[Console]::InputEncoding=[Text.Encoding]::UTF8;[Console]::OutputEncoding=[Text.Encoding]::UTF8;" +
  '$L=@([Console]::In.ReadToEnd() -split "`r?`n" | Where-Object { $_ });'
const ps = (body: string) => ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_HEAD + body]
const sh = (body: string) => ['sh', '-c', body]

/** stdin: mode (`cwd` | `titles`), then one transcript path per line. Out: `F\tpath`, then `C|T|P\t"key":"value"`. */
const SCAN_PS = String.raw`$mode=$L[0];foreach($f in ($L | Select-Object -Skip 1)){"F` + '`t' + String.raw`$f";` +
  String.raw`$c=Select-String -LiteralPath $f -Encoding UTF8 -Pattern '"cwd":"(?:[^"\\]|\\.)*"' -List | Select-Object -First 1;` +
  String.raw`if($c){"C` + '`t' + String.raw`"+$c.Matches[0].Value};` +
  String.raw`if($mode -eq 'titles'){$t=$null;$p=$null;` +
  String.raw`foreach($m in (Select-String -LiteralPath $f -Encoding UTF8 -Pattern '"(customTitle|lastPrompt)":"(?:[^"\\]|\\.)*"')){` +
  String.raw`if($m.Matches[0].Groups[1].Value -eq 'customTitle'){$t=$m.Matches[0].Value}else{$p=$m.Matches[0].Value}};` +
  String.raw`if($t){"T` + '`t' + String.raw`"+$t};if($p){"P` + '`t' + String.raw`"+$p}}};exit 0`
const SCAN_SH = String.raw`read -r mode; while IFS= read -r f; do [ -n "$f" ] || continue; printf 'F\t%s\n' "$f";
c=$(grep -o -m1 -E '"cwd":"([^"\\]|\\.)*"' "$f" | head -n1); [ -n "$c" ] && printf 'C\t%s\n' "$c";
if [ "$mode" = titles ]; then
t=$(grep -o -E '"customTitle":"([^"\\]|\\.)*"' "$f" | tail -n1); [ -n "$t" ] && printf 'T\t%s\n' "$t";
p=$(grep -o -E '"lastPrompt":"([^"\\]|\\.)*"' "$f" | tail -n1); [ -n "$p" ] && printf 'P\t%s\n' "$p";
fi; done; exit 0`

/** stdin: destination folder, then the paths to move. An existing name in the trash gets a timestamp suffix. */
const MOVE_PS = String.raw`$d=$L[0];New-Item -ItemType Directory -Force -Path $d | Out-Null;` +
  String.raw`foreach($s in ($L | Select-Object -Skip 1)){if(Test-Path -LiteralPath $s){$t=Join-Path $d (Split-Path $s -Leaf);` +
  String.raw`if(Test-Path -LiteralPath $t){$t=$t+'.'+(Get-Date -Format yyyyMMddHHmmss)};Move-Item -LiteralPath $s -Destination $t -ErrorAction Stop}}`
const MOVE_SH = String.raw`set -e; read -r d; mkdir -p "$d"; while IFS= read -r s; do [ -n "$s" ] || continue; [ -e "$s" ] || continue;
t="$d/$(basename "$s")"; [ -e "$t" ] && t="$t.$(date +%Y%m%d%H%M%S)"; mv "$s" "$t"; done`

/** stdin: transcript path, then the JSON line to append (a newline first if the file does not end with one). */
const APPEND_PS = String.raw`$f=$L[0];$line=$L[1];$fs=[IO.File]::Open($f,'Open','ReadWrite');try{$pre='';` +
  String.raw`if($fs.Length -gt 0){[void]$fs.Seek(-1,'End');if($fs.ReadByte() -ne 10){$pre="` + '`n' + String.raw`"}};[void]$fs.Seek(0,'End');` +
  String.raw`$b=(New-Object Text.UTF8Encoding $false).GetBytes($pre+$line+"` + '`n' + String.raw`");$fs.Write($b,0,$b.Length)}finally{$fs.Close()}`
const APPEND_SH = String.raw`set -e; IFS= read -r f; IFS= read -r line; [ -f "$f" ]; [ -n "$(tail -c1 "$f")" ] && printf '\n' >> "$f"; printf '%s\n' "$line" >> "$f"`

/** stdin: the trash folder. */
const EMPTY_PS = String.raw`$d=$L[0];if((Split-Path $d -Leaf) -eq 'hollow-trash' -and (Test-Path -LiteralPath $d)){Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction Stop}`
const EMPTY_SH = String.raw`set -e; IFS= read -r d; [ "$(basename "$d")" = hollow-trash ] && rm -rf -- "$d"; exit 0`

/** stdin: pairs of lines, trash path then destination. Fails on the first destination that already exists. */
const RESTORE_PS = String.raw`$restore=1;for($i=0;$i+1 -lt $L.Count;$i+=2){$s=$L[$i];$t=$L[$i+1];if(-not (Test-Path -LiteralPath $s)){continue};` +
  String.raw`if(Test-Path -LiteralPath $t){[Console]::Error.WriteLine('exists: '+$t);exit 3};` +
  String.raw`New-Item -ItemType Directory -Force -Path (Split-Path $t -Parent) | Out-Null;Move-Item -LiteralPath $s -Destination $t -ErrorAction Stop}`
const RESTORE_SH = String.raw`set -e; while IFS= read -r s && IFS= read -r t; do [ -e "$s" ] || continue;
if [ -e "$t" ]; then echo "exists: $t" >&2; exit 3; fi; mkdir -p "$(dirname "$t")"; mv "$s" "$t"; done`

/** stdin: the trash folder, then paths inside it to delete for good. Anything outside the trash is ignored. */
const PURGE_PS = String.raw`$r=$L[0];if((Split-Path $r -Leaf) -ne 'hollow-trash'){exit 1};foreach($p in ($L | Select-Object -Skip 1)){` +
  String.raw`if($p.StartsWith($r+'\',[StringComparison]::OrdinalIgnoreCase) -and $p -notmatch '[\\/]\.\.([\\/]|$)' -and (Test-Path -LiteralPath $p)){` +
  String.raw`Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction Stop}}`
const PURGE_SH = String.raw`set -e; IFS= read -r r; [ "$(basename "$r")" = hollow-trash ] || exit 1; while IFS= read -r p; do
case "$p" in *'/../'*|*'/..') continue;; "$r"/*) rm -rf -- "$p";; esac; done; exit 0`

async function sys($: $T, win: string, posix: string, lines: string[]) {
  const r = await $.process.run(isWin ? ps(win) : sh(posix), { stdin: lines.join('\n') + '\n', timeoutMs: 120_000 })
  if (r.exitCode !== 0) throw new Error(oneLine(r.stderr || `exit ${r.exitCode}`, 200))
  return r.stdout
}

type Scan = { cwd?: string; title?: string; prompt?: string }

/** Parses SCAN output into path → fields. Bad lines are skipped (ADR-001: defensive parsing). */
export function parseScan(out: string): Map<string, Scan> {
  const map = new Map<string, Scan>()
  let cur: Scan | null = null
  for (const line of out.split(/\r?\n/)) {
    const tab = line.indexOf('\t')
    if (tab < 1) continue
    const tag = line.slice(0, tab)
    const val = line.slice(tab + 1)
    if (tag === 'F') {
      cur = {}
      map.set(val, cur)
      continue
    }
    if (!cur) continue
    try {
      const o = JSON.parse(`{${val}}`) as Record<string, unknown>
      if (tag === 'C' && typeof o.cwd === 'string') cur.cwd = o.cwd
      if (tag === 'T' && typeof o.customTitle === 'string') cur.title = o.customTitle
      if (tag === 'P' && typeof o.lastPrompt === 'string') cur.prompt = o.lastPrompt
    } catch {
      /* truncated or odd fragment */
    }
  }
  return map
}

async function scan($: $T, mode: 'cwd' | 'titles', files: string[]) {
  if (files.length === 0) return new Map<string, Scan>()
  return parseScan(await sys($, SCAN_PS, SCAN_SH, [mode, ...files]))
}

async function transcripts($: $T, folder: string) {
  try {
    return (await $.fs.list(join(projectsDir(), folder))).filter(f => f.kind === 'file' && /\.jsonl$/i.test(f.name))
  } catch {
    return []
  }
}

/** Every project folder with at least one transcript, newest first. Paths are cached in the store (a folder's cwd never changes). */
export async function listProjects($: $T): Promise<HollowProject[]> {
  let dirs: string[] = []
  try {
    dirs = (await $.fs.list(projectsDir())).filter(d => d.kind === 'dir').map(d => d.name)
  } catch {
    return []
  }
  const known = ((await $.store.get(PATHS_KEY)) as Record<string, string> | undefined) ?? {}
  const rows: (HollowProject & { newest: string })[] = []
  for (const folder of dirs) {
    const files = await transcripts($, folder)
    if (files.length === 0) continue
    const newest = files.reduce((a, b) => (b.mtimeMs > a.mtimeMs ? b : a))
    rows.push({
      folder,
      path: known[folder] ?? null,
      at: newest.mtimeMs,
      sessions: files.length,
      isScratch: SCRATCH.test(folder),
      newest: join(projectsDir(), folder, newest.name),
    })
  }
  const missing = rows.filter(r => r.path === null)
  if (missing.length) {
    try {
      const found = await scan($, 'cwd', missing.map(r => r.newest))
      for (const r of missing) {
        const c = found.get(r.newest)?.cwd
        if (c) {
          r.path = c
          known[r.folder] = c
        }
      }
      await $.store.set(PATHS_KEY, known)
    } catch {
      /* no system command: paths stay unknown, folder names are shown */
    }
  }
  return rows.sort((a, b) => b.at - a.at).map(({ newest: _n, ...p }) => p)
}

/** The sessions of one project folder, newest first, titled by custom-title → last prompt → id. */
export async function listSessions($: $T, folder: string): Promise<HollowSession[]> {
  const files = await transcripts($, folder)
  let found = new Map<string, Scan>()
  try {
    found = await scan($, 'titles', files.map(f => join(projectsDir(), folder, f.name)))
  } catch {
    /* titles fall back to ids */
  }
  return files
    .map(f => {
      const id = f.name.replace(/\.jsonl$/i, '')
      const s = found.get(join(projectsDir(), folder, f.name)) ?? {}
      const title = s.title?.trim() ? oneLine(s.title, 80) : s.prompt?.trim() ? oneLine(s.prompt, 80) : id
      return { id, title, isCustom: !!s.title?.trim(), at: f.mtimeMs, size: f.size }
    })
    .sort((a, b) => b.at - a.at)
}

async function refreshProjects($: $T) {
  const list = await listProjects($)
  const loadedAt = await $.clock.now()
  await update($, projectsA, () => ({ list, loadedAt }))
  await countTrash($)
  const sel = await read($, projectSelA)
  if (sel) {
    const sessions = await listSessions($, sel)
    await update($, sessionsA, () => sessions)
  }
}

async function openProject($: $T, folder: string | null) {
  await update($, projectSelA, () => folder)
  await update($, projectsPageA, () => 0)
  await update($, confirmDeleteA, () => null)
  await update($, renamingA, () => null)
  await update($, confirmNewA, () => false)
  await update($, confirmRemoveA, () => null)
  await update($, sessionSelA, () => null)
  const sessions = folder ? await listSessions($, folder) : []
  await update($, sessionsA, () => sessions)
}

const projectOf = async ($: $T, folder: string) => (await read($, projectsA))?.list.find(p => p.folder === folder) ?? null
const isCurrentProject = (p: HollowProject | null) => !!p?.path && norm(p.path) === norm(cwd)
const hasCommand = async ($: $T, name: string) => {
  try {
    return (await $.command.list()).some(c => c.name === name)
  } catch {
    return false
  }
}
const note = ($: $T, text: string | null) => update($, projectsNoteA, () => text)

/** Copies a command for the person to run and says so in the tab. */
async function offerCommand($: $T, text: string, why: string, surface?: RenderSurface) {
  const r = await $.ui.copy({ text, ...(surface ? { surface } : {}) }).catch(() => ({ isCopied: false as const }))
  await note($, `${why} ${r.isCopied ? 'Copied to the clipboard' : 'Run it in a terminal'}: ${text}`)
}

const quote = (p: string) => `"${p.replace(/"/g, '\\"')}"`

/** Rename: the running session through the built-in /rename; any other by appending a custom-title line (ADR-002). */
export async function renameSession($: $T, folder: string, id: string, title: string): Promise<string> {
  const t = oneLine(title, 120)
  if (!t) return 'Empty title; nothing changed.'
  if (!isSafeId(id)) return 'Invalid session id.'
  if (id === (await $.session.id())) {
    // run from a later event: a command.run hook (/hollow-rename) may not run another command itself
    $.clock.after(0, () => {
      void $.command.run({ command: 'rename', args: t }).catch(() => note($, `Could not run /rename; type /rename ${t}`))
    })
    await update($, sessionsA, list => list.map(s => (s.id === id ? { ...s, title: t, isCustom: true } : s)))
    return `Renaming the current session to «${t}» (via /rename).`
  }
  const file = join(projectsDir(), folder, `${id}.jsonl`)
  if (!(await $.fs.exists(file))) return `No transcript for ${id}.`
  await sys($, APPEND_PS, APPEND_SH, [file, JSON.stringify({ type: 'custom-title', customTitle: t, sessionId: id })])
  await update($, sessionsA, list => list.map(s => (s.id === id ? { ...s, title: t, isCustom: true } : s)))
  return `Session renamed to «${t}».`
}

/** Delete: moves `<id>.jsonl` and `<id>/` to ~/.claude/hollow-trash/<folder>/. Never the running session, never memory/. */
export async function deleteSession($: $T, folder: string, id: string): Promise<string> {
  if (!isSafeId(id) || !isSafeId(folder)) return 'Invalid session id.'
  if (id === (await $.session.id())) return 'The current session cannot be deleted.'
  const dir = join(projectsDir(), folder)
  await sys($, MOVE_PS, MOVE_SH, [join(trashDir(), folder), join(dir, `${id}.jsonl`), join(dir, id)])
  await update($, sessionsA, list => list.filter(s => s.id !== id))
  await update($, sessionSelA, () => null)
  await countTrash($)
  return `Session moved to ${join(trashDir(), folder)}.`
}

export async function emptyTrash($: $T): Promise<string> {
  if (!(await $.fs.exists(trashDir()))) return 'Trash is already empty.'
  await sys($, EMPTY_PS, EMPTY_SH, [trashDir()])
  await update($, trashA, () => [])
  await update($, trashCountA, () => 0)
  return 'Trash emptied.'
}

/** Remove a project: every transcript and its `<id>/` folder go to the trash; `memory/` stays (ADR-004). Never the current project. */
export async function removeProject($: $T, folder: string): Promise<string> {
  if (!isSafeId(folder)) return 'Invalid project.'
  const p = await projectOf($, folder)
  if (isCurrentProject(p)) return 'The current project cannot be removed.'
  const files = await transcripts($, folder)
  const ids = files.map(f => f.name.replace(/\.jsonl$/i, '')).filter(isSafeId)
  if (ids.includes(await $.session.id())) return 'The current project cannot be removed.'
  if (ids.length === 0) return 'Nothing to remove.'
  const dir = join(projectsDir(), folder)
  await sys($, MOVE_PS, MOVE_SH, [join(trashDir(), folder), ...ids.flatMap(id => [join(dir, `${id}.jsonl`), join(dir, id)])])
  await update($, projectsA, v => (v ? { ...v, list: v.list.filter(x => x.folder !== folder) } : v))
  await countTrash($)
  return `Project moved to the trash (${ids.length} session${ids.length === 1 ? '' : 's'}; memory/ kept).`
}

// ── trash (ADR-004) ──

/** Collision suffix added by MOVE (`.yyyyMMddHHmmss`). */
const TS_SUFFIX = /\.\d{14}$/
const restoredName = (name: string) => name.replace(TS_SUFFIX, '')

/** Every folder of ~/.claude/hollow-trash with its items, newest first. A session is `<id>.jsonl[.ts]` plus `<id>[.ts]/`. */
export async function listTrash($: $T): Promise<HollowTrashFolder[]> {
  let dirs: string[] = []
  try {
    dirs = (await $.fs.list(trashDir())).filter(d => d.kind === 'dir' && isSafeId(d.name)).map(d => d.name)
  } catch {
    return []
  }
  const known = ((await $.store.get(PATHS_KEY)) as Record<string, string> | undefined) ?? {}
  const folders: HollowTrashFolder[] = []
  const jsonl: string[] = []
  for (const folder of dirs) {
    let ents: Awaited<ReturnType<$T['fs']['list']>> = []
    try {
      ents = (await $.fs.list(join(trashDir(), folder))).filter(x => SAFE_ID.test(x.name))
    } catch {
      continue
    }
    const items = new Map<string, HollowTrashItem>()
    for (const f of ents) {
      const m = /^(.+)\.jsonl(\.\d{14})?$/i.exec(f.name)
      if (f.kind !== 'file' || !m) continue
      const key = m[1]! + (m[2] ?? '')
      items.set(key, { key, id: m[1]!, title: m[1]!, at: f.mtimeMs, size: f.size, names: [f.name] })
      jsonl.push(join(trashDir(), folder, f.name))
    }
    for (const d of ents) {
      if (d.kind !== 'dir') continue
      const it = items.get(d.name)
      if (it) it.names.push(d.name)
      else items.set(d.name, { key: d.name, id: restoredName(d.name), title: `${d.name}/`, at: d.mtimeMs, size: 0, names: [d.name] })
    }
    if (items.size === 0) continue
    const list = [...items.values()].sort((a, b) => b.at - a.at)
    folders.push({ folder, path: known[folder] ?? null, items: list })
  }
  try {
    const found = await scan($, 'titles', jsonl)
    for (const f of folders) {
      for (const it of f.items) {
        if (!it.names[0]!.includes('.jsonl')) continue
        const s = found.get(join(trashDir(), f.folder, it.names[0]!)) ?? {}
        it.title = s.title?.trim() ? oneLine(s.title, 80) : s.prompt?.trim() ? oneLine(s.prompt, 80) : it.id
        if (!f.path && s.cwd) f.path = s.cwd
      }
    }
  } catch {
    /* titles fall back to ids */
  }
  return folders.sort((a, b) => (b.items[0]?.at ?? 0) - (a.items[0]?.at ?? 0))
}

async function refreshTrash($: $T) {
  const list = await listTrash($)
  await update($, trashA, () => list)
  await update($, trashCountA, () => list.reduce((a, f) => a + f.items.length, 0))
}

/** How many items the trash holds, from directory listings only (no title scan). */
async function countTrash($: $T) {
  let n = 0
  try {
    for (const d of await $.fs.list(trashDir())) {
      if (d.kind !== 'dir' || !isSafeId(d.name)) continue
      const ents = await $.fs.list(join(trashDir(), d.name)).catch(() => [])
      const sessions = new Set(ents.filter(f => f.kind === 'file').map(f => /^(.+)\.jsonl(\.\d{14})?$/i.exec(f.name)).filter(m => !!m).map(m => m![1]! + (m![2] ?? '')))
      n += sessions.size + ents.filter(x => x.kind === 'dir' && !sessions.has(x.name)).length
    }
  } catch {
    /* no trash yet */
  }
  await update($, trashCountA, () => n)
}

async function openTrash($: $T, isOpen: boolean) {
  await update($, trashOpenA, () => isOpen)
  await update($, confirmPurgeA, () => null)
  await update($, trashSelA, () => null)
  await update($, projectsPageA, () => 0)
  if (isOpen) await refreshTrash($)
}

const trashFolderOf = async ($: $T, folder: string) => (await read($, trashA)).find(f => f.folder === folder) ?? null

/** Removes a trash folder once nothing is left in it. */
async function dropIfEmpty($: $T, folder: string) {
  const dir = join(trashDir(), folder)
  try {
    if ((await $.fs.list(dir)).length > 0) return
  } catch {
    return
  }
  await sys($, PURGE_PS, PURGE_SH, [trashDir(), dir]).catch(() => undefined)
}

/** Restore one item (`key`) or the whole folder (`key` null) back to ~/.claude/projects/<folder>. Refuses to overwrite. */
export async function restoreFromTrash($: $T, folder: string, key: string | null): Promise<string> {
  if (!isSafeId(folder)) return 'Invalid trash entry.'
  const f = await trashFolderOf($, folder)
  const items = (f?.items ?? []).filter(it => key === null || it.key === key)
  if (items.length === 0) return 'Nothing to restore.'
  const pairs: string[] = []
  for (const it of items) {
    for (const name of it.names) {
      if (!SAFE_ID.test(name)) return 'Invalid trash entry.'
      const dest = join(projectsDir(), folder, restoredName(name))
      if (await $.fs.exists(dest)) return `Not restored: ${restoredName(name)} already exists in the project.`
      pairs.push(join(trashDir(), folder, name), dest)
    }
  }
  await sys($, RESTORE_PS, RESTORE_SH, pairs)
  await dropIfEmpty($, folder)
  await refreshTrash($)
  await refreshProjects($)
  const n = items.filter(it => it.names.some(x => /\.jsonl/i.test(x))).length
  return `Restored ${n} session${n === 1 ? '' : 's'} to ${f?.path ?? folder}.`
}

/** Delete one item (`key`) or the whole folder (`key` null) from the trash for good. */
export async function purgeFromTrash($: $T, folder: string, key: string | null): Promise<string> {
  if (!isSafeId(folder)) return 'Invalid trash entry.'
  const f = await trashFolderOf($, folder)
  if (!f) return 'Nothing to delete.'
  const paths =
    key === null
      ? [join(trashDir(), folder)]
      : (f.items.find(it => it.key === key)?.names ?? []).filter(n => SAFE_ID.test(n)).map(n => join(trashDir(), folder, n))
  if (paths.length === 0) return 'Nothing to delete.'
  await sys($, PURGE_PS, PURGE_SH, [trashDir(), ...paths])
  if (key !== null) await dropIfEmpty($, folder)
  await refreshTrash($)
  return key === null ? `Deleted ${f.path ?? folder} from the trash for good.` : 'Deleted for good.'
}

/** Resume: built-in /resume when this build has it and the session is in this project; otherwise the command to run. */
async function resumeSession($: $T, p: HollowProject, id: string, surface?: RenderSurface) {
  if (id === (await $.session.id())) return note($, 'That is the current session.')
  if (isCurrentProject(p) && (await hasCommand($, 'resume'))) {
    void $.command.run({ command: 'resume', args: id }).catch(() =>
      offerCommand($, `claude --resume ${id}`, '/resume did not run.', surface),
    )
    return note($, `Resuming ${id}…`)
  }
  const cmd = p.path ? `cd ${quote(p.path)}; claude --resume ${id}` : `claude --resume ${id}`
  return offerCommand($, cmd, 'Resume from a terminal.', surface)
}

/** New session in a project: /cd + /clear when this build has /cd; otherwise the command to run (spike, design 001). */
async function newSessionIn($: $T, p: HollowProject, surface?: RenderSurface) {
  if (!p.path) return note($, 'The path of this project is unknown.')
  if ((await hasCommand($, 'cd')) && (await hasCommand($, 'clear'))) {
    void (async () => {
      await $.command.run({ command: 'cd', args: p.path! })
      await $.command.run({ command: 'clear', args: '' })
    })().catch(() => offerCommand($, `cd ${quote(p.path!)}; claude`, '/cd did not run.', surface))
    return note($, `Starting a new session in ${p.path}…`)
  }
  return offerCommand($, `cd ${quote(p.path)}; claude`, 'Start it from a terminal.', surface)
}

const fmtSize = (n: number) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

// ───────────────────────── look (shared by the band and every view) ─────────────────────────

type UI = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button' | 'Input' | 'Markdown'>
type Size = 'narrow' | 'normal' | 'wide'
/** narrow < 60 columns, normal 60–100, wide > 100. */
const sizeOf = (cols: number): Size => (cols < 60 ? 'narrow' : cols > 100 ? 'wide' : 'normal')

/** One accent; green only for "current", red only for destructive, yellow only for warnings. */
const C = { accent: 'cyan', current: 'green', danger: 'red', warn: 'yellow' } as const
const G = { current: '●', sel: '▸', open: '▾', refresh: '↻', close: '✕', back: '←' } as const

/** Cuts the middle of a string: `abcdef…uvwxyz`. */
const midTrunc = (s: string, n: number) => {
  if (s.length <= n) return s
  if (n < 5) return s.slice(-n)
  const head = Math.ceil((n - 1) / 2)
  return `${s.slice(0, head)}…${s.slice(s.length - (n - 1 - head))}`
}
/** A path cut in the middle at a separator, so its useful end stays: `D:\Github\…\hollow-mod`. */
const shortPath = (p: string, n: number) => {
  if (p.length <= n) return p
  const s = p.includes('\\') ? '\\' : '/'
  const parts = p.split(/[\\/]/)
  const head = parts[0] === '' ? `${s}${parts[1] ?? ''}` : parts[0]!
  let tail = parts[parts.length - 1]!
  for (let i = parts.length - 2; i > (parts[0] === '' ? 1 : 0); i--) {
    const next = `${parts[i]}${s}${tail}`
    if (`${head}${s}…${s}${next}`.length > n) break
    tail = next
  }
  const out = `${head}${s}…${s}${tail}`
  return out.length <= n ? out : midTrunc(p, n)
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** Reset time as words for the Usage tab: `resets 16:40` or `resets Thu 09:00`. */
const resetText = (iso: string | null, now: number) => {
  const r = resetLabel(iso, now)
  return r ? `resets ${r.replace(' ↻', '')}` : ''
}

type Ctx = {
  ui: UI
  cols: number
  rows: number
  now: number
  size: Size
  /** Runs an async action from a press; an error lands in the status line. */
  act: (fn: () => Promise<unknown>) => () => void
}

/** Title (and anything else) on the left, actions on the right; wraps under on a narrow pane. */
function toolbar(ui: UI, left: RenderChildren, right: RenderChildren) {
  const { Box } = ui
  return (
    <Box flexDirection="row" flexWrap="wrap" justifyContent="space-between" columnGap={2}>
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
        {left}
      </Box>
      <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
        {right}
      </Box>
    </Box>
  )
}

type Confirm = {
  text: string
  /** The action; drawn last, as the primary button, hotkey `y`. */
  yes: { key: string; label: string; onPress: () => void }
  no: { key: string; label?: string; onPress: () => void }
  /** Destructive (red, the default) or a warning (yellow). */
  tone?: 'danger' | 'warn'
}
/** Every "are you sure" of the panel: the same bar, under the view's toolbar. */
function confirmBar(ui: UI, c: Confirm | null) {
  if (!c) return null
  const { Box, Text, Button } = ui
  const color = c.tone === 'warn' ? C.warn : C.danger
  return (
    <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1} borderStyle="round" borderColor={color} paddingX={1}>
      <Box flexGrow={1} flexShrink={1}>
        <Text color={color}>{c.text}</Text>
      </Box>
      <Button key={c.no.key} label={c.no.label ?? 'Cancel'} hotkey="n" onPress={c.no.onPress} />
      <Button key={c.yes.key} label={c.yes.label} hotkey="y" variant="primary" onPress={c.yes.onPress} />
    </Box>
  )
}

/** The last message of a view, at its bottom: errors in red, the rest in the accent. */
function statusLine($: $T, ctx: Ctx, msg: string | null) {
  if (!msg) return null
  const { Box, Text, Button } = ctx.ui
  return (
    <Box flexDirection="row" columnGap={1}>
      <Box flexGrow={1} flexShrink={1}>
        <Text color={/^Error\b|^Not restored|cannot|Invalid/.test(msg) ? C.danger : C.accent}>{msg}</Text>
      </Box>
      <Button key="note-clear" label={G.close} plain dimColor onPress={() => void note($, null)} />
    </Box>
  )
}

function emptyState(ui: UI, text: string) {
  const { Box, Text } = ui
  return (
    <Box paddingY={1} paddingLeft={2}>
      <Text dimColor italic>
        {text}
      </Text>
    </Box>
  )
}

function pager($: $T, ctx: Ctx, page: number, total: number, per: number) {
  if (total <= per) return null
  const { Box, Text, Button } = ctx.ui
  return (
    <Box flexDirection="row" columnGap={1} justifyContent="center">
      {page > 0 ? <Button key="page-prev" label="‹ Prev" plain onPress={() => void update($, projectsPageA, n => Math.max(0, n - 1))} /> : null}
      <Text dimColor tabular>
        page {page + 1}/{Math.ceil(total / per)}
      </Text>
      {(page + 1) * per < total ? <Button key="page-next" label="Next ›" plain onPress={() => void update($, projectsPageA, n => n + 1)} /> : null}
    </Box>
  )
}

/** Badges for settings that are not the default: nothing at all in the normal case. */
async function badges($: $T, ui: UI) {
  const { Text } = ui
  const out: RenderChildren[] = []
  if ((await read($, headlessA)) === 'headless') out.push(<Text color={C.accent} bold>HEADLESS</Text>)
  if (!(await read($, gitGuardA))) out.push(<Text color={C.warn} bold>ATTRIB ON</Text>)
  return out
}

// ───────────────────────── band ─────────────────────────

async function renderBand($: $T, ui: UI, cols: number) {
  const { Box, Text, Button } = ui
  const u = await read($, usageA)
  const t = await read($, tokensA)
  const now = await $.clock.now()
  const size = sizeOf(cols)
  const tok = t.input + t.output + t.cacheRead + t.cacheWrite
  const pct = (p: number | null | undefined) => (p != null ? `${Math.round(p)}%` : '–')
  const div = () => <Text dimColor>{size === 'narrow' ? ' · ' : ' │ '}</Text>

  const parts: RenderChildren[] = []
  const push = (el: RenderChildren) => {
    if (parts.length) parts.push(div())
    parts.push(el)
  }
  const ctxPct = u?.ctxPercent ?? null
  push(
    <Text color={pctColor(ctxPct ?? 0, 60, 80)}>
      {size === 'narrow' ? '' : 'ctx '}
      {pct(ctxPct)}
      {size === 'wide' ? ` ${bar((ctxPct ?? 0) / 100, 8)}` : ''}
      {size === 'wide' && u?.ctxTokens != null ? <Text dimColor>{` ${fmtTok(u.ctxTokens)}/${fmtTok(u.ctxWindow)}`}</Text> : ''}
    </Text>,
  )
  for (const [label, q] of [
    ['5h', u?.fiveHour],
    ['7d', u?.sevenDay],
  ] as const) {
    if (!q) continue
    push(
      <Text color={pctColor(q.percent, 60, 85)}>
        {size === 'narrow' ? '' : `${label} `}
        {pct(q.percent)}
        {size === 'wide' ? <Text dimColor>{resetLabel(q.resetsAt, now)}</Text> : ''}
      </Text>,
    )
  }
  if (size !== 'narrow') {
    push(
      <Text>
        {fmtTok(tok)}
        {size === 'wide' ? ' tok' : ''}
        {u?.costUsd != null ? <Text dimColor>{` · API≈$${u.costUsd.toFixed(2)}`}</Text> : ''}
      </Text>,
    )
  }
  for (const b of await badges($, ui)) push(b)

  return (
    <Box flexDirection="row" alignItems="center" columnGap={1}>
      <Box flexDirection="row" flexWrap="wrap" flexGrow={1} flexShrink={1}>
        {parts}
      </Box>
      <Button key="panel" label="Panel" hotkey="p" plain onPress={() => void $.ui.open({ id: PANE, title: 'hollow-mod' })} />
      {size === 'wide' ? <Button key="hide" label={G.close} plain dimColor onPress={() => void update($, bandHiddenA, () => true)} /> : null}
    </Box>
  )
}

// ───────────────────────── panel ─────────────────────────

const TABS: [HollowTab, string][] = [
  ['docs', 'Docs'],
  ['usage', 'Usage'],
  ['projects', 'Projects'],
  ['settings', 'Settings'],
]

async function panelHeader($: $T, ctx: Ctx, tab: HollowTab) {
  const { ui, cols, size } = ctx
  const { Box, Text, Button } = ui
  const tabs = TABS.map(([id, label], i) => (
    <Button
      key={`tab-${id}`}
      label={label}
      hotkey={String(i + 1)}
      variant={tab === id ? 'primary' : 'secondary'}
      onPress={async () => {
        await update($, tabA, () => id)
        if (id === 'projects' && !(await read($, projectsA))) await refreshProjects($)
      }}
    />
  ))
  const where =
    size === 'narrow' ? (
      <Text dimColor>{midTrunc(baseName(cwd), Math.max(10, cols - 4))}</Text>
    ) : (
      <Text dimColor>
        <Text bold>{baseName(cwd)}</Text> · {shortPath(cwd, Math.max(16, cols - baseName(cwd).length - 24))}
      </Text>
    )
  return (
    <Box flexDirection="column">
      {toolbar(ui, tabs, null)}
      <Box flexDirection="row" columnGap={2} flexWrap="wrap">
        {where}
        {await badges($, ui)}
      </Box>
    </Box>
  )
}

async function docsView($: $T, ctx: Ctx) {
  const { ui, cols, rows, now, size } = ctx
  const { Box, Text, Button, Markdown } = ui
  const docs = await read($, docsA)
  const sel = await read($, docSelA)
  await read($, docRevA)
  let content = ''
  if (sel) {
    try {
      content = (await $.fs.read(sel)) as string
      if (content.length > 60_000) content = content.slice(0, 60_000) + '\n\n… (truncated)'
    } catch {
      content = `_Could not read ${sel}_`
    }
  }
  const split = size === 'wide'
  const listW = split ? Math.min(40, Math.max(28, Math.floor(cols / 3))) : cols
  const room = split ? Math.max(6, rows - 6) : Math.max(4, Math.min(12, Math.floor(rows / 3)))
  const list = (
    <Box flexDirection="column">
      {docs.length === 0 ? emptyState(ui, 'No .md documents in this project yet.') : null}
      {docs.slice(0, room).map((d, i) => {
        const on = !!sel && norm(sel) === norm(d.path)
        const name = rel(d.path)
        return (
          <Button key={`doc-${i}`} label={name} plain onPress={() => void update($, docSelA, () => d.path)}>
            <Text color={on ? C.accent : undefined} bold={on}>
              {on ? `${G.sel} ` : '  '}
              {shortPath(name, Math.max(12, listW - 10))}
            </Text>
            <Text dimColor>{`  ${ago(now, d.at)}`}</Text>
          </Button>
        )
      })}
      {docs.length > room ? <Text dimColor>{`  … ${docs.length - room} more`}</Text> : null}
    </Box>
  )
  const doc = sel ? <Markdown key="doc" text={content || '_(empty)_'} /> : emptyState(ui, 'Pick a document to read it here (read-only).')
  const bar = toolbar(
    ui,
    [
      <Text bold>Docs</Text>,
      <Text dimColor>{`(${docs.length})`}</Text>,
      size === 'narrow' && sel ? <Text color={C.accent}>{`${G.sel} ${baseName(sel)}`}</Text> : null,
    ],
    [
      size === 'narrow' && sel ? <Button key="doc-change" label="Change" plain onPress={() => void update($, docSelA, () => null)} /> : null,
      sel ? <Button key="reload" label={`${G.refresh} Reload`} plain onPress={() => void update($, docRevA, n => n + 1)} /> : null,
      <Button key="rescan" label="Rescan" plain onPress={() => void scanDocs($)} />,
    ],
  )
  if (split) {
    return (
      <Box flexDirection="column" gap={1}>
        {bar}
        <Box flexDirection="row" columnGap={2}>
          <Box width={listW} flexShrink={0} flexDirection="column">
            {list}
          </Box>
          <Box flexGrow={1} flexShrink={1} flexDirection="column">
            {sel ? <Text bold color={C.accent}>{rel(sel)}</Text> : null}
            {doc}
          </Box>
        </Box>
      </Box>
    )
  }
  return (
    <Box flexDirection="column" gap={1}>
      {bar}
      {size === 'narrow' && sel ? null : list}
      {sel && size !== 'narrow' ? <Text dimColor>{'─'.repeat(Math.max(10, Math.min(cols, 80)))}</Text> : null}
      {doc}
    </Box>
  )
}

async function usageView($: $T, ctx: Ctx) {
  const { ui, now, size } = ctx
  const { Box, Text } = ui
  const u = await read($, usageA)
  const t = await read($, tokensA)
  const w = size === 'wide' ? 24 : size === 'normal' ? 16 : 8
  const tot = t.input + t.output + t.cacheRead + t.cacheWrite
  const row = (label: string, frac: number | null, value: string, extra: string, color?: string) => (
    <Box key={`u-${label}`} flexDirection="row" columnGap={2}>
      <Box width={8} flexShrink={0}>
        <Text bold>{label}</Text>
      </Box>
      <Text color={color}>{frac != null ? bar(frac, w) : '·'.repeat(w)}</Text>
      <Box width={4} flexShrink={0}>
        <Text tabular color={color}>
          {value}
        </Text>
      </Box>
      {size === 'narrow' ? null : <Text dimColor>{extra}</Text>}
    </Box>
  )
  const q = (label: string, x: { percent: number; resetsAt: string | null } | null | undefined) =>
    x ? row(label, x.percent / 100, `${Math.round(x.percent)}%`, resetText(x.resetsAt, now), pctColor(x.percent, 60, 85)) : row(label, null, '–', 'no reading yet')
  return (
    <Box flexDirection="column" gap={1}>
      {toolbar(ui, <Text bold>Usage</Text>, <Text dimColor>this session</Text>)}
      <Box flexDirection="column">
        {u?.ctxPercent != null
          ? row('Context', u.ctxPercent / 100, `${u.ctxPercent}%`, u.ctxTokens != null ? `${fmtTok(u.ctxTokens)} / ${fmtTok(u.ctxWindow)}` : '', pctColor(u.ctxPercent, 60, 80))
          : row('Context', null, '–', 'no reading yet')}
        {q('5h', u?.fiveHour)}
        {q('7d', u?.sevenDay)}
      </Box>
      <Box flexDirection="row" columnGap={2}>
        <Box width={8} flexShrink={0}>
          <Text bold>Session</Text>
        </Box>
        <Box flexDirection="column" flexShrink={1}>
          <Text tabular>
            {fmtTok(tot)} tokens · {plural(t.turns, 'turn')}
          </Text>
          <Text dimColor tabular>
            in {fmtTok(t.input)} · out {fmtTok(t.output)} · cache r {fmtTok(t.cacheRead)} · w {fmtTok(t.cacheWrite)}
          </Text>
          <Text dimColor>API-equivalent cost ≈ {u?.costUsd != null ? `$${u.costUsd.toFixed(u.costUsd < 0.1 ? 3 : 2)}` : '–'}</Text>
        </Box>
      </Box>
    </Box>
  )
}

async function settingsView($: $T, ctx: Ctx) {
  const { ui, size } = ctx
  const { Box, Text, Button } = ui
  const mode = await read($, headlessA)
  const guard = await read($, gitGuardA)
  const hidden = await read($, bandHiddenA)
  const setting = (id: string, label: string, choices: RenderChildren, help: string) => (
    <Box key={`set-${id}`} flexDirection="column">
      <Box flexDirection={size === 'narrow' ? 'column' : 'row'} columnGap={2}>
        <Box width={size === 'narrow' ? undefined : 12} flexShrink={0}>
          <Text bold>{label}</Text>
        </Box>
        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
          {choices}
        </Box>
      </Box>
      <Box paddingLeft={size === 'narrow' ? 0 : 14}>
        <Text dimColor>{help}</Text>
      </Box>
    </Box>
  )
  const choice = (key: string, label: string, isOn: boolean, onPress: () => void) => (
    <Button key={key} label={isOn ? `${label} ${G.current}` : label} variant={isOn ? 'primary' : 'secondary'} onPress={onPress} />
  )
  const setMode = (m: HeadlessMode) => async () => {
    await update($, headlessA, () => m)
    await $.store.set('headless', m)
  }
  return (
    <Box flexDirection="column" gap={1}>
      {toolbar(ui, <Text bold>Settings</Text>, null)}
      {setting(
        'apps',
        'Apps',
        [choice('mode-gui', 'GUI', mode === 'gui', () => void setMode('gui')()), choice('mode-headless', 'Headless', mode === 'headless', () => void setMode('headless')())],
        mode === 'headless' ? 'Browsers, editors and windowed engines are blocked; the model is told to use headless variants.' : 'GUI apps allowed (default). Headless blocks browsers, editors and windowed engines.',
      )}
      {setting(
        'guard',
        'git-guard',
        [choice('guard-on', 'Strip', guard, () => void setGitGuard($, true)), choice('guard-off', 'Keep', !guard, () => void setGitGuard($, false))],
        'AI attribution in commit messages and PR bodies.',
      )}
      {setting(
        'band',
        'Band',
        [choice('band-show', 'Shown', !hidden, () => void update($, bandHiddenA, () => false)), choice('band-hide', 'Hidden', hidden, () => void update($, bandHiddenA, () => true))],
        'The usage line above the prompt.',
      )}
    </Box>
  )
}

// ── projects tab ──

/** Column widths of the projects table for a pane of `cols` columns. */
const projectCols = (cols: number, size: Size, compact: boolean) => {
  const name = compact ? Math.max(14, cols - 8) : size === 'narrow' ? Math.max(12, cols - 8) : 22
  const path = compact || size === 'narrow' ? 0 : Math.min(56, Math.max(10, cols - name - 12 - 5 - 6))
  return { name, path }
}

async function projectRows($: $T, ctx: Ctx, list: HollowProject[], compact: boolean) {
  const { ui, cols, now, size, act } = ctx
  const { Box, Text, Button } = ui
  const sel = await read($, projectSelA)
  const w = projectCols(cols, size, compact)
  return list.map(x => {
    const cur = isCurrentProject(x)
    const on = sel === x.folder
    const name = x.path ? baseName(x.path) : x.folder
    return (
      <Box key={`prow-${x.folder}`} flexDirection="row" columnGap={2}>
        <Box width={w.name} flexShrink={0}>
          <Button key={`proj-${x.folder}`} label={name} plain onPress={act(() => openProject($, on ? null : x.folder))}>
            <Text color={cur ? C.current : on ? C.accent : undefined} bold={cur || on}>
              {cur ? `${G.current} ` : on ? `${G.sel} ` : '  '}
              {midTrunc(name, w.name - 2)}
            </Text>
          </Button>
        </Box>
        {w.path ? (
          <Box width={w.path} flexShrink={1}>
            <Text dimColor>{shortPath(x.path ?? x.folder, w.path)}</Text>
          </Box>
        ) : null}
        {compact || size === 'narrow' ? null : (
          <Box width={12} flexShrink={0}>
            <Text dimColor tabular>
              {plural(x.sessions, 'session')}
            </Text>
          </Box>
        )}
        <Box width={4} flexShrink={0}>
          <Text dimColor tabular>
            {ago(now, x.at)}
          </Text>
        </Box>
      </Box>
    )
  })
}

/** Confirm for "Empty trash", shared by the list and the trash view. */
async function emptyTrashConfirm($: $T, ctx: Ctx): Promise<Confirm | null> {
  const { act } = ctx
  if (!(await read($, confirmTrashA))) return null
  return {
    text: 'Delete everything in ~/.claude/hollow-trash for good? This cannot be undone.',
    yes: {
      key: 'trash-yes',
      label: 'Empty trash',
      onPress: act(async () => {
        await update($, confirmTrashA, () => false)
        await note($, await emptyTrash($))
      }),
    },
    no: { key: 'trash-no', onPress: () => void update($, confirmTrashA, () => false) },
  }
}

async function projectListView($: $T, ctx: Ctx, proj: { list: HollowProject[]; loadedAt: number }) {
  const { ui, rows, now, size, act } = ctx
  const { Box, Text, Button } = ui
  const scratch = await read($, showScratchA)
  const page = await read($, projectsPageA)
  const trashN = await read($, trashCountA)
  const list = proj.list.filter(x => scratch || !x.isScratch)
  const hidden = proj.list.length - list.length
  const per = Math.max(5, rows - 10)
  const start = Math.min(page * per, Math.max(0, list.length - 1))
  return (
    <Box flexDirection="column" gap={1}>
      {toolbar(
        ui,
        [
          <Text bold>Projects</Text>,
          <Text dimColor>{`(${list.length})`}</Text>,
          hidden ? <Text dimColor>{`(+${hidden} scratch hidden)`}</Text> : null,
          size === 'narrow' ? null : <Text dimColor>{`· loaded ${ago(now, proj.loadedAt) === 'now' ? 'just now' : `${ago(now, proj.loadedAt)} ago`}`}</Text>,
        ],
        [
          <Button key="proj-refresh" label={`${G.refresh} Refresh`} plain onPress={act(() => refreshProjects($))} />,
          <Button key="proj-scratch" label={scratch ? 'Hide scratch' : 'Show scratch'} plain onPress={() => void update($, showScratchA, v => !v)} />,
          <Button key="trash-open" label={trashN ? `Trash (${trashN})` : 'Trash'} plain onPress={act(() => openTrash($, true))} />,
        ],
      )}
      {confirmBar(ui, await emptyTrashConfirm($, ctx))}
      <Box flexDirection="column">
        {list.length === 0 ? emptyState(ui, 'No saved sessions found in ~/.claude/projects.') : null}
        {await projectRows($, ctx, list.slice(start, start + per), false)}
      </Box>
      {pager($, ctx, page, list.length, per)}
      {statusLine($, ctx, await read($, projectsNoteA))}
    </Box>
  )
}

async function sessionsView($: $T, ctx: Ctx, p: HollowProject, surface: RenderSurface) {
  const { ui, cols, rows, size, act } = ctx
  const { Box, Text, Button, Input } = ui
  const sessions = await read($, sessionsA)
  const confirmDel = await read($, confirmDeleteA)
  const renaming = await read($, renamingA)
  const confirmNew = await read($, confirmNewA)
  const confirmRemove = await read($, confirmRemoveA)
  const selId = await read($, sessionSelA)
  const page = await read($, projectsPageA)
  const currentId = await $.session.id()
  const here = isCurrentProject(p)
  const per = Math.max(3, Math.floor((rows - 10) / 2))
  const start = Math.min(page * per, Math.max(0, sessions.length - 1))
  const delTarget = confirmDel ? sessions.find(s => s.id === confirmDel.id) : undefined

  let confirm: Confirm | null = null
  if (confirmNew) {
    confirm = {
      tone: 'warn',
      text: `Replace this session with a new one in ${p.path}? The current conversation stays resumable.`,
      yes: {
        key: 'new-yes',
        label: 'Start',
        onPress: act(async () => {
          await update($, confirmNewA, () => false)
          await newSessionIn($, p, surface)
        }),
      },
      no: { key: 'new-no', onPress: () => void update($, confirmNewA, () => false) },
    }
  } else if (confirmRemove) {
    confirm = {
      text:
        confirmRemove === 1
          ? `Remove this project? Its ${plural(sessions.length, 'session')} go to the trash.`
          : 'Sure? You can restore it from Trash; memory/ stays in place.',
      yes:
        confirmRemove === 1
          ? { key: 'remove-yes', label: 'Yes', onPress: () => void update($, confirmRemoveA, () => 2 as const) }
          : {
              key: 'remove-confirm',
              label: 'Remove project',
              onPress: act(async () => {
                const msg = await removeProject($, p.folder)
                await openProject($, null)
                await note($, msg)
              }),
            },
      no: { key: 'remove-no', label: 'No', onPress: () => void update($, confirmRemoveA, () => null) },
    }
  } else if (confirmDel && delTarget) {
    confirm = {
      text:
        confirmDel.step === 1
          ? `Delete «${oneLine(delTarget.title, 60)}»?`
          : 'Sure? It moves to ~/.claude/hollow-trash (restore it from Trash, or delete it there for good).',
      yes:
        confirmDel.step === 1
          ? { key: 'del-yes', label: 'Yes', onPress: () => void update($, confirmDeleteA, () => ({ id: delTarget.id, step: 2 as const })) }
          : {
              key: 'del-confirm',
              label: 'Delete',
              onPress: act(async () => {
                await update($, confirmDeleteA, () => null)
                await note($, await deleteSession($, p.folder, delTarget.id))
              }),
            },
      no: { key: 'del-no', label: 'No', onPress: () => void update($, confirmDeleteA, () => null) },
    }
  }

  const titleW = Math.max(12, size === 'narrow' ? cols - 4 : cols - 30)
  const rowsEl = sessions.slice(start, start + per).map(s => {
    const isCur = s.id === currentId
    const on = selId === s.id
    const marked = confirmDel?.id === s.id
    const color = marked ? C.danger : isCur ? C.current : on ? C.accent : undefined
    const meta = `${stamp(s.at)} · ${fmtSize(s.size)}${size === 'wide' ? ` · ${s.id.slice(0, 8)}` : ''}`
    return (
      <Box key={`ses-${s.id}`} flexDirection="column">
        <Box flexDirection={size === 'narrow' ? 'column' : 'row'} justifyContent="space-between" columnGap={2}>
          <Box flexShrink={1}>
            <Button key={`sel-${s.id}`} label={s.title} plain onPress={() => void update($, sessionSelA, v => (v === s.id ? null : s.id))}>
              <Text color={color} bold={isCur || on}>
                {isCur ? `${G.current} ` : on ? `${G.sel} ` : '  '}
                {midTrunc(s.title, titleW)}
              </Text>
            </Button>
          </Box>
          <Box flexShrink={0} paddingLeft={size === 'narrow' ? 2 : 0}>
            <Text dimColor tabular>
              {meta}
            </Text>
          </Box>
        </Box>
        {on ? (
          <Box flexDirection="row" columnGap={1} paddingLeft={2} flexWrap="wrap">
            {isCur ? <Text dimColor>current session</Text> : <Button key={`resume-${s.id}`} label="Resume" hotkey="r" variant="primary" onPress={act(() => resumeSession($, p, s.id, surface))} />}
            <Button key={`rename-${s.id}`} label="Rename" hotkey="e" onPress={() => void update($, renamingA, () => s.id)} />
            {isCur ? null : (
              <Button key={`del-${s.id}`} label="Delete" hotkey="d" onPress={() => void update($, confirmDeleteA, () => ({ id: s.id, step: 1 as const }))} />
            )}
          </Box>
        ) : null}
        {renaming === s.id ? (
          <Box flexDirection="row" columnGap={1} paddingLeft={2}>
            <Input
              key="rename-input"
              label="Title: "
              value={s.isCustom ? s.title : ''}
              placeholder={s.title}
              submitLabel="rename"
              autoFocus
              onSubmit={value =>
                act(async () => {
                  await update($, renamingA, () => null)
                  await note($, await renameSession($, p.folder, s.id, value))
                })()
              }
            />
            <Button key="rename-cancel" label="Cancel" plain onPress={() => void update($, renamingA, () => null)} />
          </Box>
        ) : null}
      </Box>
    )
  })

  return (
    <Box flexDirection="column" gap={1}>
      {toolbar(
        ui,
        [
          <Button key="proj-back" label={`${G.back} Projects`} plain onPress={act(() => openProject($, null))} />,
          <Text bold color={here ? C.current : undefined}>
            {p.path ? baseName(p.path) : p.folder}
          </Text>,
          size === 'narrow' ? null : <Text dimColor>{shortPath(p.path ?? p.folder, Math.max(16, cols - 60))}</Text>,
          here ? <Text dimColor>(current)</Text> : null,
        ],
        [
          <Button key="proj-reload" label={G.refresh} plain onPress={act(() => openProject($, p.folder))} />,
          here ? null : (
            <Button
              key="proj-new"
              label="New session here"
              plain
              onPress={act(async () => {
                if ((await hasCommand($, 'cd')) && (await hasCommand($, 'clear'))) await update($, confirmNewA, () => true)
                else await newSessionIn($, p, surface)
              })}
            />
          ),
          here ? null : <Button key="proj-remove" label="Remove project" plain onPress={() => void update($, confirmRemoveA, () => 1 as const)} />,
        ],
      )}
      {confirmBar(ui, confirm)}
      <Box flexDirection="column">
        {sessions.length === 0 ? emptyState(ui, 'No saved sessions.') : null}
        {rowsEl}
      </Box>
      {pager($, ctx, page, sessions.length, per)}
      {statusLine($, ctx, await read($, projectsNoteA))}
    </Box>
  )
}

async function trashView($: $T, ctx: Ctx) {
  const { ui, cols, size, act } = ctx
  const { Box, Text, Button } = ui
  const trash = await read($, trashA)
  const confirmPurge = await read($, confirmPurgeA)
  const folded = await read($, trashFoldedA)
  const selKey = await read($, trashSelA)
  const total = trash.reduce((a, f) => a + f.items.length, 0)

  let confirm: Confirm | null = await emptyTrashConfirm($, ctx)
  if (!confirm && confirmPurge) {
    const [folder, key] = confirmPurge.includes('/') ? [confirmPurge.slice(0, confirmPurge.indexOf('/')), confirmPurge.slice(confirmPurge.indexOf('/') + 1)] : [confirmPurge, null]
    const f = trash.find(x => x.folder === folder)
    const it = key ? f?.items.find(x => x.key === key) : undefined
    const what = key ? `«${oneLine(it?.title ?? key, 60)}»` : `all ${plural(f?.items.length ?? 0, 'item')} of ${f?.path ? baseName(f.path) : folder}`
    confirm = {
      text: `Delete ${what} for good? This cannot be undone.`,
      yes: {
        key: 'purge-yes',
        label: 'Delete forever',
        onPress: act(async () => {
          await update($, confirmPurgeA, () => null)
          await note($, await purgeFromTrash($, folder, key))
        }),
      },
      no: { key: 'purge-no', onPress: () => void update($, confirmPurgeA, () => null) },
    }
  }

  const titleW = Math.max(12, size === 'narrow' ? cols - 6 : cols - 32)
  const groups = trash.map(f => {
    const isOpen = !folded.includes(f.folder)
    const name = f.path ?? f.folder
    return (
      <Box key={`tf-${f.folder}`} flexDirection="column">
        <Box flexDirection="row" flexWrap="wrap" justifyContent="space-between" columnGap={2}>
          <Button
            key={`tfold-${f.folder}`}
            label={name}
            plain
            onPress={() => void update($, trashFoldedA, v => (isOpen ? [...v, f.folder] : v.filter(x => x !== f.folder)))}
          >
            <Text color={C.accent}>{isOpen ? `${G.open} ` : `${G.sel} `}</Text>
            <Text bold>{size === 'narrow' ? baseName(name) : shortPath(name, Math.max(16, cols - 36))}</Text>
            <Text dimColor>{` (${f.items.length})`}</Text>
          </Button>
          <Box flexDirection="row" columnGap={1}>
            <Button key={`trestore-${f.folder}`} label="Restore all" plain onPress={act(async () => note($, await restoreFromTrash($, f.folder, null)))} />
            <Button key={`tpurge-${f.folder}`} label="Delete all" plain dimColor onPress={() => void update($, confirmPurgeA, () => f.folder)} />
          </Box>
        </Box>
        {isOpen
          ? f.items.map(it => {
              const id = `${f.folder}/${it.key}`
              const on = selKey === id
              const marked = confirmPurge === id
              const meta = `${stamp(it.at)}${it.size ? ` · ${fmtSize(it.size)}` : ''}`
              return (
                <Box key={`ti-${id}`} flexDirection="column" paddingLeft={2}>
                  <Box flexDirection={size === 'narrow' ? 'column' : 'row'} justifyContent="space-between" columnGap={2}>
                    <Box flexShrink={1}>
                      <Button key={`tsel-${id}`} label={it.title} plain onPress={() => void update($, trashSelA, v => (v === id ? null : id))}>
                        <Text color={marked ? C.danger : on ? C.accent : undefined} bold={on}>
                          {on ? `${G.sel} ` : '  '}
                          {midTrunc(it.title, titleW)}
                        </Text>
                      </Button>
                    </Box>
                    <Box flexShrink={0} paddingLeft={size === 'narrow' ? 2 : 0}>
                      <Text dimColor tabular>
                        {meta}
                      </Text>
                    </Box>
                  </Box>
                  {on ? (
                    <Box flexDirection="row" columnGap={1} paddingLeft={2}>
                      <Button key={`trestore-${id}`} label="Restore" hotkey="r" variant="primary" onPress={act(async () => note($, await restoreFromTrash($, f.folder, it.key)))} />
                      <Button key={`tpurge-${id}`} label="Delete forever" hotkey="x" onPress={() => void update($, confirmPurgeA, () => id)} />
                    </Box>
                  ) : null}
                </Box>
              )
            })
          : null}
      </Box>
    )
  })

  return (
    <Box flexDirection="column" gap={1}>
      {toolbar(
        ui,
        [
          <Button key="trash-back" label={`${G.back} Projects`} plain onPress={act(() => openTrash($, false))} />,
          <Text bold>Trash</Text>,
          <Text dimColor>{`${plural(total, 'item')} · ~/.claude/hollow-trash`}</Text>,
        ],
        [
          <Button key="trash-refresh" label={G.refresh} plain onPress={act(() => refreshTrash($))} />,
          total === 0 || (await read($, confirmTrashA)) ? null : (
            <Button key="trash-empty" label="Empty trash" plain dimColor onPress={() => void update($, confirmTrashA, () => true)} />
          ),
        ],
      )}
      {confirmBar(ui, confirm)}
      {total === 0 ? emptyState(ui, 'The trash is empty.') : <Box flexDirection="column" gap={1}>{groups}</Box>}
      {statusLine($, ctx, await read($, projectsNoteA))}
    </Box>
  )
}

async function projectsView($: $T, ctx: Ctx, surface: RenderSurface) {
  const { ui, size, act } = ctx
  const { Box, Text, Button } = ui
  const proj = await read($, projectsA)
  if (!proj) {
    return (
      <Box flexDirection="column" gap={1}>
        {toolbar(ui, <Text bold>Projects</Text>, null)}
        {emptyState(ui, 'Projects not loaded yet.')}
        <Button key="proj-refresh" label="Load projects" variant="primary" onPress={act(() => refreshProjects($))} />
      </Box>
    )
  }
  if (await read($, trashOpenA)) return trashView($, ctx)
  const sel = await read($, projectSelA)
  const p = sel ? (proj.list.find(x => x.folder === sel) ?? null) : null
  if (!p) return projectListView($, ctx, proj)
  if (size !== 'wide') return sessionsView($, ctx, p, surface)
  // wide: projects on the left, the selected project's sessions on the right
  const listW = Math.min(30, Math.max(24, Math.floor(ctx.cols / 4)))
  const scratch = await read($, showScratchA)
  const left = proj.list.filter(x => scratch || !x.isScratch || x.folder === sel)
  return (
    <Box flexDirection="row" columnGap={2}>
      <Box width={listW} flexShrink={0} flexDirection="column" gap={1}>
        <Text bold>Projects</Text>
        <Box flexDirection="column">{await projectRows($, { ...ctx, cols: listW }, left.slice(0, Math.max(5, ctx.rows - 6)), true)}</Box>
      </Box>
      <Box flexGrow={1} flexShrink={1} flexDirection="column">
        {await sessionsView($, { ...ctx, cols: ctx.cols - listW - 2, size: sizeOf(ctx.cols - listW - 2) }, p, surface)}
      </Box>
    </Box>
  )
}

// ───────────────────────── register ─────────────────────────

export const register: Register = on => {
  // ── session start ──
  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    isWin = /^[a-zA-Z]:[\\/]/.test(cwd) || cwd.includes('\\')
    home = (isWin ? await $.env.get('USERPROFILE') : undefined) ?? (await $.env.get('HOME')) ?? ''

    // GUI is the default; old stored values ('off') mean GUI too
    const stored = await $.store.get('headless')
    await update($, headlessA, () => (stored === 'headless' ? 'headless' : 'gui'))
    const guard = (await $.store.get('gitGuard')) as boolean | undefined
    await update($, gitGuardA, () => guard ?? true)
    await scanDocs($)
    tokensFor = ''
    await syncTokens($)

    const cmds: [string, string, string?][] = [
      ['hollow', 'Open the hollow-mod panel (docs | usage | projects | settings)', '[tab]'],
      ['hollow-gitguard', 'Strip AI attribution from commits/PRs (default on)', 'on|off'],
      ['hollow-headless', 'Block GUI apps (headless) or allow them (gui, default)', 'headless|gui'],
      ['hollow-projects', 'Projects tab: every project and its saved sessions (resume, rename, delete)'],
      ['hollow-rename', 'Rename a saved session', '<session-id> <title>'],
      ['hollow-trash', 'Trash: restore or delete for good removed sessions and projects'],
    ]
    for (const [name, description, argumentHint] of cmds) {
      await $.command.register({ name, description, ...(argumentHint ? { argumentHint } : {}) })
    }

    return next(e)
  })

  // ── git guard ──
  on('attribution.text', async ($, e, next) =>
    (e.kind === 'commit' || e.kind === 'pr') && (await read($, gitGuardA)) ? { text: '' } : next(e),
  )

  // ── tool calls: headless, git guard, docs ──
  on('tool.call', async ($, e, next) => {
    const tool = e.tool as string
    const isShell = tool === 'Bash' || tool === 'PowerShell'
    const command = isShell ? String((e as { command?: unknown }).command ?? '') : ''
    let ev = e

    // headless guard
    const mode = await read($, headlessA)
    if (mode === 'headless') {
      if (GUI_TOOL.test(tool)) {
        return { deny: 'hollow-mod: HEADLESS mode active, GUI tools are blocked. Use a headless alternative or ask the user to switch to GUI (/hollow-headless gui).' }
      }
      if (isShell && GUI_CMD.some(re => re.test(command))) {
        return { deny: 'hollow-mod: HEADLESS mode active, this command would open a GUI app. Use the headless/batch variant (--headless, -batchmode -nographics) or ask to switch to GUI.' }
      }
    }

    // git guard: clean attribution
    if (isShell && (await read($, gitGuardA))) {
      const clean = scrubAttribution(command)
      if (clean !== command) {
        ev = { ...e, command: clean } as typeof e
        $.ui.toast('hollow-mod: AI attribution removed from commit/PR')
      }
    }

    const ran = await next(ev)

    // docs tracking
    if ((tool === 'Write' || tool === 'Edit') && ran.deny === undefined && ran.isError !== true) {
      const p = String((e as { file_path?: unknown }).file_path ?? '')
      if (/\.md$/i.test(p)) await addDoc($, p, tool)
    }
    return ran
  })

  // ── prompt context: headless mode only ──
  on('prompt.submit', async ($, e, next) => {
    const mode = await read($, headlessA)
    return mode === 'headless' ? next({ ...e, context: [...(e.context ?? []), HEADLESS_CONTEXT] }) : next(e)
  })

  // ── usage ──
  on('session.measure', async ($, e, next) => {
    const five = e.rateLimits.find(r => /five|5h/i.test(r.kind))
    const seven = e.rateLimits.find(r => /seven|7d|week/i.test(r.kind))
    await update($, usageA, () => ({
      ctxPercent: e.context.percent ?? null,
      ctxTokens: e.context.tokens ?? null,
      ctxWindow: e.context.window,
      fiveHour: five ? { percent: five.percentUsed, resetsAt: five.resetsAt ?? null } : null,
      sevenDay: seven ? { percent: seven.percentUsed, resetsAt: seven.resetsAt ?? null } : null,
      costUsd: e.cost?.usd ?? null,
    }))
    return next(e)
  })

  // session token totals, kept per session in the plugin store (no log file)
  on('turn.complete', async ($, e, next) => {
    const res = await next(e)
    const u = e.usage
    if (!u) return res
    await syncTokens($)
    await update($, tokensA, t => ({
      input: t.input + u.input_tokens,
      output: t.output + u.output_tokens,
      cacheRead: t.cacheRead + u.cache_read_input_tokens,
      cacheWrite: t.cacheWrite + u.cache_creation_input_tokens,
      turns: t.turns + 1,
    }))
    await saveTokens($)
    return res
  })

  // ── commands ──
  on('command.run', { command: 'hollow' }, async ($, e) => {
    const t = e.args.trim().toLowerCase()
    const map: Record<string, HollowTab> = { docs: 'docs', usage: 'usage', projects: 'projects', settings: 'settings' }
    if (map[t]) await update($, tabA, () => map[t]!)
    if (map[t] === 'projects' && !(await read($, projectsA))) await refreshProjects($)
    await $.ui.open({ id: PANE, title: 'hollow-mod' })
    return { text: 'hollow-mod panel opened.' }
  })

  on('command.run', { command: 'hollow-gitguard' }, async ($, e) => {
    const a = e.args.trim().toLowerCase()
    const cur = await read($, gitGuardA)
    const next = a === 'on' ? true : a === 'off' ? false : !cur
    await setGitGuard($, next)
    return { text: `git-guard: ${next ? 'ON (AI attribution is stripped)' : 'OFF (attribution kept)'}` }
  })

  on('command.run', { command: 'hollow-projects' }, async ($, e) => {
    await update($, tabA, () => 'projects')
    await note($, null)
    await update($, trashOpenA, () => false)
    await refreshProjects($)
    await $.ui.open({ id: PANE, title: 'hollow-mod' })
    const n = (await read($, projectsA))?.list.length ?? 0
    return { text: `Projects tab opened (${n} projects).` }
  })

  on('command.run', { command: 'hollow-trash' }, async $ => {
    await update($, tabA, () => 'projects')
    await note($, null)
    if (!(await read($, projectsA))) await refreshProjects($)
    await openTrash($, true)
    await $.ui.open({ id: PANE, title: 'hollow-mod' })
    const n = (await read($, trashA)).reduce((a, f) => a + f.items.length, 0)
    return { text: `Trash opened (${n} item${n === 1 ? '' : 's'}).` }
  })

  on('command.run', { command: 'hollow-rename' }, async ($, e) => {
    const m = /^(\S+)\s+(.+)$/.exec(e.args.trim())
    if (!m) return { text: 'Usage: /hollow-rename <session-id> <title>' }
    const id = m[1]!
    if (!isSafeId(id)) return { text: 'Invalid session id.' }
    // the selected project first, then every project folder
    const sel = await read($, projectSelA)
    let folder: string | null = sel && (await $.fs.exists(join(projectsDir(), sel, `${id}.jsonl`))) ? sel : null
    if (!folder) {
      try {
        for (const d of await $.fs.list(projectsDir())) {
          if (d.kind === 'dir' && (await $.fs.exists(join(projectsDir(), d.name, `${id}.jsonl`)))) {
            folder = d.name
            break
          }
        }
      } catch {
        /* no projects dir */
      }
    }
    if (!folder) return { text: `No saved session ${id}.` }
    try {
      return { text: await renameSession($, folder, id, m[2]!) }
    } catch (err) {
      return { text: `Rename failed: ${(err as Error).message ?? String(err)}` }
    }
  })

  on('command.run', { command: 'hollow-headless' }, async ($, e) => {
    const a = e.args.trim().toLowerCase()
    const cur = await read($, headlessA)
    const mode: HeadlessMode = a === 'headless' || a === 'gui' ? a : cur === 'headless' ? 'gui' : 'headless'
    await update($, headlessA, () => mode)
    await $.store.set('headless', mode)
    return { text: mode === 'headless' ? 'Apps mode: HEADLESS (GUI apps blocked)' : 'Apps mode: GUI (default)' }
  })

  // ── band above the prompt ──
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, bandHiddenA))) return next(e)
    return renderBand($, $.ui.resolve(e) as unknown as UI, e.props.bodyColumns)
  })

  // ── pane ──
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e) as unknown as UI
    const { Box } = ui
    const cols = e.props.bodyColumns
    const ctx: Ctx = {
      ui,
      cols,
      rows: e.viewport?.rows ?? 30,
      now: await $.clock.now(),
      size: sizeOf(cols),
      act: fn => () => void fn().catch(err => note($, `Error: ${oneLine((err as Error)?.message ?? String(err), 160)}`)),
    }
    const tab = await read($, tabA)
    const body =
      tab === 'docs' ? await docsView($, ctx) : tab === 'usage' ? await usageView($, ctx) : tab === 'projects' ? await projectsView($, ctx, e.surface) : await settingsView($, ctx)
    return (
      <Box flexDirection="column" gap={1}>
        {await panelHeader($, ctx, tab)}
        {body}
      </Box>
    )
  })
}
