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
- Auditoría de restos del autor original: quitada la herramienta `session_kind` y la línea que se añadía a cada prompt pidiendo al modelo que la llamara. La pestaña Docs escanea el layout `.claude/` (status, map, docs/index, design, adr, reference) en vez de los STATUS/PLAN/NOTES… de la raíz. `.gitignore` completo. Configuración de usuario (`~/.claude`) sin restos de steel-mod.
- `.claude-plugin/marketplace.json` (marketplace `hollow`) e instrucciones de instalación en el README.
- Repo movido a `D:/Github/Apps/hollow-mod`, subido a GitHub privado `AlvaroChuan/Hollow-mod-claude` (commit 4f61a56).
- Instalado desde GitHub: marketplace `hollow` + `hollow-mod@hollow` (scope user, 0.2.0). El log de depuración confirma que el módulo carga y `session.start` corre.
- **Quitar proyecto y papelera** (ADR-004, 0.3.0): botón *Remove project* en la vista de un proyecto (doble confirmación; nunca el actual; mueve todas sus sesiones a la papelera, `memory/` se queda). Vista **Trash** (botón *Trash* en la lista o `/hollow-trash`): carpetas con sus sesiones y títulos, *Restore* / *Restore all* (quita el sufijo de colisión, nunca sobrescribe) y *Delete forever* (una confirmación; el script solo borra dentro de `hollow-trash`). Scripts PowerShell y `sh` probados a mano sobre archivos reales.
- **0.4.0:** quitado el tipo de sesión entero (`/hollow-kind`, etiqueta de la banda, botones de Settings, tipo `SessionKind`). GUI es el modo por defecto: sin modo "No rule"; `/hollow-headless headless|gui` (sin argumento alterna); en GUI no se añade nada al prompt ni a la banda; un `off` guardado se lee como GUI.
- **0.5.0 — nuevo aspecto** (diseño 002): anchos narrow/normal/wide; colores y glifos fijos; toolbar, barra de confirmación y línea de estado comunes; banda compacta (toggle headless pasado a Settings); tabla de proyectos; acciones solo en la sesión/elemento seleccionado (atajos r/e/d, r/x, y/n); vista dividida en ancho (proyectos | sesiones, docs lista | documento); papelera con grupos plegables y contador en el botón Trash; Settings en filas; Usage alineado. Revisado con un volcado de texto aproximado en 46/70/120 columnas.
- validate OK, tests 26/26, tsc limpio.

## In progress
- Nada.

## Next
1. Probar a mano en CLI interactivo y en Desktop el nuevo aspecto (anchos estrecho y ancho, vista dividida, confirmaciones, atajos) y ajustar espaciado con capturas; banda, pestaña Projects (incl. Remove project y Trash), Rename de la sesión actual, si `$.command.list()` trae `resume`/`cd` ahí.
2. Publicar 0.5.0 (versión ya subida, sin commit ni push): commit, push, y `claude plugin marketplace update hollow` + `claude plugin update hollow-mod@hollow`, luego `/reload-plugins`.

## Blockers / notes
- El hook `attribution.text` de hollow-mod no llega a correr: el plugin integrado `cc-plugin-sec-default` responde antes. git-guard sigue limpiando los comandos git/gh en Bash/PowerShell.
- La banda no reacciona a `isCollapsed` (prop nueva del motor); revisar si molesta.
- `/hollow-rename` de la sesión actual difiere `/rename` con `$.clock.after(0)` (el host no deja lanzar un comando desde un hook `command.run`).
- Probar los scripts `sh` pasados por argv desde node en Windows falla por el entrecomillado de la línea de comandos de Windows; en macOS/Linux no aplica (y en Windows se usan los de PowerShell).
