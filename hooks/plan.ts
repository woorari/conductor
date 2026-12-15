import type { GateDecision, Ledger, Staffing } from '../types'
import { RUN_ID } from './ledger'
import { linearKeyOf } from './linear'
import { FILES_PER_TASK, tidy } from './signals'

/** What a project's staffing asks of each task, for step 2 of the plan: empty when the project offers nothing. */
function offered(staffing: Staffing | undefined): string {
  const agents = staffing?.agents ?? []
  const efforts = Object.entries(staffing?.efforts ?? {}).filter(([, list]) => list.length > 0)
  if (agents.length === 0 && efforts.length === 0) return ''
  const needs = ['a tier', ...(agents.length > 0 ? ['an agent'] : []), ...(efforts.length > 0 ? ['an effort where its tier has one'] : [])]
  const lists = [
    ...(agents.length > 0 ? [`agents ${agents.map(one => `${one.id} (${one.about})`).join('; ')}`] : []),
    ...(efforts.length > 0 ? [`efforts ${efforts.map(([tier, list]) => `${tier}: ${list.join(', ')}`).join('; ')}`] : []),
  ]

  return ` This run offers ${lists.join(', and ')}. A task then needs ${needs.join(', ')}, and one reason for all of them.`
}

/** What `/conduct` was asked to start. */
export type Conducting = {
  /** The run's id: the issue's number or Linear key, the spec file's name, or the name given with `id=`. */
  id: string
  /** What the run starts from, as the orchestrator is told it: `#12`, `ABC-12`, or the spec's path. */
  source: string
  kind: 'issue' | 'linear' | 'spec'
  /** What the owner called the run, when they did. */
  title?: string
}

export const CONDUCT_USAGE =
  'Say what the run starts from: /conduct #12 for a GitHub issue, /conduct ABC-12 for a Linear issue, or /conduct <spec path> for a spec document. Any other words name the run: /conduct #12 Retry the flaky upload.'

const TITLE_MAX = 120

