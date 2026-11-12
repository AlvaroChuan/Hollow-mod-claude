# 001 — Projects tab (session manager) and research removal

- **Status:** Implemented
- **Date:** 2026-11-10
- **ADRs:** ADR-001, ADR-002, ADR-003 (mod renamed to hollow-mod)

## Goal
Replace the research feature with a **Projects** tab in the `/hollow` panel that lists every project Claude Code has
sessions for, lets the user switch to one (a brand-new session in that project), and manages its saved sessions: rename, resume (as `/resume`) and delete.
Claude Code's own `/resume` only shows the current project's sessions and cannot delete them.

## Scope
- In:
  - Remove research completely: `/steel-research (old name)`, `research_start`, `research_update`, research tab, band segment,
    prompt context, `SteelResearch`/`StageStatus`/`SteelScore` types, `research:*` store keys, tests. Session kind
    `research` stays as a plain kind (no panel).
  - Projects tab: project list → session list per project, with rename / resume / delete.
  - Optional command `/hollow-projects` that opens the panel on that tab.
- Out:
  - Editing transcript contents, merging or exporting sessions.
  - Managing Desktop-app sidebar groups or cloud sessions (they are not in `~/.claude/projects`).

## Design

### Data source (ADR-001)
Claude Code stores each session as `~/.claude/projects/<encoded-cwd>/<sessionId>.jsonl` (plus an optional
`<sessionId>/` folder for subagents/tool results, and a `memory/` folder per project).

- **Project list:** `$.fs.list(<home>/.claude/projects)` → one entry per folder.
  - **Path:** the folder name encodes the cwd lossily (`C:\a-b\c.d` → `C--a-b-c-d`), so the real path is read from the
    first line with a `"cwd"` field in the newest `.jsonl` (read only the head of the file).
  - **Last modified:** newest `mtimeMs` among the folder's `.jsonl` files.
  - Sorted newest first. Folders with no `.jsonl` are skipped.
  - Filter (toggle, default on): hide Desktop scratch workspaces (`…-Claude-Data-…-scratch-…`).
- **Session list (selected project):** each `<id>.jsonl`, with:
  - **Title:** last `custom-title` line's `customTitle`; else the `last-prompt`/first user prompt, trimmed; else the id.
    Extracted with a system command over the file (PowerShell `Select-String` on Windows, `grep` elsewhere) via
    `$.process.run`, so transcripts of any size work and nothing over 4 MiB is loaded into the plugin.
  - **Date:** file `mtimeMs`; size shown as a hint.
  - Sorted newest first. The current session is marked and cannot be deleted.
- **Caching:** lists are read on tab open and on a Refresh button, not on every render. The `cwd` is read the same
  way as titles (system command, first match only).
- **Home dir:** from `$.env` (`USERPROFILE` / `HOME`).

### Actions
| Action | Mechanism | Notes |
|---|---|---|
| Select project | Replace the current session with a **new session in that project**: `/cd <path>` then `/clear` via `$.command.run` (new transcript, new root: its CLAUDE.md, memory and permissions apply). Then the tab shows that project's sessions. | Spike needed. If not possible from a mod, fall back to showing `cd "<path>"; claude` to copy. Asks confirmation first, since it ends the current conversation (it stays resumable). |
| Resume | `$.command.run({ command: 'resume', args: <sessionId> })` | Spike needed: does built-in `/resume <id>` accept an id from another project, and does it work in the Desktop app? Fallback: copy `claude --resume <id>` (with `cd <path>`) to show/copy. Since 0.5.1 it always tries first (`/cd` when another project and available, then `/resume <id>`) and copies only when the host refuses. |
| Rename | Current session: `$.command.run({ command: 'rename', args })`. Other sessions: append `{"type":"custom-title","customTitle":…,"sessionId":…}` to its `.jsonl` (ADR-002) | Same line Claude Code writes itself. |
| Delete | ADR-002: move `<id>.jsonl` and `<id>/` to `~/.claude/hollow-trash/<encoded-cwd>/` via `$.process.run`, one confirm in the UI (ADR-005; was two-step) | Never the current session. Optional "Empty trash" button with its own confirm. |

