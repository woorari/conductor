/**
 * The model a task's worker runs on. The orchestrator tags it when it slices
 * the work: architecture and design are `opus`, challenging development is
 * `sonnet`, easy jobs are `haiku`.
 */
export type ModelTier = 'opus' | 'sonnet' | 'haiku'

/**
 * Where a task stands.
 *
 * `queued`: not started. `building`: a worker is on it. `returned`: the
 * worker's turn ended and the orchestrator has not judged the hand-back yet.
 * `review`: its PR is open and CI or review is pending. `green`: CI is green
 * and it is reviewed, ready to merge. `done`: its pull request is merged into
 * the base branch. A task with no PR is done when the orchestrator says so.
 * `blocked`: waits on a ruling or something outside the run. `failed`: given
 * up, needs a decision.
 */
export type TaskStatus = 'queued' | 'building' | 'returned' | 'review' | 'green' | 'done' | 'blocked' | 'failed'

/** What a task or a run belongs to: a GitHub issue's number, or a Linear issue's key (`ABC-12`). */
export type Ticket = number | string

/** A check command's run on one revision: started, passed or failed. */
export type CheckRecord = {
  /** The Lore revision it ran on. */
  revision: string
  verdict: 'running' | 'passed' | 'failed'
  /** ISO 8601: when it started, or when it ended once it has. */
  at: string
  /** The last line it printed, for a failure. */
  line?: string
}

/** What a project offers when the orchestrator staffs a task. */
export type Staffing = {
  /** The efforts a task of that tier may run at. A tier left out takes no effort. */
  efforts?: Partial<Record<ModelTier, string[]>>
  /** The agents a task may be given to. */
  agents?: { id: string; about: string }[]
}

/**
 * A project's own settings, `.claude/conductor/config.json`: every field
 * optional. A run keeps the copy it was started with.
 */
export type ProjectConfig = {
  tickets?: 'github' | 'linear'
  linear?: { team?: string }
  lore?: {
    branchPrefix?: string
    workspaces?: string
    carry?: string[]
    minFreeGB?: number
    lockPatterns?: string[]
  }
  check?: { argv: string[]; timeoutMin: number }
  /** In a home that is not a repository: the folders inside it a run may work in. */
  places?: Place[]
  /** The agents and efforts the project offers. */
  staffing?: Staffing
  /** The other repositories on GitHub whose pull requests a task of this run may name and the merge tool merges. */
  repositories?: Repository[]
}

/**
 * A repository besides the run's own whose pull requests the merge tool may
 * merge for a task that names it. The owner lists it in the committed config:
 * no tool can add one.
 */
export type Repository = {
  /** GitHub's `owner/name`. */
  repo: string
  /** The branch its pull requests merge into. */
  base: string
  /** Where its local checkout is: an absolute path. */
  checkout?: string
  /** How GitHub merges its pull requests; else the mod's merge method. */
  method?: 'merge' | 'squash' | 'rebase'
}

/**
 * A folder inside a home that is not a repository, relative to it: the Linear
 * teams whose tickets may land there, and one line on what belongs there,
 * which the orchestrator reads when it picks. Its git or Lore workspaces are
 * found, never configured.
 */
export type Place = {
  folder: string
  teams: string[]
  about: string
  /** The base branch of its workspaces; else the mod's base option. */
  base?: string
  lore?: ProjectConfig['lore']
  check?: ProjectConfig['check']
  /** The agents and efforts this place offers; else the project's. */
  staffing?: Staffing
  /** The other repositories a task of a run here may name; else none. */
  repositories?: Repository[]
}

/** The kinds of workspace a run can work in. */
export type WorkspaceKind = 'git' | 'lore'

/** A workspace a run may work in, while the orchestrator has not picked one: `root` is a real absolute path, `place` its place's folder. */
export type Candidate = { kind: WorkspaceKind; root: string; place: string; about: string }

/** The workspace a run in a home that is not a repository works in, fixed once picked. */
export type RunWorkspace = {
  kind: WorkspaceKind
  root: string
  place: string
  base: string
  /** A git workspace's `origin`, read when the workspace was fixed. */
  remote?: string
}

