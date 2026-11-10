# ADR-002: Delete sessions to a trash folder; rename by appending a custom-title line

- **Status:** Accepted (two-step confirm superseded by ADR-005)
- **Date:** 2026-11-10
- **Related:** ../design/001-projects-tab.md, ADR-001-read-sessions-from-disk.md

## Context
The Projects tab must rename and delete sessions. `$.fs` has no delete or move. Claude Code stores a session's title
as `{"type":"custom-title","customTitle":"…","sessionId":"…"}` lines in the transcript; the last one wins.
Deleting a transcript is irreversible and a mis-click is easy in a panel.

## Decision
- **Delete:** move `<id>.jsonl` and its `<id>/` folder to `~/.claude/steel-trash/<encoded-cwd>/` with
  `$.process.run`, after a two-step confirm. The running session can never be deleted. An "Empty trash" action, with its
  own confirm, removes the trash permanently. The project's `memory/` folder is never deleted.
- **Rename:** for the running session use the built-in `/rename`; for any other session append one `custom-title` line
  to its transcript (read + write with `$.fs`, or append via `$.process.run` for files over 4 MiB).

## Alternatives considered
- Hard delete straight away — irreversible; rejected.
- Rename by rewriting earlier `custom-title` lines — needless rewrite of large files; appending is what Claude Code does.

## Consequences
- Deleted sessions can be restored by moving the files back; trash grows until emptied.
- Relies on `$.process.run` (PowerShell `Move-Item` on Windows, `mv` elsewhere) — platform branch needed.
- If Claude Code changes the title line format, renames silently stop showing; tests pin the current format.