/** The words of a command line; a quoted stretch is one word, and a quote left open is dropped. */
const words = (args: string): string[] =>
  [...args.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)]
    .map(found => (found[1] ?? found[2] ?? (found[3] ?? '').replace(/^["']+|["']+$/g, '')).trim())
    .filter(one => one !== '')

/** The issue a word names: `#12`, or a link to it on GitHub. */
function issueOf(word: string): number | undefined {
  const found = /^#(\d{1,9})$/.exec(word) ?? /^https?:\/\/\S+\/issues\/(\d{1,9})(?:[/#?]\S*)?$/.exec(word)
  const number = found === null ? 0 : Number(found[1])

  return number >= 1 ? number : undefined
}

const isPath = (word: string): boolean => word.includes('/') || /\.[A-Za-z0-9]{1,8}$/.test(word)

/** A spec file's name as a run id: without its folder and ending, every other character a hyphen. */
const named = (path: string): string =>
  (path.split('/').pop() ?? '')
    .replace(/\.[A-Za-z0-9]{1,8}$/, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^[^A-Za-z0-9]+|-+$/g, '')
    .slice(0, 64)

/**
 * Reads what was typed after `/conduct`. The run starts from the first issue
 * named (`#12`, a link to it, or a bare number in first place), or else from
 * the first word that is a path. Every other word is the run's title, in
 * whatever order (measured 2026-10-09: the owner typed the title first, and
 * the first word of it became the run's id). The id is the issue's number or
 * the spec file's name unless `id=<run id>` gives one.
 */
export function conducting(args: string): Conducting | { error: string } {
  const all = words(args)
  const given = all.find(one => /^id=/i.test(one))
  const rest = all.filter(one => one !== given)
  const explicit = given?.slice(3)
  if (explicit !== undefined && !RUN_ID.test(explicit)) {
    return { error: `"${explicit}" is no run id: letters, digits, _ and -, at most 64, a letter or digit first.` }
  }
  let at = rest.findIndex(one => issueOf(one) !== undefined)
  const linearAt = at === -1 ? rest.findIndex(one => linearKeyOf(one) !== undefined) : -1
  if (linearAt !== -1) at = linearAt
  if (at === -1 && /^\d{1,9}$/.test(rest[0] ?? '') && Number(rest[0]) >= 1) at = 0
  const linear = linearAt === -1 ? undefined : linearKeyOf(rest[at] ?? '')
  const issue = at === -1 || linear !== undefined ? undefined : (issueOf(rest[at] ?? '') ?? Number(rest[at]))
  if (issue === undefined && linear === undefined) at = rest.findIndex(isPath)
  const from = rest[at]
  if (from === undefined) return { error: CONDUCT_USAGE }
  const title = tidy(rest.filter((_, index) => index !== at).join(' ')).slice(0, TITLE_MAX)
  const id = explicit ?? linear ?? (issue === undefined ? named(from) : String(issue))
  if (!RUN_ID.test(id)) {
    return { error: `The name of ${from} gives no run id. Name the run yourself: /conduct ${from} id=<run id> (letters, digits, _ and -).` }
  }

  return {
    id,
    source: linear ?? (issue === undefined ? from : `#${issue}`),
    kind: linear !== undefined ? 'linear' : issue === undefined ? 'spec' : 'issue',
    ...(title === '' ? {} : { title }),
  }
}

/** What a new run keeps beyond its source: where its tickets are, the project's config, and its Lore branch. */
export type RunMore = Pick<Ledger['run'], 'tickets' | 'config' | 'lore' | 'workspace' | 'candidates'>

/** A new run's ledger: nothing in it yet, and no worker may start before its plan is approved. */
export const newRun = (id: string, source: string, at: string, title?: string, more: RunMore = {}): Ledger => ({
  version: 1,
  run: {
    id,
    title: title ?? `Run ${id}`,
    source,
    startedAt: at,
    plan: 'draft',
    ...(more.tickets === undefined ? {} : { tickets: more.tickets }),
    ...(more.config === undefined ? {} : { config: more.config }),
    ...(more.lore === undefined ? {} : { lore: more.lore }),
    ...(more.workspace === undefined ? {} : { workspace: more.workspace }),
    ...(more.candidates === undefined ? {} : { candidates: more.candidates }),
  },
  tasks: [],
  problems: [],
  posts: [],
  rulings: [],
})

/**
 * What the orchestrator is told when the owner starts a run. The owner reads
 * this line in the conversation too, so it says what happened; how a run is
 * planned is `PLANNING`, part of the orchestrator's standing instructions.
 */
export const planning = (id: string, source: string, title?: string): string =>
  `Run board: the owner started run \`${id}\` from ${source}${title === undefined ? '' : `, and calls it "${title}"`}. Plan it; start no worker yet.`

/** How a run is planned: plan first, dispatch nothing. A run whose project offers agents or efforts asks for them in step 2. */
export const planningOf = (staffing?: Staffing): string => [
  'Planning a run, in this order:',
  '  1. Read the source. For a ticket: the parent issue, every sub-ticket it lists and the spec they link. For a spec document: read it, and draft the tickets it needs (short, each linking the spec). Do not file them yet.',
  `  2. Slice the work into tasks with mcp__conductor__task_add. One task is one change a single worker can finish and hand back as one pull request without filling its context: one concern, at most ${FILES_PER_TASK} files or folders. Give each its ticket, the files it is expected to change, what it depends on, and a tier with the reason.${offered(staffing)}`,
  '  3. No two tasks that could run at the same time may change the same file: order them with dependsOn, or split the files. mcp__conductor__board_read lists what is still wrong under "Plan check".',
  '  4. Propose the plan with run_plan, show the approved outcome and expected files, explain that approval includes necessary implementation adjustments, publishing and reviewed base merges, then wait once. Expected files are estimates, not per-file consent boundaries. Honor explicit review-only limits; after approval, finish the outcome without reapproving routine files or follow-up fixes. For a spec run, file the approved drafted tickets before workers start and record each number with task_update.',
].join('\n')

/** How a run that offers nothing to pick from is planned. */
export const PLANNING = planningOf()

export const APPROVED = 'Run board: the owner approved the plan.'

/** Words an approving reply may lead with, and the words it may add after approving: to start, and nothing else. */
const YES = new Set(['yes', 'ok', 'okay'])
const GO = new Set(['it', 'the', 'plan', 'and', 'start', 'now', 'go', 'ahead', 'please'])

/**
 * Whether a reply of the owner's is an explicit approval of the plan, as
 * /approve: a button such as "Approve, start now". It says only to approve,
 * and maybe to start; a question, a condition, a negation or anything else
 * named is not one.
 */
export function isApproval(text: string): boolean {
  if (text.includes('?')) return false
  const words = text.toLowerCase().replace(/[.,!;:]/g, ' ').trim().split(/\s+/)
  const first = words.findIndex(word => !YES.has(word))
  if (first < 0 || (words[first] !== 'approve' && words[first] !== 'approved')) return false

  return words.slice(first + 1).every(word => GO.has(word))
}

/** JSON with every object's keys in sorted order: the same value is always the same text. */
function sorted(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sorted).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const kept = Object.entries(value).filter(([, one]) => one !== undefined)

    return `{${kept.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, one]) => `${JSON.stringify(key)}:${sorted(one)}`).join(',')}}`
  }

  return JSON.stringify(value)
}

/**
 * What a plan approval covers, as text: the run's id, title and base, and each
 * task's id, title, tier, agent, effort, repository, dependencies and files, tasks by id,
 * dependencies and files sorted. Status, notes, workers, revisions and
 * problems are not part of it. The caller hashes it (sha256, hex): this stays
 * pure. The base is the one given, else the run branch's, else the run
 * workspace's, else `main`.
 */
export function canonicalPlan(ledger: Ledger, base?: string): string {
  const by = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

  return sorted({
    run: { id: ledger.run.id, title: ledger.run.title, base: base ?? ledger.run.lore?.base ?? ledger.run.workspace?.base ?? 'main' },
    tasks: [...ledger.tasks]
      .sort((a, b) => by(a.id, b.id))
      .map(one => ({
        id: one.id,
        title: one.title,
        tier: one.tier,
        agent: one.agent,
        effort: one.effort,
        // Where its pull request lives, when not in the run's own repository: the owner approves that too.
        repo: one.repo,
        dependsOn: [...(one.dependsOn ?? [])].sort(by),
        files: [...(one.files ?? [])].sort(by),
      })),
  })
}

/** The decision a call names, stamped with the time the CI gives it; or what is wrong with it. */
function decisionOf(input: unknown, at: string): GateDecision | { error: string } {
  const one = typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : undefined
  const isId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(value)
  const isBy = (value: unknown): value is string => typeof value === 'string' && /^(decider|person):[A-Za-z0-9_.-]{1,64}$/.test(value)
  if (one === undefined || !isBy(one.by) || !isId(one.ref) || (one.agent !== undefined && !isId(one.agent))) {
    return { error: 'A decision is {by, ref} and may name its agent: by is decider:<department> or person:<id>, ref and agent are 1-64 letters, digits, dots, colons, hyphens or underscores.' }
  }

  return { by: one.by, ...(one.agent === undefined ? {} : { agent: one.agent as string }), ref: one.ref, at }
}

/**
 * A plan approval's hash and decision, checked against the plan's own hash
 * (`current`, which the caller took): refused when the plan changed after the
 * approval named it, or when a decision does not say which plan it decides.
 * Without either, nothing is checked and nothing is recorded.
 */
export function planGate(
  current: string,
  input: { planSha256?: unknown; decision?: unknown },
  at: string,
): { error: string } | { decision?: GateDecision & { sha256: string } } {
  const given = input.planSha256
  if (given !== undefined && (typeof given !== 'string' || !/^[0-9a-f]{64}$/.test(given))) return { error: 'planSha256 is the 64 hex characters of the plan hash (digest prints it).' }
  if (given !== undefined && given !== current) {
    return { error: `The plan changed after the hash you approved: you named ${given}, the plan hashes to ${current} now. Nothing was approved; read the board and approve the current plan.` }
  }
  if (input.decision === undefined) return {}
  if (given === undefined) return { error: 'A decision names the plan hash it approves (planSha256).' }
  const decision = decisionOf(input.decision, at)

  return 'error' in decision ? decision : { decision: { ...decision, sha256: given } }
}

/** `approve_main`'s decision: the same shape, no hash. */
export function mainGate(input: { decision?: unknown }, at: string): { error: string } | { decision?: GateDecision } {
  if (input.decision === undefined) return {}
  const decision = decisionOf(input.decision, at)

  return 'error' in decision ? decision : { decision }
}

const decidedBy = (one: GateDecision): string => `${one.by}${one.agent === undefined ? '' : ` (${one.agent})`}, decision ${one.ref}, at ${one.at}`

/** Who decided each gate, with the decision's ref and the hash or revision it covers: for the board, the digest and the handover. */
export function decisionLines(ledger: Ledger): string[] {
  const { plan, main } = ledger.run.decisions ?? {}

  return [
    ...(plan === undefined ? [] : [`Plan approved by ${decidedBy(plan)}: plan sha256 ${plan.sha256}, delivery ${plan.delivery}.`]),
    ...(main === undefined ? [] : [`Merge into the base approved by ${decidedBy(main)}: revision ${main.revision}, base at ${main.base}.`]),
  ]
}

/** What a decider reads before it decides: the run's department and place, the plan hash, the delivery, the Lore head and base, the check, and who decided what already. */
export function factsLines(ledger: Ledger, planSha256: string): string[] {
  const { run } = ledger
  const check = run.check

  return [
    ...(run.callers === undefined ? [] : [`Department: ${run.callers.department}`]),
    ...(run.workspace === undefined ? [] : [`Place: ${run.workspace.place}`]),
    `Plan: ${run.plan ?? 'approved'}`,
    `Plan sha256: ${planSha256}`,
    `Delivery: ${run.delivery === undefined ? 'not decided yet' : `${run.delivery}${run.deliveryBase === undefined ? '' : `, base ${run.deliveryBase}`}`}`,
    ...(run.lore === undefined ? [] : [`Lore head: ${run.lore.head ?? 'none yet'}`, `Lore base at: ${run.lore.baseAt ?? 'none yet'}`]),
    `Check: ${check === undefined ? 'none recorded' : `${check.verdict} on ${check.revision} at ${check.at}`}`,
    ...decisionLines(ledger),
  ]
}

/** What `digest` prints: the plain digest without proven callers; with them the facts a decider reads (and the worker digest for a worker only). */
export function digestOutput(text: string, ledger: Ledger, planSha256: string, proven: boolean, worker: boolean): string {
  if (!proven) return text

  return [worker ? text : '', factsLines(ledger, planSha256).join('\n')].filter(Boolean).join('\n\n')
}
