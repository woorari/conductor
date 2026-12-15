import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { canonicalPlan } from '../hooks/plan'
import { briefing } from '../hooks/posts'
import { parseConfig, repositoryOf } from '../hooks/project'
import { readiness } from '../hooks/router'
import type { Ledger, Merge, Task } from '../types'
import { LEDGER, NOW } from './fixture'
import { API, MAIN, board, ci, file, ledgerPath, mergeCommit, pull, repoOf, spawn, start, world } from './world'
import type { Files } from './world'

const PATH = ledgerPath('demo')
const TICKET = 'Afterglow-Infrastructure/logbook-ticket'
const TICKET_API = `https://api.github.com/repos/${TICKET}`
const TICKET_MAIN = '9'.repeat(40)
const HEAD = 'b'.repeat(40)
const COMMIT = mergeCommit(52)
const HALF_MINUTE = 30_000
const LISTED = { repo: TICKET, base: 'main', checkout: '/Volumes/Development/Afterglow/Logbook-Ticket' }
const stored = (files: Files): Ledger => JSON.parse(files[PATH]?.text ?? '{}') as Ledger
const task = (files: Files, id: string): Task => stored(files).tasks.find(one => one.id === id)!

type Ran = { text?: string; isError?: true; deny?: string; agentId?: string }
const raise = ($: Engine, input: Record<string, unknown>) => ($.tool.call as unknown as (input: Record<string, unknown>) => Promise<Ran>)(input)
const call = ($: Engine, tool: string, input: Record<string, unknown>, agentId?: string) =>
  raise($, { tool: `mcp__conductor__${tool}`, tool_use_id: `call-${tool}`, ...input, ...(agentId === undefined ? {} : { agentId }) })
const command = ($: Engine, name: string, args = '') =>
  $.command.run({ command: name, args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 160 } })

/** The demo run with the owner's allow-list in its config, and green task t395-1 whose PR 52 is in the Ticket repository. */
const ticketRun = (more: Partial<Ledger> = {}, repo: Partial<Task> = { repo: TICKET }): Ledger => ({
  ...LEDGER,
  run: { ...LEDGER.run, config: { repositories: [LISTED] } },
  tasks: LEDGER.tasks.map(one => (one.id === 't395-1' ? { ...one, pr: 52, branch: 'conductor/demo/t395-1', ...repo } : one)),
  ...more,
})

async function bound($: Engine, on: Parameters<typeof world>[0], ledger: Ledger = ticketRun(), approve = true) {
  const clock = mock.clock(on, { now: NOW })
  const files: Files = { [PATH]: file(ledger, 1) }
  const engine = world(on, files)
  const ticket = repoOf(TICKET_MAIN)
  engine.forge.others[TICKET.toLowerCase()] = ticket
  ticket.pulls[52] = pull(HEAD, { title: 'Ticket change', body: '' })
  ticket.checks[HEAD] = ci('success')
  // The run's own repository has a merged PR 52 too: what the old lookup would have found.
  engine.forge.pulls[52] = pull('e'.repeat(40), { state: 'closed', merged: true, merge_commit_sha: 'f'.repeat(40) })
  await start($)
  await board($, 'demo')
  if (approve) await command($, 'approve-merge', `t395-1 ${HEAD}`)

  return { clock, files, engine, forge: engine.forge, ticket }
}
const MERGE = { task: 't395-1', told: ['Triage issues'] }

