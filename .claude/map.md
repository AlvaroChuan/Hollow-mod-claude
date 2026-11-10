# Map

## /
- README.md — README corto de hollow-mod (qué es, instalación, comandos, checks)
- tsconfig.json — config de TypeScript para `tsc`
- .gitignore — ignora tipos generados (.claude-plugin/types/), ajustes locales de Claude Code, tooling de Node, logs, .env, archivos de SO y editores

## .claude-plugin/
- plugin.json — manifiesto del plugin (hollow-mod 0.5.0, autor, tipos)
- marketplace.json — marketplace `hollow` con una entrada (hollow-mod, source ./): instalar desde la carpeta o desde el repo de GitHub

## hooks/
- hooks.json — carga el módulo `register.tsx`
- register.tsx — todo el mod: git-guard con toggle (scrubAttribution, setGitGuard), headless opcional (GUI por defecto), uso en memoria (tokens/contexto/cuotas/coste API, sin log), docs (escanea .claude/status.md, map.md, docs/index.md, docs/design|adr|reference), proyectos (listProjects, listSessions, parseScan, renameSession, deleteSession, removeProject, emptyTrash, listTrash, restoreFromTrash, purgeFromTrash; scripts PowerShell/sh vía $.process.run), comandos /hollow* (incl. /hollow-projects, /hollow-rename, /hollow-trash), sin herramientas para el modelo, look compartido (sizeOf, toolbar, confirmBar, statusLine, shortPath, midTrunc; diseño 002), banda (renderBand) y panel `hollow` con una función por vista (docsView, usageView, projectsView → projectListView/sessionsView/trashView, settingsView)

## types/
- index.d.ts — tipos del estado del plugin (HollowUsage, HollowTokens, HollowProject, HollowSession, HollowTrashFolder/Item, HollowTab…)

## tests/
- hollow.test.tsx — tests (`claude plugin test .`): git-guard + toggle, headless, banda, tokens por sesión, sin log de costes, GUI por defecto y sin tipo de sesión, escaneo de docs, pestañas
- projects.test.tsx — tests de la pestaña Projects con ~/.claude/projects y comandos del sistema simulados (listado, sesiones, borrar, quitar proyecto, papelera: ver/restaurar/borrar para siempre, renombrar, resume/nueva sesión)
