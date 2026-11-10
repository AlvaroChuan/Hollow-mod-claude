import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, RenderSurface } from 'claude-code'

import type {
  HeadlessMode,
  SessionKind,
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

const kindA = atom({ plugin: 'hollow-mod', key: 'kind' } as const, 'none')
const usageA = atom({ plugin: 'hollow-mod', key: 'usage' } as const, null)
const ZERO_TOKENS: HollowTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 }
const tokensA = atom({ plugin: 'hollow-mod', key: 'tokens' } as const, ZERO_TOKENS)
const docsA = atom({ plugin: 'hollow-mod', key: 'docs' } as const, [])
const docSelA = atom({ plugin: 'hollow-mod', key: 'docSelected' } as const, null)
const docRevA = atom({ plugin: 'hollow-mod', key: 'docRev' } as const, 0)
const headlessA = atom({ plugin: 'hollow-mod', key: 'headless' } as const, 'off')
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

const KINDS: { id: SessionKind; label: string; color: string }[] = [
  { id: 'coding', label: 'CODING', color: 'green' },
  { id: 'plan', label: 'PLAN', color: 'cyan' },
  { id: 'research', label: 'RESEARCH', color: 'magenta' },
  { id: 'debug', label: 'DEBUG', color: 'red' },
  { id: 'review', label: 'REVIEW', color: 'yellow' },
  { id: 'none', label: 'NO KIND', color: 'gray' },
]
const kindInfo = (k: SessionKind) => KINDS.find(x => x.id === k) ?? KINDS[KINDS.length - 1]!