describe('a task in a second repository', () => {
  test('merge_check looks the PR up in that repository, not the run\'s own', async ($, on) => {
    const { forge } = await bound($, on)
    const said = (await call($, 'merge_check', { task: 't395-1' })).text ?? ''
    expect(said).toMatch(/^t395-1 may merge now\./)
    expect(said).not.toContain('merged already')
    expect(forge.asked.some(one => one.includes(`${TICKET_API}/pulls/52`))).toBe(true)
    expect(forge.asked.some(one => one.startsWith(`GET ${API}/pulls/52`)), 'the run\'s repository is never asked for it').toBe(false)
    expect(forge.asked.every(one => one.startsWith('GET')), 'reads only').toBe(true)
  })

  test('merge is pinned to the graded head, goes to that repository, and the task is done', async ($, on) => {
    const { files, forge, ticket } = await bound($, on)
    const said = await call($, 'merge', MERGE)
    expect(said.text).toMatch(new RegExp(`^Merged: PR 52 of ${TICKET} \\(t395-1\\) is on main as ${COMMIT.slice(0, 7)}`))
    expect(ticket.merges).toEqual([{ pr: 52, body: { sha: HEAD, merge_method: 'merge' } }])
    expect(forge.merges, 'nothing in the run\'s own repository').toEqual([])
    expect(forge.asked.filter(one => one.startsWith('PUT'))).toEqual([`PUT ${TICKET_API}/pulls/52/merge`])
    expect(task(files, 't395-1')).toMatchObject({ status: 'done', mergeCommit: COMMIT })
    expect(stored(files).main).toMatchObject({ commit: COMMIT, repo: TICKET })
    expect(stored(files).merge).toBeUndefined()
  })

  test('a head nobody approved is not merged: plan delivery covers the run\'s own repository only', async ($, on) => {
    const { forge, ticket } = await bound($, on, ticketRun(), false)
    const said = (await call($, 'merge', MERGE)).text ?? ''
    expect(said).toMatch(/^Not done\./)
    expect(ticket.merges).toEqual([])
    expect(forge.merges).toEqual([])
  })

  test('a head that is not the approved one is refused, and GitHub refusing a moved head lets the claim go', async ($, on) => {
    const { files, ticket } = await bound($, on)
    ticket.pulls[52]!.head.sha = 'd'.repeat(40)
    ticket.checks['d'.repeat(40)] = ci('success')
    expect((await call($, 'merge', MERGE)).text ?? '').toMatch(/^Not done\./)
    expect(ticket.merges, 'a head nobody approved never reaches GitHub').toEqual([])

    ticket.pulls[52]!.head.sha = HEAD
    ticket.onMerge = 409
    expect((await call($, 'merge', MERGE)).text).toContain(`GitHub did not merge PR 52 of ${TICKET} (HTTP 409`)
    expect(stored(files).merge).toBeUndefined()
    expect(task(files, 't395-1').status).toBe('green')
  })

  test('red checks on the head refuse the merge', async ($, on) => {
    const { ticket } = await bound($, on)
    ticket.checks[HEAD] = [...ci('success', ['build']), ...ci('failure', ['test'])]
    expect((await call($, 'merge', MERGE)).text).toContain("- PR 52's checks failed on bbbbbbb: test.")
    expect(ticket.merges).toEqual([])
  })

  test('red checks on the repository\'s own base refuse it; the run\'s base is not what is looked at', async ($, on) => {
    const { forge, ticket } = await bound($, on)
    ticket.checks[TICKET_MAIN] = ci('failure')
    forge.checks[MAIN] = ci('success')
    expect((await call($, 'merge', MERGE)).text).toMatch(/checks on main/)
    expect(ticket.merges).toEqual([])
  })

  test('one merge at a time, across runs, whatever the repository', async ($, on) => {
    const { files, ticket } = await bound($, on)
    const flight: Merge = { task: 't395-1', pr: 600, head: HEAD, state: 'merging', startedAt: new Date(NOW - 10 * 60_000).toISOString() }
    files[ledgerPath('signin')] = file({ ...LEDGER, run: { ...LEDGER.run, id: 'signin' }, merge: flight }, 1)
    expect((await call($, 'merge', MERGE)).text).toMatch(/^Not done\. Run signin is merging PR 600/)
    expect(ticket.merges).toEqual([])
  })

  test('the checks of the repository\'s base are watched after the merge', async ($, on) => {
    const { clock, files, forge, ticket } = await bound($, on)
    await call($, 'merge', MERGE)
    ticket.checks[COMMIT] = [...ci('success', ['build']), ...ci('failure', ['test'])]
    await clock.advance(HALF_MINUTE)
    const failed = `${COMMIT.slice(0, 7)}: test`
    expect(stored(files).main).toMatchObject({ commit: COMMIT, repo: TICKET, failed })
    expect(stored(files).problems.at(-1)?.text).toContain(`main of ${TICKET}`)
    expect(forge.asked.some(one => one.startsWith(`GET ${TICKET_API}/commits/${COMMIT}/check-runs`))).toBe(true)
  })
})

describe('a task without a repository', () => {
  test('is handled in the run\'s own repository exactly as before, with an allow-list present', async ($, on) => {
    const { files, forge, ticket } = await bound($, on, ticketRun({}, { repo: undefined }), false)
    forge.pulls[52] = pull(HEAD, { title: 'Own change' })
    forge.checks[HEAD] = ci('success')
    await command($, 'approve-merge', `t395-1 ${HEAD}`)
    expect((await call($, 'merge', MERGE)).text).toMatch(/^Merged: PR 52 \(t395-1\) is on main as/)
    expect(forge.merges).toEqual([{ pr: 52, body: { sha: HEAD, merge_method: 'merge' } }])
    expect(ticket.merges).toEqual([])
    expect(forge.asked.some(one => one.includes('logbook-ticket'))).toBe(false)
    expect(stored(files).main?.repo).toBeUndefined()
  })
})

