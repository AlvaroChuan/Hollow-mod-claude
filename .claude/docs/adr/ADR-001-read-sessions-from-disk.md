# ADR-001: Read projects and sessions from ~/.claude/projects

- **Status:** Accepted
- **Date:** 2026-11-10
- **Related:** ../design/001-projects-tab.md

## Context
The mod API (`$.session`) only exposes the running session (id, cwd, usage); there is no call to list other projects
or sessions. Claude Code keeps every session as a JSONL transcript under `~/.claude/projects/<encoded-cwd>/`, and
`$.fs.list` / `$.fs.read` accept absolute paths.

## Decision
Build the project and session lists by reading `~/.claude/projects` directly: folder per project, `.jsonl` per
session, real path from the transcript's `cwd` field, title from the last `custom-title` line, dates from file mtimes.

## Alternatives considered
- Engine API for session listing — does not exist in this version.
- Keep our own index of sessions in `$.store` — only knows sessions run with the mod loaded; misses everything else.

## Consequences
- Works for every past session, CLI and Desktop, without extra bookkeeping.
- Depends on an undocumented on-disk format: parsing must be defensive (skip bad lines, fall back to id/folder name)
  and the folder-name decoding must never be trusted for paths.
- Titles and `cwd` are extracted with a system command via `$.process.run` (`Select-String` / `grep`), so the 4 MiB
  `$.fs.read` cap does not matter; needs a Windows/POSIX branch.