/** What a worker was last seen doing: written by the mod from the worker's own tool calls. */
export type Activity = {
  /** ISO 8601. */
  at: string
  text: string
}

/** A stall the mod said: when, and the problem it filed for it. */
export type Stall = {
  /** ISO 8601. */
  at: string
  /** The warning's id, e.g. `P4`. */
  problem: string
}

export type Task = {
  /** Unique in the run, e.g. `t515-2`. */
  id: string
  title: string
  tier: ModelTier
  /** One line: why the task has this tier. The orchestrator gives it when it tags the task. */
  tierReason?: string
  /** An id from the run's `config.staffing.agents`. Not `agentId`, which is the worker's session. */
  agent?: string
  /** One of the run's `config.staffing.efforts` for this task's tier. */
  effort?: string
  /** `owner` once the person set the tier: the orchestrator then leaves it alone. */
  tierBy?: 'owner'
  status: TaskStatus
  /** The issue the task belongs to: a GitHub issue's number or a Linear issue's key. */
  ticket?: Ticket
  /** Ids of tasks that must be `done` before this one starts. */
  dependsOn?: string[]
  /** What the task is expected to change: files or folders, relative to the repository. */
  files?: string[]
  /** The files its worker has changed so far, as the mod saw them: relative to the repository. */
  touched?: string[]
  /** The worker's agent name. */
  worker?: string
  /** The worker's agent id: what still reaches it after the session restarted and its name no longer resolves. */
  agentId?: string
  /** The model the worker runs on, as the engine resolved it when it started. */
  model?: string
  /**
   * The task whose branch this one's worker started from, when that task was
   * green and not merged yet: this task's pull request holds its commits too
   * until it is merged.
   */
  builtOn?: string
  /** The worker's number among those building at once, from 1: what its private database and scratch folder are named by. */
  slot?: number
  activity?: Activity
  /**
   * The mod's word that this building task's worker has shown no sign of life
   * for a while: when it said so, and the warning it filed. Gone once the
   * worker is heard from again or the task leaves building.
   */
  stall?: Stall
  /**
   * The agent ids of earlier workers the orchestrator took this task back
   * from while they were building. The mod refuses their tool calls, so an
   * attempt that still runs cannot change the workspace or the board.
   */
  retired?: string[]
  /** How many tokens the worker's last model request held: its context, as the engine reported it. */
  contextTokens?: number
  branch?: string
  /**
   * The repository the task's pull request lives in, when it is not the run's
   * own: GitHub's `owner/name`, one the run's `config.repositories` lists. Its
   * base branch and checkout are that entry's; `repoBase` and `repoCheckout`,
   * when given, must say the same.
   */
  repo?: string
  repoBase?: string
  repoCheckout?: string
  /** The pull request on GitHub, in `repo` when the task names one. */
  pr?: number
  /** In Lore: the revision of its branch the worker handed back, which a merge is pinned to (64 hex). */
  revision?: string
  /** In Lore: the worker's own workspace, made by the mod. */
  workspace?: string
  /** In Lore: the project's check on its revision. */
  check?: CheckRecord
  /** When a worker started on it. ISO 8601. */
  startedAt?: string
  /** When the worker's turn last ended, or when the task was marked done; absent while a worker is on it. ISO 8601. */
  finishedAt?: string
  /** One line: what it is doing now, or why it is blocked. */
  note?: string
  /** The commit its pull request's merge made on the base branch, and when. */
  mergeCommit?: string
  mergedAt?: string
}

/**
 * A merge in flight: from the moment the mod claims it until GitHub has said
 * whether the pull request merged. One at a time; gone once it is settled.
 */
