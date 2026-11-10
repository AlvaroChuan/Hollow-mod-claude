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

/** One thing in ~/.claude/hollow-trash/<folder>: a session (`<id>.jsonl` + `<id>/`) or a lone folder. */
export type HollowTrashItem = {
  /** Name without `.jsonl`, keeping any collision suffix; unique within the folder. */
  key: string
  id: string
  title: string
  at: number
  size: number
  /** Entry names inside the trash folder that belong to this item. */
  names: string[]
}

export type HollowTrashFolder = {
  folder: string
  path: string | null
  items: HollowTrashItem[]
}

/** `gui` (default): GUI apps allowed. `headless`: GUI tools and commands blocked. */
export type HeadlessMode = 'headless' | 'gui'

export type HollowTab = 'docs' | 'usage' | 'projects' | 'settings'

declare module 'claude-code' {
  interface PluginState {
    'hollow-mod': {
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
      /** Pending session delete (one confirm). */
      confirmDelete: { id: string } | null
      confirmTrash: boolean
      /** Confirm step before replacing the current session with a new one in another project. */
      confirmNew: boolean
      renaming: string | null
      showScratch: boolean
      projectsPage: number
      /** Last message of the Projects tab (copied command, error). */
      projectsNote: string | null
      /** Pending removal of the selected project (one confirm). */
      confirmRemove: boolean
      trash: HollowTrashFolder[]
      isTrashOpen: boolean
      /** Pending "delete forever": `<folder>` or `<folder>/<key>`. */
      confirmPurge: string | null
      /** Session whose actions are shown in the Projects tab. */
      sessionSel: string | null
      /** Trash item whose actions are shown: `<folder>/<key>`. */
      trashSel: string | null
      /** Trash folders drawn collapsed. */
      trashFolded: string[]
      /** Items in the trash, for the Trash button's count. */
      trashCount: number
    }
  }
}
