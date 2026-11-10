export type SessionKind = 'coding' | 'plan' | 'research' | 'debug' | 'review' | 'none'

export type HollowUsage = {
  ctxPercent: number | null
  ctxTokens: number | null
  ctxWindow: number
  fiveHour: { percent: number; resetsAt: string | null } | null
  sevenDay: { percent: number; resetsAt: string | null } | null
  /** API-equivalent cost of the session, from the engine. */
  costUsd: number | null
}

export type HollowTokens = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  turns: number
}

export type HollowDoc = { path: string; at: number; tool: string }

/** One project folder under ~/.claude/projects. */
export type HollowProject = {
  /** Folder name (the lossy encoding of the cwd); the id used for selection. */
  folder: string
  /** Real path, from the newest transcript's `cwd` field; null when none was found. */
  path: string | null
  /** Newest transcript mtime. */
  at: number
  sessions: number
  isScratch: boolean
}

/** One saved session (transcript) of the selected project. */
export type HollowSession = {
  id: string
  title: string
  /** True when the title is a custom-title (set by /rename). */
  isCustom: boolean
  at: number
  size: number
}

export type HeadlessMode = 'off' | 'headless' | 'gui'

export type HollowTab = 'docs' | 'usage' | 'projects' | 'settings'

declare module 'claude-code' {
  interface PluginState {
    'hollow-mod': {
      kind: SessionKind
      usage: HollowUsage | null
      tokens: HollowTokens
      docs: HollowDoc[]
      docSelected: string | null
      docRev: number
      headless: HeadlessMode
      gitGuard: boolean
      tab: HollowTab
      isBandHidden: boolean
      projects: { list: HollowProject[]; loadedAt: number } | null
      projectSel: string | null
      sessions: HollowSession[]
      confirmDelete: { id: string; step: 1 | 2 } | null
      confirmTrash: boolean
      /** Confirm step before replacing the current session with a new one in another project. */
      confirmNew: boolean
      renaming: string | null
      showScratch: boolean
      projectsPage: number
      /** Last message of the Projects tab (copied command, error). */
      projectsNote: string | null
    }
  }
}