export type Merge = {
  task: string
  /** Claimed: the merge call is out, and its answer is not settled yet. */
  state: 'merging'
  /** ISO 8601. */
  startedAt: string
  /** The sessions the orchestrator said it told before merging: recorded, not checked. */
  told?: string[]
  /** The issues this merge was meant to close. */
  closes?: number[]
} & (
  | {
      pr: number
      /** The pull request's head the checks were green on, which the merge was pinned to. */
      head: string
      revision?: undefined
      target?: undefined
    }
  | {
      pr?: undefined
      head?: undefined
      /** In Lore: the revision merged, pinned. */
      revision: string
      /** In Lore: a task into the run branch, the run branch into the base branch, or the base branch brought into the run branch (its task names the base). */
      target: 'run' | 'base' | 'sync'
    }
)

export type ProblemSeverity = 'blocker' | 'warning' | 'note'

export type Problem = {
  /** Unique in the run, e.g. `P3`. */
  id: string
  text: string
  severity: ProblemSeverity
  status: 'open' | 'resolved'
  /** The task that found it or that it holds up. */
  taskId?: string
  /**
   * The task of this run that deals with it: one added for the problem, or one
   * the run already conducts (found by its id or by its ticket). Never a task
   * outside the run, so a problem is not parked where nobody conducts it.
   */
  addressedBy?: string
  /** ISO 8601. */
  foundAt?: string
  /**
   * When the orchestrator was last asked to look at it again, by the periodic
   * look at problems nobody deals with. ISO 8601.
   */
  askedAt?: string
  /** How it was settled, once `resolved`. */
  resolution?: string
}

/** Something said on the run's board: a fact other workers may need, or a worker's question to the orchestrator. */
export type Post = {
  /** `F3` for a finding, `Q2` for a question. */
  id: string
  kind: 'finding' | 'question'
  text: string
  /** The task whose worker posted it, or `orchestrator`. */
  from: string
  /** ISO 8601. */
  at: string
  /** The files or folders it concerns: who it is delivered to follows from these. */
  files?: string[]
  /** The tasks whose workers it is meant for. */
  for?: string[]
  /** Those of them whose workers have been handed it, with the result of one of their own tool calls. */
  deliveredTo?: string[]
  /** The ruling that answered a question. */
  answeredBy?: string
}

/** A numbered decision of the orchestrator's, sent to every worker it binds. */
export type Ruling = {
  /** `R1`, `R2`, ... */
  id: string
  text: string
  /** ISO 8601. */
  at: string
  /** The question it answers. */
  answers?: string
  /** The tasks it binds; absent for a ruling that binds every task. */
  tasks?: string[]
  /** The tasks whose workers it is meant for. */
  for?: string[]
  /** Those of them whose workers have been handed it. */
  deliveredTo?: string[]
}

/** A gate decided by a recorded decision: who, the decision's id in the decisions log, and when (the CI's own clock). */
export type GateDecision = {
  /** `decider:<department>` or `person:<id>`. */
  by: string
  /** The decider's agent name. */
  agent?: string
  /** The decision id in the decisions log. */
  ref: string
  /** ISO 8601. */
  at: string
}

/**
 * One run's ledger, `<repo root>/.claude/conductor/runs/<run id>/ledger.json`.
 * Fields this version does not know are kept out of the way, never refused.
 */
