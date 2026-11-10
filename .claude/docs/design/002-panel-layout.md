# 002 — Band and panel layout

- **Status:** Implemented
- **Date:** 2026-11-10
- **ADRs:** ADR-004

## Goal
One look for the band and every panel view that reads well in the terminal and in the Desktop app, at any pane width,
with less button clutter.

## Scope
- In: band, panel header, Docs, Usage, Projects (list, sessions, trash), Settings.
- Out: new features; behaviour of the actions themselves.

## Design
- **Widths** (`sizeOf(bodyColumns)`): narrow < 60, normal 60–100, wide > 100. Each view decides what to drop or stack.
- **Colours:** one accent (cyan) for selection and headings; green only for "current"; red only for destructive;
  yellow only for warnings; metadata dim. **Glyphs:** `●` current, `▸` selected, `▾` open, `↻` refresh, `✕` close,
  `←` back. No emoji.
- **Shared pieces:** `toolbar` (title left, actions right), `confirmBar` (every "are you sure": bordered, under the
  toolbar, Cancel `n` then the action `y`, the action as primary), `statusLine` (last message at the bottom, errors
  red), `emptyState`, `pager`, `badges` (HEADLESS / ATTRIB ON, shown only when not the default).
- **Columns:** fixed-width `Box` columns, not padded strings (the desktop font is proportional). Paths shortened at a
  separator (`shortPath`: `D:\Github\…\hollow-mod`), titles cut in the middle (`midTrunc`).
- **Band:** wide `ctx % bar tokens │ 5h % reset │ 7d % reset │ tok · API≈$ │ badges  Panel ✕`; normal drops bars and
  resets; narrow shows bare percentages. The headless toggle moved to Settings.
- **Header:** tabs (hotkeys 1–4), then project name, path and badges.
- **Projects:** a table (name, path, sessions, age). Sessions and trash items show their actions only when selected
  (hotkeys: `r` resume, `e` rename, `d` delete; trash `r` restore, `x` delete forever). Wide: projects on the left,
  the selected project's sessions on the right. Trash groups fold; "Empty trash" lives in the trash view.
- **Settings:** one row per setting (label, choices, dim help line).
- **Usage:** aligned label / bar / value / reset columns.
- **Docs:** wide shows list and document side by side; narrow shows the document with a `Change` button.
- The engine refuses `$` inside an object, so views take `($, ctx)`, never `ctx.$`.

## Implementation plan
1. Shared helpers and one function per view — `hooks/register.tsx`.
2. New state (selection, folded trash groups, trash count) — `types/index.d.ts`.
3. Tests at narrow and wide widths on both surfaces — `tests/*.test.tsx`.

## Open questions
- Not yet seen in the real Desktop app or terminal; spacing may need tuning from screenshots.
