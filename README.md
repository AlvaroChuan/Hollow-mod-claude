# hollow-mod

A Claude Code mod (CLI and Desktop): a session band above the prompt (context, quota, tokens, API-equivalent cost), a
`/hollow` panel with Docs, Usage, Projects and Settings tabs, a project and session manager (resume, rename, delete or
remove a project to a trash folder, then restore or delete for good), a git-guard that strips AI attribution from commits and PRs, and an optional headless mode (GUI apps are allowed by default). Started from
steel-mod by JaumeLloretRubio.

## Install

From the local folder (read from the folder itself; after editing, run `/reload-plugins`):

```
claude plugin marketplace add C:\Users\alvar\Downloads\hollow-mod
claude plugin install hollow-mod@hollow
```

From the private GitHub repository (the machine needs a git credential for github.com), at the prompt of a terminal
session:

```
/plugin install hollow-mod --marketplace <owner>/<repo>
```

While developing, `claude --plugin-dir C:\Users\alvar\Downloads\hollow-mod` loads it for one session.

## Commands

```
/hollow [docs|usage|projects|settings]
/hollow-projects
/hollow-rename <session-id> <title>
/hollow-trash
/hollow-gitguard on|off
/hollow-headless headless|gui     # gui is the default
```

## Checks

```
claude plugin validate .
claude plugin test .
npx -p typescript tsc -p tsconfig.json
```