export type Ledger = {
  version: 1
  run: {
    id: string
    title: string
    /** What the run started from: `#12`, or a spec's path. */
    source?: string
    /** ISO 8601. */
    startedAt?: string
    /**
     * Where the run's plan stands. `draft`: the orchestrator is slicing the work.
     * `proposed`: it waits for the owner. `approved`: workers may start. Absent
     * means approved: a ledger from before plans had a state.
     */
    plan?: 'draft' | 'proposed' | 'approved'
    /** Plan approval authorizes complete delivery, or an explicit owner limit to review-only. */
    delivery?: 'complete' | 'review-only'
    /** Base branch covered by the plan's delivery approval. */
    deliveryBase?: string
    /**
     * Since when the owner holds the run with `/pause`: no worker starts and
     * nothing is merged until `/unpause`. Absent while it runs.
     */
    pausedAt?: string
    /** The most workers that may be building at once; 3 when absent. */
    maxParallel?: number
    /** Owner consent for a reviewed main/base merge, keyed by task id. */
    mergeApprovals?: Record<string, { pr: number; head: string; base: string; repo?: string }>
    /**
     * A worker whose context holds this many tokens is asked to hand back at its
     * next green step. Absent, no worker is asked: the mod cannot see how large
     * a worker model's window is, so the number is the run's to set.
     */
    workerHandbackTokens?: number
    /** Where the run's tickets are: GitHub issues, or Linear. */
    tickets?: 'github' | 'linear'
    /** The run's own Linear issue: its source, or the parent issue filed for a run from a spec. */
    issue?: string
    /** The project's config as it was when the run started: what the run keeps to. */
    config?: ProjectConfig
    /** A Lore run: the repository, the base branch, the run's own branch and its workspace. */
    /** A run made with proven callers: its department. Every later call that is not a read needs `--callers`. */
    callers?: { department: string }
    /** The gates decided by a recorded decision: the plan hash approved, and the run branch revision approved for the base. */
    decisions?: {
      plan?: GateDecision & { sha256: string; delivery: 'complete' | 'review-only' }
      main?: GateDecision & { revision: string; base: string }
    }
    /** In a home that is not a repository: the workspace the run works in, once fixed. */
    workspace?: RunWorkspace
    /** In a home that is not a repository: the workspaces the orchestrator picks from, while none is fixed. */
    candidates?: Candidate[]
    lore?: {
      remote: string
      repository: string
      base: string
      branch: string
      workspace?: string
      /** The base branch's revision the run branch last took in: when it was made, or brought up to date. */
      baseAt?: string
      /** The run branch's revision as the mod last left it (made, a task merged in, the base brought in): nothing else may stand there. */
      head?: string
    }
    /** The owner's approval of the run branch for the base branch: the revision it covers, and the base's revision then. */
    approval?: { revision: string; base: string; at: string }
    /** When the run branch was merged into the base branch, and the revision that made on it. */
    merged?: { revision: string; at: string }
    /** The project's check on the run branch's head. */
    check?: CheckRecord
  }
  /** The orchestrator's own context, and how often it was compacted with a handover. */
  orchestrator?: Orchestrator
  tasks: Task[]
  problems: Problem[]
  posts: Post[]
  rulings: Ruling[]
  /** The merge in flight, if any. */
  merge?: Merge
  /**
   * The base branch's checks are being watched after the run's last merge:
   * since when, that merge's commit, and the failure that was already said,
   * so it is said once.
   */
  main?: {
    since: string
    commit?: string
    failed?: string
    /** The repository whose base branch is watched, when the merged task's pull request was in one of the run's listed repositories. */
    repo?: string
  }
}

export type Orchestrator = {
  /** How full the orchestrator's context window was when last measured, in percent. */
  contextPercent?: number
  /** ISO 8601. */
  measuredAt?: string
  /**
   * A compaction that is due and that the engine has refused so far: since
   * when, and the engine's own reason. Gone once one goes through.
   */
  held?: { since: string; reason: string }
  /** How many times the session was compacted with the run's handover. */
  rotations?: number
  /** ISO 8601. */
  rotatedAt?: string
}

/** What the board pane draws from. */
export type BoardState = {
  /** The run on show; null while none is found. */
  runId: string | null
  /** The last ledger that read and validated; kept while a newer read fails. */
  ledger: Ledger | null
  /** Why the newest read failed, or why there is nothing to show. */
  error: string | null
  /** When the ledger on show was last written (its file's time), in ms; absent before a first good read. */
  updatedMs?: number
}

declare module 'claude-code' {
  interface PluginState {
    conductor: {
      board: BoardState
      htmlBoard: { runId: string; url?: string; error?: string } | null
      /** The clock as last ticked, for elapsed times; 0 before the first tick. */
      nowMs: number
      /**
       * The run this session is bound to by `/board <run>`: the one its workers'
       * signals and its tools write. Null only views the newest ledger.
       */
      pinnedRun: string | null
      /**
       * The folder that holds the bound run's folder, as it was when the
       * session bound: the home's root. The run's ledger is read there
       * wherever the session's working directory went since. Null while
       * bound to no run.
       */
      pinnedRoot: string | null
    }
  }
}
