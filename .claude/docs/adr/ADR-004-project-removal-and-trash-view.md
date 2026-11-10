# ADR-004: Project removal keeps memory/; trash restore and delete-forever

- **Status:** Accepted (two-step confirm superseded by ADR-005)
- **Date:** 2026-11-10
- **Related:** ../design/001-projects-tab.md, ADR-002-session-delete-and-rename.md

## Context
The Projects tab could only delete single sessions and empty the whole trash. We want to remove a whole project, see
what is in `~/.claude/hollow-trash/`, restore items and delete single items for good. ADR-002 says `memory/` is never
deleted. `$.fs` still has no move or delete.

## Decision
- **Remove project:** move every `<id>.jsonl` and its `<id>/` folder to `hollow-trash/<folder>/` (the same MOVE script
  as a session delete), after a two-step confirm. `memory/` stays in place; a folder with no transcripts is already
  hidden from the list. The current project cannot be removed.
- **Trash view:** list `hollow-trash/<folder>/` entries. A session is `<id>.jsonl[.ts]` plus `<id>[.ts]/`, where `.ts` is
  MOVE's collision suffix; other folders show as their own item. Titles come from the same scan as the sessions list.
- **Restore:** move items back to `projects/<folder>/`, stripping the suffix. If any target already exists, nothing is
  restored (checked before running, and the script also stops on an existing target).
- **Delete forever:** one confirm, then a PURGE script that takes the trash root first and removes only paths inside
  it (no `..`). Root must be named `hollow-trash`. Empty trash folders are removed after a restore or delete.

## Alternatives considered
- Move the whole project folder, `memory/` included — breaks ADR-002's rule and would lose project memory on purge.
- Restore by overwriting — could silently replace a newer transcript; rejected.

## Consequences
- A removed project returns with Restore all; its memory never left.
- A transcript in the trash whose id also exists in the project (deleted, then recreated) cannot be restored until the
  live one is moved away.
- Two more system scripts (PowerShell and sh), checked by hand against real files.
