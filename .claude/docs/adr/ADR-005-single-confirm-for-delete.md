# ADR-005: One confirmation for deleting a session or removing a project

- **Status:** Accepted
- **Date:** 2026-11-10
- **Related:** ADR-002-session-delete-and-rename.md, ADR-004-project-removal-and-trash-view.md, ../design/002-panel-layout.md

## Context
ADR-002 (delete a session) and ADR-004 (remove a project) asked twice before moving anything. Both actions only move
files to `~/.claude/hollow-trash/`, and the Trash view can now restore them, so the second question only adds a click.

## Decision
Deleting a session and removing a project ask once, in the shared confirm bar, which names what goes and says it can
be restored from Trash. Supersedes the two-step confirm of ADR-002 and ADR-004; the rest of both stays.
"Delete forever" and "Empty trash" keep their single confirm that says it cannot be undone.

## Alternatives considered
- Keep two steps — redundant now that a restore exists.
- No confirm at all — a mis-click would still need a trip to Trash; one question is cheap.

## Consequences
- One click fewer for the common case; still nothing is lost without a confirm.
- Tests pin the single confirm (`del-confirm`, `remove-confirm`; no `del-yes` / `remove-yes`).
