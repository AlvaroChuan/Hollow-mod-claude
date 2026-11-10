# Docs index

## Design
- [001 Projects tab and research removal](design/001-projects-tab.md) — Implemented — Projects tab (list projects and sessions, rename, resume, delete) and removal of the research feature
- [002 Band and panel layout](design/002-panel-layout.md) — Implemented — width sizes, colours and glyphs, shared toolbar/confirm/status, tables, actions on selection, wide split views

## ADR
- [ADR-001 Read sessions from ~/.claude/projects](adr/ADR-001-read-sessions-from-disk.md) — Accepted — lists built by reading the transcripts on disk
- [ADR-002 Trash-folder delete and custom-title rename](adr/ADR-002-session-delete-and-rename.md) — Accepted (two-step confirm superseded by ADR-005) — delete by moving to a trash folder; rename by appending a custom-title line
- [ADR-003 Rename the mod to hollow-mod](adr/ADR-003-rename-to-hollow-mod.md) — Accepted — steel → hollow in name, commands, tools, types and trash (~/.claude/hollow-trash)
- [ADR-004 Project removal and trash view](adr/ADR-004-project-removal-and-trash-view.md) — Accepted (two-step confirm superseded by ADR-005) — remove a project (memory/ stays), trash view, restore without overwriting, delete forever
- [ADR-005 One confirmation for delete](adr/ADR-005-single-confirm-for-delete.md) — Accepted — deleting a session or removing a project asks once; both are restorable from Trash

## Reference
