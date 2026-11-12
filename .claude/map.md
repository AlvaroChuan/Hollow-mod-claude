# Map

## /
- README.md — short README (what it is, install, commands, checks)
- tsconfig.json — TypeScript config for `tsc`
- .gitignore — ignores generated types (.claude-plugin/types/), local Claude Code settings, Node tooling, logs, .env, OS and editor files

## .claude-plugin/
- plugin.json — plugin manifest (hollow-mod 0.5.1, author, types)
- marketplace.json — marketplace `hollow` with one entry (hollow-mod, source ./): install from the folder or the GitHub repo

## hooks/
- hooks.json — loads the `register.tsx` module
- register.tsx — the whole mod: git-guard with toggle (scrubAttribution, setGitGuard), optional headless mode (GUI by default), in-memory usage (tokens/context/quotas/API cost, no log), docs (scans .claude/status.md, map.md, docs/index.md, docs/design|adr|reference), projects (listProjects, listSessions, parseScan, renameSession, deleteSession, removeProject, emptyTrash, listTrash, restoreFromTrash, purgeFromTrash; PowerShell/sh scripts via $.process.run), /hollow* commands (incl. /hollow-projects, /hollow-rename, /hollow-trash), no model tools, shared look (sizeOf, toolbar, confirmBar, statusLine, shortPath, midTrunc; design 002), band (renderBand) and the `hollow` panel with one function per view (docsView, usageView, projectsView → projectListView/sessionsView/trashView, settingsView)

## types/
- index.d.ts — plugin state types (HollowUsage, HollowTokens, HollowProject, HollowSession, HollowTrashFolder/Item, HollowTab…)

## tests/
- hollow.test.tsx — tests (`claude plugin test .`): git-guard + toggle, headless, band at each width, tokens per session, no cost log, GUI by default and no session kind, docs scan, every tab at narrow and wide widths
- projects.test.tsx — Projects tab tests with a mocked ~/.claude/projects and system commands (list, sessions, single-confirm delete, remove project, trash: view/restore/delete forever/fold, rename, resume runs directly with copy fallback, new session, wide split view)
