# Status

_Last updated: 2026-11-10_

## Current goal
hollow-mod (antes steel-mod) adaptado a las necesidades propias. Diseño 001 implementado; renombrado según ADR-003. Falta la prueba a mano en CLI interactivo y Desktop.

## Done
- Revisión de seguridad: sin red ni exfiltración.
- Renombrado a **hollow-mod** (ADR-003): plugin, comandos `/hollow*`, panel `hollow`, tipos `Hollow*`, papelera `~/.claude/hollow-trash/`, tests `tests/hollow.test.tsx`. No había store ni papelera de `steel-mod` que migrar.
- git-guard con toggle (`/hollow-gitguard on|off`, botones en Settings; por defecto ON; persiste en store). Banda muestra `ATTRIB ON` si está apagado.
- Quitado: ledger de costes, `/steel-cost`, `/steel-tag`, GPU/CPU, presupuesto de tiempo, investigación entera (`research` sigue como tipo de sesión).
- Banda: tipo · ctx % · 5h · 7d (con reset) · tokens · API≈$. Tokens por sesión en el store.
- Pestaña **Projects** (`/hollow projects`, `/hollow-projects`): proyectos, sesiones con título, Resume, Rename (`/hollow-rename <id> <title>`), Delete a la papelera con doble confirmación (nunca la sesión actual ni `memory/`), Empty trash. Detalle y resultados del spike en el diseño 001.
- Scripts del sistema probados a mano sobre archivos reales: PowerShell (scan, append, move con colisión, empty) y `sh` en Git Bash (lo mismo; el script es correcto leído desde archivo).
- Limpieza del autor original: borrados su `.git` (5 commits, remote a su GitHub), `STATUS.md`, `logs/` y `.gitignore`. Nuevo repo `git init -b main` sin commits; README corto en inglés; `.gitignore` nuevo; sin licencia (repo privado).
- plugin.json: hollow-mod 0.2.0, descripción en inglés, autor.
- Auditoría de restos del autor original: quitada la herramienta `session_kind` y la línea que se añadía a cada prompt pidiendo al modelo que la llamara (el tipo se fija a mano con `/hollow-kind` o en Settings). La pestaña Docs escanea el layout `.claude/` (status, map, docs/index, design, adr, reference) en vez de los STATUS/PLAN/NOTES… de la raíz. `.gitignore` completo. Configuración de usuario (`~/.claude`) sin restos de steel-mod.
- `.claude-plugin/marketplace.json` (marketplace `hollow`) e instrucciones de instalación en el README.
- Renombrar la carpeta a `hollow-mod`: intentado; Windows lo bloquea mientras haya sesiones de Claude Code abiertas en ella. La carpeta `memory/` del proyecto está vacía, nada que mover.
- validate OK, tests 21/21, tsc limpio. Repo sin commits.

## In progress
- Nada.

## Next
1. Probar a mano en CLI interactivo y en Desktop: banda, pestaña Projects, Rename de la sesión actual, si `$.command.list()` trae `resume`/`cd` ahí.
2. Primer commit y subida al repo privado (lo hace el usuario). Sin licencia por decisión; `claude plugin validate` solo avisa para el directorio público de plugins.
3. Último paso (lo hace el usuario con las sesiones cerradas): renombrar la carpeta `steel-mod` → `hollow-mod` y luego instalar desde el marketplace local (README).

## Blockers / notes
- La banda no reacciona a `isCollapsed` (prop nueva del motor); revisar si molesta.
- `/hollow-rename` de la sesión actual difiere `/rename` con `$.clock.after(0)` (el host no deja lanzar un comando desde un hook `command.run`).
- Probar los scripts `sh` pasados por argv desde node en Windows falla por el entrecomillado de la línea de comandos de Windows; en macOS/Linux no aplica (y en Windows se usan los de PowerShell).
