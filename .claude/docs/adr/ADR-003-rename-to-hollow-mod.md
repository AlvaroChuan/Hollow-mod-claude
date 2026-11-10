# ADR-003: Rename the mod to hollow-mod

- **Status:** Accepted
- **Date:** 2026-11-10
- **Related:** ../design/001-projects-tab.md, ADR-002-session-delete-and-rename.md

## Context
The mod came from a friend as `steel-mod`. After the adaptation (research removed, Projects tab added) it is the user's
own mod and should carry its own name.

## Decision
Rename everything the mod exposes from `steel` to `hollow`:
- Plugin name `hollow-mod` (plugin.json, `$.state` keys, store, tool prefix `mcp__hollow-mod__`).
- Commands `/hollow`, `/hollow-projects`, `/hollow-rename`, `/hollow-kind`, `/hollow-gitguard`, `/hollow-headless`;
  pane id `hollow`.
- Types `Hollow*`; tests `tests/hollow.test.tsx`.
- The trash folder of ADR-002 becomes `~/.claude/hollow-trash/` (the rest of ADR-002 stands).

## Alternatives considered
- Keep `steel-mod` — it names the friend's project, not this one.
- Rename only the commands — the plugin name, store and tool names would keep the old name, and the two would drift.

## Consequences
- The plugin store is per plugin name: anything stored under `steel-mod` would not carry over. Checked on 2026-11-10:
  no `steel-mod` store and no `~/.claude/steel-trash/` existed, so nothing was lost.
- A setup that loads the mod by path keeps working; one that enabled it by name must enable `hollow-mod`.
- The repository folder is still named `steel-mod`; renaming it is left to the user (its Claude Code project folder and
  memory follow the path).