### UI (Pane tab `projects`)
- **Projects view:** rows `name · path · last modified (ago)`, newest first; `Refresh`, `Show scratch` toggle.
  Selecting a row → confirm → new session in that project → sessions view of it.
- **Sessions view:** `← Projects` button, project path header, rows `title · date · size`, and per row buttons
  `Resume`, `Rename`, `Delete`. Rename opens an `Input` (desktop) or a prompt fallback in the terminal
  (`/hollow-rename <id> <title>` command). Delete shows `Confirm delete?` → `Yes` / `No`.
- Long lists paginate by `e.viewport.rows`.

### State
New atoms: `projects` (list + loadedAt), `projectSel` (folder name | null), `sessions` (list for the selected
project), `confirmDelete` (session id | null), `renaming` (session id | null), `showScratch` (bool).
`SteelTab` becomes `'docs' | 'usage' | 'projects' | 'settings'`.

## Implementation plan
1. Remove research — `hooks/register.tsx`, `types/index.d.ts`, `tests/steel.test.tsx`; run the gate.
2. Spike (in a live session): check `$.command.list()` for `cd`, `clear`, `resume`, `rename`; try `/cd` + `/clear`
   and `/resume <id>` of another project via `$.command.run`, in CLI and Desktop; record results here.
3. Read layer: `listProjects`, `listSessions`, `readTitle`, `readCwd` helpers + tests with mocked `fs.list`/`fs.read`.
4. Actions: rename (append line), delete (move to trash with `process.run`), resume/cd via `command.run` + tests.
5. Projects tab UI + `/hollow-projects` and `/hollow-rename` commands + tests on both surfaces.
6. Update `.claude/map.md`, `status.md`; README later with the plugin.json pass.

## Decisions (2026-11-10)
- Selecting a project replaces the current session with a new one in that project (not a `/cd` inside the current one).
- Titles and `cwd` come from a system command, not `$.fs.read`.
- Deleting sessions never touches the project's `memory/` folder.

## Spike results (2026-11-10)
Run with a throwaway mod under `claude -p --plugin-dir` (headless; the interactive CLI and the Desktop app cannot be
driven from the model, so they are **not verified**):
- `$.command.list()` has `clear` and `rename`; it has **no `cd`** and **no `resume`** in this build (2.1.321).
- `$.command.run({ command: 'rename', args })` works and writes `{"type":"custom-title","customTitle":…,"sessionId":…}`
  to the transcript (the format ADR-002 relies on).
- `$.command.run` from inside a `command.run` hook is refused by the host ("it would wait on the turn this hook is
  holding"). `/hollow-rename` therefore defers `/rename` with `$.clock.after(0, …)`; button presses call it directly.
- The Desktop app writes `custom-title` lines too, so its session names show up as titles.

### What was built from it
- **Select project** opens its session list (browsing never ends the current session). The **New session here** button
  runs `/cd` + `/clear` after a confirm *if* both commands exist at runtime; otherwise (this build) it copies
  `cd "<path>"; claude` to the clipboard and shows it in the tab.
- **Resume** runs `/resume <id>` when the command exists and the session belongs to the current project; otherwise it
  copies `cd "<path>"; claude --resume <id>`.
- Both checks are made per press with `$.command.list()`, so a future build with `/cd` or `/resume` gets the direct path
  without code changes.
- System commands: one `powershell.exe` (or `sh`) call per listing; paths go in on stdin, never quoted into the
  script. Project paths are cached in the store (`projectPaths`), so Refresh only scans new folders. Measured ~2.5 s
  for 13 MB of transcripts.
- Trash name clash: an item already in the trash gets a `.<yyyyMMddHHmmss>` suffix. Empty trash refuses any folder not
  named `hollow-trash`.

## Open questions
- Interactive CLI and Desktop: does `$.command.list()` list `resume` there (it is missing headless)? To be checked by
  hand; the code adapts either way.
