# Status

_Last updated: 2026-11-10_

## Current goal
hollow-mod (formerly steel-mod) adapted to my own needs. Version 0.5.0 is ready locally; next is a hand test in the
interactive CLI and the Desktop app.

## Done
- Fork cleaned of the original author (security review: no network or exfiltration; their `.git`, logs and old docs
  removed); renamed to **hollow-mod** (ADR-003); private repo `AlvaroChuan/Hollow-mod-claude`, installed from it as
  marketplace `hollow` + `hollow-mod@hollow`.
- git-guard with toggle (default on), optional headless mode (GUI is the default, no "no rule" mode), band with
  context / 5h / 7d / tokens / API≈$, Docs tab over the `.claude/` layout. Session kind removed entirely (0.4.0).
- Projects tab (design 001): projects, titled sessions, Resume, Rename, Delete to `~/.claude/hollow-trash`.
- Remove project and Trash view (ADR-004): restore without overwriting, delete forever, empty trash; `memory/` never moves.
- One confirmation for deleting a session or removing a project (ADR-005).
- New look (design 002, 0.5.0): narrow/normal/wide widths, shared toolbar / confirm bar / status line, project table,
  actions on the selected row (hotkeys), wide split views, foldable trash groups.
- System scripts (PowerShell and `sh`) checked by hand on real files. validate OK, tests 26/26, tsc clean.

## In progress
- Nothing.

## Next
1. Hand test in the CLI and the Desktop app: band, panel at narrow and wide widths, split views, confirm bar, hotkeys,
   Remove project and Trash; whether `$.command.list()` lists `resume` / `cd` there. Tune spacing from screenshots.
2. Publish 0.5.0 (version already bumped; not committed): commit, push, `claude plugin marketplace update hollow`,
   `claude plugin update hollow-mod@hollow`, then `/reload-plugins`.

## Blockers / notes
- hollow-mod's `attribution.text` hook never runs: the built-in `cc-plugin-sec-default` answers first. git-guard still
  cleans git/gh commands in Bash/PowerShell.
- The band ignores `isCollapsed` (new engine prop); check whether it matters.
- `/hollow-rename` of the current session defers `/rename` with `$.clock.after(0)` (a `command.run` hook may not run
  another command).
- The engine refuses `$` inside an object: views take `($, ctx)`.
- Running the `sh` scripts via argv from node on Windows breaks on Windows command-line quoting; irrelevant on
  macOS/Linux, and Windows uses the PowerShell scripts.
- Write every file in `.claude/` in English (status, map, docs, devlogs), whatever language the conversation is in.