describe('only repositories the owner lists', () => {
  test('a task naming a repository the config does not list cannot be added or changed', async ($, on) => {
    await bound($, on, ticketRun())
    const added = await call($, 'task_add', { id: 'x-1', title: 'Elsewhere', tier: 'haiku', tierReason: 'small', repo: 'evil/other' })
    expect(added.isError).toBe(true)
    expect(added.text).toContain('.claude/conductor/config.json')
    const changed = await call($, 'task_update', { task: 't393-1', repo: 'evil/other' })
    expect(changed.isError).toBe(true)
    const listed = await call($, 'task_add', { id: 'x-2', title: 'In Ticket', tier: 'haiku', tierReason: 'small', repo: TICKET.toUpperCase() })
    expect(listed.isError).not.toBe(true)
  })

  test('no config lists no repository: a task naming one is refused', async ($, on) => {
    await bound($, on, LEDGER)
    expect((await call($, 'task_add', { id: 'x-1', title: 'Elsewhere', tier: 'haiku', tierReason: 'small', repo: TICKET })).isError).toBe(true)
  })

  test('a ledger that names an unlisted repository on a task is never merged into', async ($, on) => {
    const { forge, ticket } = await bound($, on, ticketRun({}, { repo: 'evil/other' }), false)
    forge.others['evil/other'] = repoOf(TICKET_MAIN)
    forge.others['evil/other']!.pulls[52] = pull(HEAD)
    forge.others['evil/other']!.checks[HEAD] = ci('success')
    const said = (await call($, 'merge', MERGE)).text ?? ''
    expect(said).toMatch(/^Not done\./)
    expect(said).toContain('evil/other')
    expect(forge.asked.some(one => one.includes('/repos/evil/other'))).toBe(false)
    expect(forge.merges).toEqual([])
    expect(ticket.merges).toEqual([])
    expect(forge.others['evil/other']!.merges).toEqual([])
  })

  test('a repository entry is checked: a bad slug, a relative checkout, a duplicate', () => {
    expect(parseConfig(JSON.stringify({ repositories: [LISTED] })).error).toBeUndefined()
    for (const bad of [{ repo: 'no-slash', base: 'main' }, { repo: 'a/b', base: 'main', checkout: 'rel/path' }, { repo: 'a/..', base: 'main' }]) {
      expect(parseConfig(JSON.stringify({ repositories: [bad] })).error, JSON.stringify(bad)).toBeDefined()
    }
    expect(parseConfig(JSON.stringify({ repositories: [LISTED, { ...LISTED, repo: TICKET.toUpperCase() }] })).error).toBeDefined()
    const config = parseConfig(JSON.stringify({ repositories: [LISTED] })).config
    expect(repositoryOf(config!, { repo: TICKET.toLowerCase() })).toMatchObject({ repo: TICKET, base: 'main' })
    expect(repositoryOf(config!, { repo: 'evil/other' })).toHaveProperty('error')
    expect(repositoryOf(config!, {})).toBeUndefined()
    expect(repositoryOf(config!, { repo: TICKET, repoBase: 'release' })).toHaveProperty('error')
  })

  test('the plan hash covers a task\'s repository and is unchanged for tasks without one', () => {
    expect(canonicalPlan(ticketRun())).not.toBe(canonicalPlan(ticketRun({}, { repo: undefined })))
    expect(canonicalPlan(ticketRun({}, { repo: undefined }))).toBe(canonicalPlan({ ...ticketRun({}, { repo: undefined }), run: LEDGER.run }))
  })
})

describe('a worker started behind a task in another repository', () => {
  const STACKED: Ledger = {
    ...ticketRun(),
    tasks: [
      ...ticketRun().tasks,
      { id: 'br-1', title: 'Bridge side', tier: 'sonnet', status: 'queued', files: ['src/a.ts'], dependsOn: ['t395-1'] },
    ],
  }

  test('readiness names the repository of what it is built on', () => {
    expect(readiness(STACKED, STACKED.tasks.find(one => one.id === 'br-1')!).base).toMatchObject({ taskId: 't395-1', branch: 'conductor/demo/t395-1', repo: TICKET })
    const own = readiness(LEDGER, { ...LEDGER.tasks[0]!, dependsOn: ['t395-1'] }).base
    expect(own?.repo).toBeUndefined()
  })

  test('the briefing says where that branch is, and does not send the worker to origin/<branch>', () => {
    const text = briefing(STACKED, STACKED.tasks.find(one => one.id === 'br-1')!, undefined, {
      taskId: 't395-1',
      branch: 'conductor/demo/t395-1',
      pr: 52,
      repo: TICKET,
      checkout: LISTED.checkout,
    })
    expect(text).toContain(TICKET)
    expect(text).toContain(LISTED.checkout)
    expect(text).toContain('`conductor/demo/t395-1`')
    expect(text).toContain("Your own branch is made from the run's base")
    expect(text).not.toContain('start your own branch from `origin/conductor/demo/t395-1`')
  })

  test('the worker starts from the run\'s base: it is not recorded as built on that branch', async ($, on) => {
    mock.clock(on, { now: NOW })
    const ledger: Ledger = { ...STACKED, tasks: STACKED.tasks.map(one => (one.status === 'building' ? { ...one, status: 'returned' as const } : one)) }
    const files: Files = { [PATH]: file(ledger, 1) }
    const engine = world(on, files)
    await start($)
    await board($, 'demo')
    engine.agentIds.push('a9')
    expect(((await spawn($, 'br-1')) as Ran).agentId).toBe('a9')
    expect(task(files, 'br-1')).toMatchObject({ status: 'building' })
    expect(task(files, 'br-1').builtOn).toBeUndefined()
    expect(engine.briefs.at(-1)).toContain(TICKET)
    expect(engine.briefs.at(-1)).not.toContain('- Build on the branch')
  })
})