const fmtTok = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${n}`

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

const HEADLESS_CONTEXT: Record<Exclude<HeadlessMode, 'off'>, string> = {
  headless:
    'hollow-mod: HEADLESS MODE active. Do not open GUI applications (browsers, editors, Unity/Godot with a window, file explorer). ' +
    'Use headless/batch variants (`--headless`, `-batchmode -nographics`, CLIs, tests). Browser and computer-use tools are blocked.',
  gui: 'hollow-mod: GUI MODE allowed. You may open GUI applications directly when that is the most useful option.',
}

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
  return `Session moved to ${join(trashDir(), folder)}.`
}

export async function emptyTrash($: $T): Promise<string> {
  if (!(await $.fs.exists(trashDir()))) return 'Trash is already empty.'
  await sys($, EMPTY_PS, EMPTY_SH, [trashDir()])
  await update($, trashA, () => [])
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
}

async function openTrash($: $T, isOpen: boolean) {
  await update($, trashOpenA, () => isOpen)
  await update($, confirmPurgeA, () => null)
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

// ───────────────────────── register ─────────────────────────

export const register: Register = on => {
  // ── session start ──
  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    isWin = /^[a-zA-Z]:[\\/]/.test(cwd) || cwd.includes('\\')
    home = (isWin ? await $.env.get('USERPROFILE') : undefined) ?? (await $.env.get('HOME')) ?? ''

    const mode = ((await $.store.get('headless')) as HeadlessMode | undefined) ?? 'off'
    await update($, headlessA, () => mode)
    const guard = (await $.store.get('gitGuard')) as boolean | undefined
    await update($, gitGuardA, () => guard ?? true)
    await scanDocs($)
    tokensFor = ''
    await syncTokens($)

    const cmds: [string, string, string?][] = [
      ['hollow', 'Open the hollow-mod panel (docs | usage | projects | settings)', '[tab]'],
      ['hollow-kind', 'Set the session kind', 'coding|plan|research|debug|review'],
      ['hollow-gitguard', 'Strip AI attribution from commits/PRs (default on)', 'on|off'],
      ['hollow-headless', 'GUI apps mode', 'headless|gui|off'],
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
    return mode === 'off' ? next(e) : next({ ...e, context: [...(e.context ?? []), HEADLESS_CONTEXT[mode]] })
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

  on('command.run', { command: 'hollow-kind' }, async ($, e) => {
    const k = e.args.trim().toLowerCase()
    const alias: Record<string, SessionKind> = { planning: 'plan', code: 'coding' }
    const kind = (alias[k] ?? k) as SessionKind
    if (!KINDS.some(x => x.id === kind)) return { text: `Kinds: ${KINDS.map(x => x.id).join(', ')}` }
    await update($, kindA, () => kind)
    return { text: `Session kind: ${kindInfo(kind).label}` }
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
    const mode: HeadlessMode = a === 'headless' || a === 'gui' || a === 'off' ? a : cur === 'headless' ? 'off' : 'headless'
    await update($, headlessA, () => mode)
    await $.store.set('headless', mode)
    return { text: `Apps mode: ${mode.toUpperCase()}` }
  })

  // ── band above the prompt ──
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, bandHiddenA))) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const kind = kindInfo(await read($, kindA))
    const u = await read($, usageA)
    const t = await read($, tokensA)
    const mode = await read($, headlessA)
    const guard = await read($, gitGuardA)
    const now = await $.clock.now()
    const narrow = e.props.bodyColumns < 100
    const tokTotal = t.input + t.output + t.cacheRead + t.cacheWrite
    const div = () => <Text dimColor> │ </Text>

    const parts: RenderChildren[] = []
    parts.push(<Text bold color={kind.color}>{kind.label}</Text>)
    parts.push(div())
    parts.push(
      <Text color={pctColor(u?.ctxPercent ?? 0, 60, 80)}>
        ctx {u?.ctxPercent != null ? `${u.ctxPercent}%` : '–'}
        {!narrow && u?.ctxTokens != null ? ` (${fmtTok(u.ctxTokens)}/${fmtTok(u.ctxWindow)})` : ''}
      </Text>,
    )
    if (u?.fiveHour) {
      parts.push(div())
      parts.push(
        <Text color={pctColor(u.fiveHour.percent, 60, 85)}>
          5h {narrow ? '' : bar(u.fiveHour.percent / 100, 8) + ' '}
          {Math.round(u.fiveHour.percent)}%{resetLabel(u.fiveHour.resetsAt, now)}
        </Text>,
      )
    }
    if (u?.sevenDay) {
      parts.push(div())
      parts.push(
        <Text color={pctColor(u.sevenDay.percent, 60, 85)}>
          7d {narrow ? '' : bar(u.sevenDay.percent / 100, 8) + ' '}
          {Math.round(u.sevenDay.percent)}%{narrow ? '' : resetLabel(u.sevenDay.resetsAt, now)}
        </Text>,
      )
    }
    parts.push(div())
    parts.push(
      <Text>
        {fmtTok(tokTotal)} tok{u?.costUsd != null ? ` · API≈$${u.costUsd.toFixed(2)}` : ''}
      </Text>,
    )
    if (!guard) {
      parts.push(div())
      parts.push(<Text color="yellow">ATTRIB ON</Text>)
    }
    if (mode !== 'off') {
      parts.push(div())
      parts.push(<Text color={mode === 'headless' ? 'cyan' : 'yellow'}>{mode === 'headless' ? 'HEADLESS' : 'GUI'}</Text>)
    }

    return (
      <Box flexDirection="row" flexWrap="wrap" alignItems="center">
        <Box flexDirection="row" flexWrap="wrap" flexGrow={1}>
          {parts}
        </Box>
        <Box flexDirection="row" gap={1}>
          <Button
            key="mode"
            label={mode === 'headless' ? 'GUI' : 'Headless'}
            hotkey="h"
            onPress={async () => {
              const m: HeadlessMode = mode === 'headless' ? 'gui' : 'headless'
              await update($, headlessA, () => m)
              await $.store.set('headless', m)
            }}
          />
          <Button key="panel" label="Panel" hotkey="p" onPress={() => void $.ui.open({ id: PANE, title: 'hollow-mod' })} />
          <Button key="hide" label="✕" plain onPress={() => void update($, bandHiddenA, () => true)} />
        </Box>
      </Box>
    )
  })

  // ── pane ──
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Markdown, Input } = $.ui.resolve(e)
    const tab = await read($, tabA)
    const cols = e.props.bodyColumns
    const rows = e.viewport?.rows ?? 30
    const now = await $.clock.now()

    const tabs: [HollowTab, string][] = [
      ['docs', 'Docs'],
      ['usage', 'Usage'],
      ['projects', 'Projects'],
      ['settings', 'Settings'],
    ]
    const header = (
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        {tabs.map(([id, label], i) => (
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
        ))}
      </Box>
    )

    let body: RenderChildren = null

    if (tab === 'docs') {
      const docs = await read($, docsA)
      const sel = await read($, docSelA)
      await read($, docRevA)
      const listRoom = Math.max(4, Math.min(12, Math.floor(rows / 3)))
      let content = ''
      if (sel) {
        try {
          content = (await $.fs.read(sel)) as string
          if (content.length > 60_000) content = content.slice(0, 60_000) + '\n\n… (truncated)'
        } catch {
          content = `_Could not read ${sel}_`
        }
      }
      body = (
        <Box flexDirection="column">
          <Box flexDirection="row" gap={1}>
            <Text dimColor>{docs.length} .md documents</Text>
            <Button key="rescan" label="Rescan" plain onPress={() => void scanDocs($)} />
            {sel ? <Button key="reload" label="Reload" plain onPress={() => void update($, docRevA, n => n + 1)} /> : null}
          </Box>
          {docs.length === 0 ? <Text dimColor>No .md documents created in this project yet.</Text> : null}
          {docs.slice(0, listRoom).map((d, i) => (
            <Button
              key={`doc-${i}`}
              plain
              label={`${sel && norm(sel) === norm(d.path) ? '▶ ' : '  '}${rel(d.path).slice(-Math.max(20, cols - 10))}  · ${ago(now, d.at)}`}
              onPress={() => void update($, docSelA, () => d.path)}
            />
          ))}
          <Text dimColor>{'─'.repeat(Math.max(10, Math.min(cols, 80)))}</Text>
          {sel ? <Markdown key="doc" text={content || '_(empty)_'} /> : <Text dimColor>Pick a document to view it (read-only).</Text>}
        </Box>
      )
    } else if (tab === 'usage') {
      const u = await read($, usageA)
      const t = await read($, tokensA)
      const w = Math.max(10, Math.min(30, cols - 30))
      const tot = t.input + t.output + t.cacheRead + t.cacheWrite
      body = (
        <Box flexDirection="column">
          <Text bold>Context</Text>
          <Text>
            {bar((u?.ctxPercent ?? 0) / 100, w)} {u?.ctxPercent ?? '–'}%{' '}
            {u?.ctxTokens != null ? `${fmtTok(u.ctxTokens)} / ${fmtTok(u.ctxWindow)}` : ''}
          </Text>
          <Text bold>Subscription quota</Text>
          {u?.fiveHour ? (
            <Text>
              5h {bar(u.fiveHour.percent / 100, w)} {Math.round(u.fiveHour.percent)}%{resetLabel(u.fiveHour.resetsAt, now)}
            </Text>
          ) : (
            <Text dimColor>5h: no reading yet</Text>
          )}
          {u?.sevenDay ? (
            <Text>
              7d {bar(u.sevenDay.percent / 100, w)} {Math.round(u.sevenDay.percent)}%{resetLabel(u.sevenDay.resetsAt, now)}
            </Text>
          ) : null}
          <Text bold>Session</Text>
          <Text>
            API-equivalent cost: {u?.costUsd != null ? `$${u.costUsd.toFixed(4)}` : '–'} · {t.turns} turns
          </Text>
          <Text>
            Input {fmtTok(t.input)} · Output {fmtTok(t.output)} · Cache R {fmtTok(t.cacheRead)} · Cache W {fmtTok(t.cacheWrite)}
          </Text>
          <Text>Total {fmtTok(tot)} tokens</Text>
        </Box>
      )
    } else if (tab === 'projects') {
      const proj = await read($, projectsA)
      const sel = await read($, projectSelA)
      const msg = await read($, projectsNoteA)
      const page = await read($, projectsPageA)
      const currentId = await $.session.id()
      const act = (fn: () => Promise<unknown>) => () =>
        void fn().catch(err => note($, `Error: ${oneLine((err as Error)?.message ?? String(err), 160)}`))
      const pager = (total: number, per: number) =>
        total > per ? (
          <Box flexDirection="row" gap={1}>
            <Text dimColor>
              page {page + 1}/{Math.ceil(total / per)}
            </Text>
            {page > 0 ? <Button key="page-prev" label="‹ Prev" plain onPress={() => void update($, projectsPageA, n => Math.max(0, n - 1))} /> : null}
            {(page + 1) * per < total ? <Button key="page-next" label="Next ›" plain onPress={() => void update($, projectsPageA, n => n + 1)} /> : null}
          </Box>
        ) : null
      const noteRow = msg ? (
        <Box flexDirection="row" gap={1}>
          <Text color="cyan">{msg}</Text>
          <Button key="note-clear" label="✕" plain onPress={() => void note($, null)} />
        </Box>
      ) : null
      const p = sel ? (proj?.list.find(x => x.folder === sel) ?? null) : null
      const isTrashOpen = await read($, trashOpenA)
      const confirmTrash = await read($, confirmTrashA)
      const emptyTrashRow = confirmTrash ? (
        <Box flexDirection="row" gap={1}>
          <Text color="red">Permanently delete everything in ~/.claude/hollow-trash?</Text>
          <Button
            key="trash-yes"
            label="Empty it"
            variant="primary"
            onPress={act(async () => {
              await update($, confirmTrashA, () => false)
              await note($, await emptyTrash($))
            })}
          />
          <Button key="trash-no" label="Cancel" onPress={() => void update($, confirmTrashA, () => false)} />
        </Box>
      ) : null

      if (!proj) {
        body = (
          <Box flexDirection="column">
            <Text dimColor>Projects not loaded yet.</Text>
            <Button key="proj-refresh" label="Load projects" onPress={act(() => refreshProjects($))} />
          </Box>
        )
      } else if (isTrashOpen) {
        const trash = await read($, trashA)
        const confirmPurge = await read($, confirmPurgeA)
        const total = trash.reduce((a, f) => a + f.items.length, 0)
        const purgeRow = (id: string, what: string, folder: string, key: string | null) =>
          confirmPurge === id ? (
            <Box flexDirection="row" gap={1}>
              <Text color="red">Delete {what} for good? This cannot be undone.</Text>
              <Button
                key="purge-yes"
                label="Delete forever"
                variant="primary"
                onPress={act(async () => {
                  await update($, confirmPurgeA, () => null)
                  await note($, await purgeFromTrash($, folder, key))
                })}
              />
              <Button key="purge-no" label="Cancel" onPress={() => void update($, confirmPurgeA, () => null)} />
            </Box>
          ) : null
        body = (
          <Box flexDirection="column">
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              <Button key="trash-back" label="← Projects" onPress={act(() => openTrash($, false))} />
              <Text bold>Trash</Text>
              <Text dimColor>
                {total} item{total === 1 ? '' : 's'} in ~/.claude/hollow-trash
              </Text>
              <Button key="trash-refresh" label="Refresh" plain onPress={act(() => refreshTrash($))} />
              {confirmTrash || total === 0 ? null : <Button key="trash-empty" label="Empty trash" plain onPress={() => void update($, confirmTrashA, () => true)} />}
            </Box>
            {emptyTrashRow}
            {noteRow}
            {total === 0 ? <Text dimColor>The trash is empty.</Text> : null}
            {trash.map(f => (
              <Box key={`tf-${f.folder}`} flexDirection="column">
                <Box flexDirection="row" gap={1} flexWrap="wrap">
                  <Text bold>{f.path ?? f.folder}</Text>
                  <Text dimColor>· {f.items.length}</Text>
                  <Button key={`trestore-${f.folder}`} label="Restore all" plain onPress={act(async () => note($, await restoreFromTrash($, f.folder, null)))} />
                  <Button key={`tpurge-${f.folder}`} label="Delete forever" plain onPress={() => void update($, confirmPurgeA, () => f.folder)} />
                </Box>
                {purgeRow(f.folder, `all of ${f.path ? baseName(f.path) : f.folder}`, f.folder, null)}
                {f.items.map(it => {
                  const id = `${f.folder}/${it.key}`
                  return (
                    <Box key={`ti-${id}`} flexDirection="column">
                      <Box flexDirection="row" gap={1} flexWrap="wrap">
                        <Text>  {it.title}</Text>
                        <Text dimColor>
                          {stamp(it.at)}
                          {it.size ? ` · ${fmtSize(it.size)}` : ''} · {it.id.slice(0, 8)}
                        </Text>
                        <Button key={`trestore-${id}`} label="Restore" plain onPress={act(async () => note($, await restoreFromTrash($, f.folder, it.key)))} />
                        <Button key={`tpurge-${id}`} label="Delete forever" plain onPress={() => void update($, confirmPurgeA, () => id)} />
                      </Box>
                      {purgeRow(id, 'this session', f.folder, it.key)}
                    </Box>
                  )
                })}
              </Box>
            ))}
          </Box>
        )
      } else if (!sel || !p) {
        const scratch = await read($, showScratchA)
        const list = proj.list.filter(x => scratch || !x.isScratch)
        const hidden = proj.list.length - list.length
        const per = Math.max(5, rows - 10)
        const start = Math.min(page * per, Math.max(0, list.length - 1))
        body = (
          <Box flexDirection="column">
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              <Text dimColor>
                {list.length} projects{hidden ? ` (+${hidden} scratch hidden)` : ''} · loaded {ago(now, proj.loadedAt)} ago
              </Text>
              <Button key="proj-refresh" label="Refresh" plain onPress={act(() => refreshProjects($))} />
              <Button key="proj-scratch" label={scratch ? 'Hide scratch' : 'Show scratch'} plain onPress={() => void update($, showScratchA, v => !v)} />
              <Button key="trash-open" label="Trash" plain onPress={act(() => openTrash($, true))} />
              {confirmTrash ? null : <Button key="trash-empty" label="Empty trash" plain onPress={() => void update($, confirmTrashA, () => true)} />}
            </Box>
            {emptyTrashRow}
            {noteRow}
            {list.length === 0 ? <Text dimColor>No saved sessions found in ~/.claude/projects.</Text> : null}
            {list.slice(start, start + per).map(x => (
              <Button
                key={`proj-${x.folder}`}
                plain
                label={`${isCurrentProject(x) ? '● ' : '  '}${x.path ? baseName(x.path) : x.folder} · ${(x.path ?? x.folder).slice(-Math.max(20, cols - 40))} · ${x.sessions} · ${ago(now, x.at)}`}
                onPress={act(() => openProject($, x.folder))}
              />
            ))}
            {pager(list.length, per)}
          </Box>
        )
      } else {
        const sessions = await read($, sessionsA)
        const confirmDel = await read($, confirmDeleteA)
        const renaming = await read($, renamingA)
        const confirmNew = await read($, confirmNewA)
        const confirmRemove = await read($, confirmRemoveA)
        const here = isCurrentProject(p)
        const per = Math.max(3, Math.floor((rows - 10) / 3))
        const start = Math.min(page * per, Math.max(0, sessions.length - 1))
        body = (
          <Box flexDirection="column">
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              <Button key="proj-back" label="← Projects" onPress={act(() => openProject($, null))} />
              <Text bold>{p.path ?? p.folder}</Text>
              {here ? <Text dimColor>(current project)</Text> : null}
              <Button key="proj-reload" label="Refresh" plain onPress={act(() => openProject($, p.folder))} />
              {here ? null : (
                <Button
                  key="proj-new"
                  label="New session here"
                  onPress={act(async () => {
                    if ((await hasCommand($, 'cd')) && (await hasCommand($, 'clear'))) await update($, confirmNewA, () => true)
                    else await newSessionIn($, p, e.surface)
                  })}
                />
              )}
              {here || confirmRemove ? null : (
                <Button key="proj-remove" label="Remove project" plain onPress={() => void update($, confirmRemoveA, () => 1 as const)} />
              )}
            </Box>
            {confirmRemove ? (
              <Box flexDirection="row" gap={1} flexWrap="wrap">
                <Text color="red">
                  {confirmRemove === 1
                    ? `Remove this project? Its ${sessions.length} session${sessions.length === 1 ? '' : 's'} go to the trash.`
                    : 'Sure? Restore it from Trash; memory/ stays in place.'}
                </Text>
                {confirmRemove === 1 ? (
                  <Button key="remove-yes" label="Yes" onPress={() => void update($, confirmRemoveA, () => 2 as const)} />
                ) : (
                  <Button
                    key="remove-confirm"
                    label="Remove"
                    variant="primary"
                    onPress={act(async () => {
                      const msg = await removeProject($, p.folder)
                      await openProject($, null)
                      await note($, msg)
                    })}
                  />
                )}
                <Button key="remove-no" label="No" onPress={() => void update($, confirmRemoveA, () => null)} />
              </Box>
            ) : null}
            {confirmNew ? (
              <Box flexDirection="row" gap={1}>
                <Text color="yellow">Replace this session with a new one in {p.path}? The current conversation stays resumable.</Text>
                <Button
                  key="new-yes"
                  label="Start"
                  variant="primary"
                  onPress={act(async () => {
                    await update($, confirmNewA, () => false)
                    await newSessionIn($, p, e.surface)
                  })}
                />
                <Button key="new-no" label="Cancel" onPress={() => void update($, confirmNewA, () => false)} />
              </Box>
            ) : null}
            {noteRow}
            {sessions.length === 0 ? <Text dimColor>No saved sessions.</Text> : null}
            {sessions.slice(start, start + per).map(s => {
              const isCur = s.id === currentId
              return (
                <Box key={`ses-${s.id}`} flexDirection="column">
                  <Text bold={isCur} color={isCur ? 'green' : undefined}>
                    {isCur ? '● ' : ''}
                    {s.title}
                  </Text>
                  <Box flexDirection="row" gap={1} flexWrap="wrap">
                    <Text dimColor>
                      {stamp(s.at)} · {fmtSize(s.size)} · {s.id.slice(0, 8)}
                    </Text>
                    {isCur ? null : <Button key={`resume-${s.id}`} label="Resume" plain onPress={act(() => resumeSession($, p, s.id, e.surface))} />}
                    <Button key={`rename-${s.id}`} label="Rename" plain onPress={() => void update($, renamingA, () => s.id)} />
                    {isCur ? null : (
                      <Button key={`del-${s.id}`} label="Delete" plain onPress={() => void update($, confirmDeleteA, () => ({ id: s.id, step: 1 as const }))} />
                    )}
                  </Box>
                  {renaming === s.id ? (
                    <Box flexDirection="row" gap={1}>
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
                  {confirmDel?.id === s.id ? (
                    <Box flexDirection="row" gap={1}>
                      <Text color="red">
                        {confirmDel.step === 1 ? 'Delete this session?' : 'Sure? It moves to ~/.claude/hollow-trash (Empty trash removes it for good).'}
                      </Text>
                      {confirmDel.step === 1 ? (
                        <Button key="del-yes" label="Yes" onPress={() => void update($, confirmDeleteA, () => ({ id: s.id, step: 2 as const }))} />
                      ) : (
                        <Button
                          key="del-confirm"
                          label="Delete"
                          variant="primary"
                          onPress={act(async () => {
                            await update($, confirmDeleteA, () => null)
                            await note($, await deleteSession($, p.folder, s.id))
                          })}
                        />
                      )}
                      <Button key="del-no" label="No" onPress={() => void update($, confirmDeleteA, () => null)} />
                    </Box>
                  ) : null}
                </Box>
              )
            })}
            {pager(sessions.length, per)}
          </Box>
        )
      }
    } else {
      const kind = await read($, kindA)
      const mode = await read($, headlessA)
      const guard = await read($, gitGuardA)
      const hidden = await read($, bandHiddenA)
      body = (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="column">
            <Text bold>Session kind</Text>
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              {KINDS.filter(k => k.id !== 'none').map(k => (
                <Button
                  key={`kind-${k.id}`}
                  label={k.label}
                  variant={kind === k.id ? 'primary' : 'secondary'}
                  onPress={() => void update($, kindA, () => k.id)}
                />
              ))}
            </Box>
          </Box>
          <Box flexDirection="column">
            <Text bold>git-guard (AI attribution in commits/PRs)</Text>
            <Box flexDirection="row" gap={1}>
              <Button key="guard-on" label="Strip attribution" variant={guard ? 'primary' : 'secondary'} onPress={() => void setGitGuard($, true)} />
              <Button key="guard-off" label="Keep attribution" variant={guard ? 'secondary' : 'primary'} onPress={() => void setGitGuard($, false)} />
            </Box>
          </Box>
          <Box flexDirection="column">
            <Text bold>GUI apps</Text>
            <Box flexDirection="row" gap={1}>
              {(['off', 'headless', 'gui'] as HeadlessMode[]).map(m => (
                <Button
                  key={`mode-${m}`}
                  label={m === 'off' ? 'No rule' : m === 'headless' ? 'Headless only' : 'GUI allowed'}
                  variant={mode === m ? 'primary' : 'secondary'}
                  onPress={async () => {
                    await update($, headlessA, () => m)
                    await $.store.set('headless', m)
                  }}
                />
              ))}
            </Box>
          </Box>
          <Box flexDirection="column">
            <Text bold>Band above the prompt</Text>
            <Button key="band" label={hidden ? 'Show band' : 'Hide band'} onPress={() => void update($, bandHiddenA, v => !v)} />
          </Box>
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        {header}
        {body}
      </Box>
    )
  })
}
