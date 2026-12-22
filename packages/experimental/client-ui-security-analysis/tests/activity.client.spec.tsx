// @vitest-environment jsdom
/** Real-time research briefs stay concise and isolate subscription generations. @module */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as common } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { SecurityActivity, SecurityActivityFrame, SecurityActivityPage, WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { recordSchema } from '@deepseek-ai/dsh-experimental-security-analysis/src/workbench/model.ts'
import { ActivityPanel, ActivityTimeline } from '../src/client/ActivityPanel.tsx'
import { en } from '../src/client/locales.ts'
import { archiveCheckpointFixture, archiveJudgmentFixture, investigationFixture } from './investigation-fixture.client.ts'

afterEach(cleanup)
it('shows accepted work and pending dependencies separately from call counts', () => {
  const view = archiveCheckpointFixture()
  const items = ['first', 'second', 'third'].map(key => ({ key, required: true, checkId: key }))
  view.records.unshift(recordSchema.parse({ kind: 'engagement', value: { id: 'project', title: 'Inventory',
    objective: 'Compare counts', environmentIds: ['local'], stopped: false, maxAttempts: 3, requirements: { version: 1, items } } }))
  for (const { key } of items) view.records.push(recordSchema.parse({ kind: 'check', value: {
    id: key, engagementId: 'project', assetId: 'input', title: key, phase: 'recon', criterion: 'Count records',
    dependencies: key === 'third' ? ['second'] : [], evidenceIds: [], attempts: 0, rationale: '',
    status: key === 'first' ? 'completed' : 'planned' } }))
  render(<ActivityTimeline project="project" view={view} openChild={vi.fn()} activityDetails={vi.fn()}
    activity={{ connected: true, usage: [], briefs: [], error: '', retry: vi.fn(), calls: [] }}
    skillUsage={vi.fn()} t={makeTranslate(en, common)} />)
  expect(screen.getByText(/Required items accepted 1 \/ 3/)).toBeTruthy()
  expect(screen.getByText(en.itemWaiting).parentElement?.textContent).toContain('second')
  expect(screen.getByText(en.itemReady)).toBeTruthy()
})

it('numbers deliverables independently of research directions and retains partial work until acceptance', () => {
  const renderProgress = (accepted: boolean) => {
    const view = archiveCheckpointFixture()
    const items = ['count', 'compare', 'notes'].map(key => ({ key, required: key !== 'notes', checkId: key }))
    view.records.unshift(recordSchema.parse({ kind: 'engagement', value: { id: 'project', title: 'Tables',
      objective: 'Compare the rows', environmentIds: ['local'], stopped: false, maxAttempts: 3, requirements: { version: 1, items } } }))
    for (const { key } of items) view.records.push(recordSchema.parse({ kind: 'check', value: {
      id: key, engagementId: 'project', assetId: 'input', title: key, phase: 'recon', criterion: 'Count records',
      dependencies: key === 'compare' ? ['count'] : [], evidenceIds: [], attempts: 0, rationale: '', status: 'planned',
      ...(key === 'count' && (accepted ? { status: 'completed', rationale: 'Both rows confirmed', evidenceIds: ['left', 'right'] }
        : { progress: { summary: 'First row read', next: 'Check the second row', blocked: false } })),
      ...(key === 'notes' && { progress: { summary: 'File missing', next: 'Locate notes', blocked: true } }),
    } }))
    return <ActivityTimeline project="project" view={view} openChild={vi.fn()} activityDetails={vi.fn()}
      activity={{ connected: true, usage: [], briefs: [], error: '', retry: vi.fn(),
        calls: [{ checkpointId: '', total: 49, latestStart: 49, latestChange: 50 }] }}
      skillUsage={vi.fn()} t={makeTranslate(en, common)} />
  }
  const panel = render(renderProgress(false))
  const list = screen.getByRole('list', { name: en.requiredProgress })
  expect(list.tagName).toBe('OL')
  expect(within(list).getAllByRole('listitem')).toHaveLength(3)
  expect(within(list).getByText('First row read')).toBeTruthy()
  expect(within(list).getByText(/Check the second row/)).toBeTruthy()
  expect(within(list).getByText(en.itemInProgress)).toBeTruthy()
  expect(within(list).getByText(en.itemBlocked)).toBeTruthy()
  expect(within(list).getByText('File missing')).toBeTruthy()
  expect(within(list).getByText(en.itemWaiting)).toBeTruthy()
  expect(screen.getByText('Required items accepted 0 / 2')).toBeTruthy()
  expect(screen.getByText('Calls · 49')).toBeTruthy()
  expect(screen.getByText(en.activityUnlinkedHint)).toBeTruthy()
  expect(within(list).queryByText(/Evidence references/)).toBeNull()
  expect(screen.getAllByText('Read archive directory')).toHaveLength(1)
  panel.rerender(renderProgress(true))
  expect(screen.getByText('Required items accepted 1 / 2')).toBeTruthy()
  expect(within(list).getByText('Both rows confirmed')).toBeTruthy()
  expect(within(list).getByText(/Evidence references 2/)).toBeTruthy()
  expect(within(list).queryByText(/Check the second row/)).toBeNull()
  expect(within(list).getByText(en.itemReady)).toBeTruthy()
})

it('folds the matching checkpoint under its deliverable and keeps earlier directions, calls and later notes', async () => {
  const saved = { id: 'active', engagementId: 'project', checkId: 'count', phase: 'recon', title: 'Count rows',
    reason: 'Count each row once', summary: 'One row confirmed', next: 'Read the second row',
    evidenceIds: [], findings: [], createdAt: 2, updatedAt: 2 }
  const view: WorkbenchView = { revision: 1, records: [
    recordSchema.parse({ kind: 'engagement', value: { id: 'project', title: 'Tables', objective: 'Compare totals',
      environmentIds: ['local'], stopped: false, maxAttempts: 3,
      requirements: { version: 1, items: [{ key: 'count', required: true, checkId: 'count' }] } } }),
    recordSchema.parse({ kind: 'check', value: { id: 'count', engagementId: 'project', assetId: 'input', title: saved.title,
      phase: saved.phase, criterion: saved.reason, dependencies: [], evidenceIds: [], attempts: 0, status: 'planned', rationale: '',
      progress: { summary: saved.summary, next: saved.next, blocked: false } } }),
    recordSchema.parse({ kind: 'checkpoint', value: saved }),
    recordSchema.parse({ kind: 'checkpoint', value: { ...saved, id: 'previous', summary: 'Read the header',
      next: 'Count the entries', evidenceIds: ['earlier'], createdAt: 1, updatedAt: 1 } }),
  ] }
  const activityDetails = vi.fn(async () => ({ items: [], next: null, through: 3 }))
  render(<ActivityTimeline project="project" view={view} openChild={vi.fn()} activityDetails={activityDetails}
    activity={{ connected: true, error: '', retry: vi.fn(),
      calls: [{ checkpointId: 'active', total: 1, latestStart: 1, latestChange: 3 }],
      usage: [{ checkpointId: 'active', tool: 'reader', verified: true, total: 1, running: 0,
        completed: 1, failed: 0, cancelled: 0, unknown: 0, incomplete: 0 }],
      briefs: [{ projectId: 'project', checkpointId: 'active', updatedAt: 3, text: 'Work paused', next: 'Collect the new file' }] }}
    skillUsage={vi.fn()} t={makeTranslate(en, common)} />)
  expect(screen.getAllByText(saved.summary)).toHaveLength(1)
  expect(screen.getAllByText(/Read the second row/)).toHaveLength(1)
  expect(screen.getByRole('heading', { name: saved.title }).closest('article')?.textContent).toContain('Read the header')
  const row = within(screen.getByRole('listitem'))
  expect(row.getByText(/Evidence references 0/)).toBeTruthy()
  const calls = row.getByText('Calls · 1').closest('summary')!
  expect(calls.closest('details')?.open).toBe(false)
  fireEvent.click(calls)
  expect(row.getByRole('group', { name: 'reader ×1' })).toBeTruthy()
  expect(row.getByText('Work paused')).toBeTruthy()
  expect(row.getByText('Collect the new file')).toBeTruthy()
  fireEvent.click(row.getByText(en.activityDetails))
  await waitFor(() => { expect(activityDetails).toHaveBeenCalledWith('project', 'active', 0, undefined) })
})

it('shows linked assignments once and keeps legacy check milestones visible without a placeholder direction', () => {
  const view: WorkbenchView = { revision: 1, records: [] }
  const task = { id: 'project', title: 'Tables', objective: 'Compare the rows', environmentIds: ['local'], stopped: false, maxAttempts: 3 }
  const row = { id: 'count', engagementId: 'project', assetId: 'input', title: 'Count rows', phase: 'recon',
    criterion: 'Count records', dependencies: [], evidenceIds: [], attempts: 0, rationale: '', status: 'planned' }
  view.records.push(recordSchema.parse({ kind: 'engagement', value: { ...task, requirements: { version: 1,
    items: [{ key: 'count', required: true, checkId: row.id }] } } }),
  recordSchema.parse({ kind: 'check', value: row }),
  recordSchema.parse({ kind: 'delegation', value: {
    id: 'work', engagementId: 'project', assetId: 'input', checkId: row.id, checkpointId: '', parentSessionId: 'parent',
    callId: 'one', role: 'researcher', task: 'assessment', question: 'Compare totals', criterion: 'Count records', createdAt: 1, status: 'running',
  } }))
  const timeline = (snapshot: WorkbenchView) => <ActivityTimeline project="project" view={snapshot} openChild={vi.fn()} activityDetails={vi.fn()}
    activity={{ connected: true, usage: [], briefs: [], error: '', retry: vi.fn(), calls: [] }}
    skillUsage={vi.fn()} t={makeTranslate(en, common)} />
  const panel = render(timeline(view))
  expect(screen.queryByText(en.activityCurrent)).toBeNull()
  fireEvent.click(screen.getByText('Child tasks · 1'))
  expect(screen.getAllByText('Compare totals')).toHaveLength(1)
  expect(within(screen.getByRole('listitem')).getByRole('article', { name: 'Compare totals' })).toBeTruthy()
  panel.rerender(timeline({ revision: 2, records: [recordSchema.parse({ kind: 'engagement', value: task }),
    recordSchema.parse({ kind: 'check', value: { ...row, status: 'completed', rationale: 'Both rows confirmed' } })] }))
  expect(screen.getByText(/Both rows confirmed/)).toBeTruthy()
  expect(screen.queryByText(en.activityCurrent)).toBeNull()
  expect(screen.queryByText(en.delegationEmpty)).toBeNull()
  expect(screen.queryByText(en.activityNoConclusion)).toBeNull()
  expect(screen.queryByRole('list', { name: en.requiredProgress })).toBeNull()
  panel.rerender(timeline({ revision: 3, records: [recordSchema.parse({ kind: 'engagement', value: { ...task,
    completion: { status: 'saved', updatedAt: 1, detail: '', verdict: 'The totals agree', limitations: 'Sample rows only',
      results: [{ title: 'Total', result: 'Two', evidenceIds: ['row-count'] }] } } })] }))
  expect(screen.getByText(/The totals agree/)).toBeTruthy()
  fireEvent.click(screen.getByText(en.activityVerificationScope))
  expect(screen.getByText('Sample rows only').closest('details')?.open).toBe(true)
  expect(screen.queryByText(en.activityNoConclusion)).toBeNull()
})

it('shows offline choices, warns about newer calls and reopens a failed page without losing the direction', async () => {
  const view = archiveCheckpointFixture()
  const direction = view.records.find(item => item.kind === 'checkpoint')!.value
  direction.activityCursor = 1
  view.records.unshift(recordSchema.parse({ kind: 'engagement', value: { id: 'project', title: 'Archive',
    objective: 'Check the directory', environmentIds: ['local', 'box', 'managed'], stopped: false, maxAttempts: 3 } }))
  const activityDetails = vi.fn(async () => ({ items: [], next: null, through: 3 }))
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ items: [], next: null, through: 2 })
  render(<ActivityTimeline project="project" view={view} openChild={vi.fn()} activityDetails={activityDetails}
    activity={{ connected: true, usage: [], briefs: [], error: '', retry: vi.fn(),
      calls: [{ checkpointId: direction.id, total: 1, latestStart: 2, latestChange: 3 }],
      placement: { environments: [{ id: 'local', label: 'Host', kind: 'local', platform: 'win32', runtime: 'ready', management: 'local' },
        { id: 'box', label: 'Fixture', kind: 'docker', platform: 'linux', runtime: 'stopped', management: 'external-container' },
        { id: 'managed', label: 'Managed', kind: 'docker', platform: 'linux', runtime: 'stopped', management: 'managed-container' }],
      routes: [{ tool: 'file', environmentId: 'box', fixed: false }, { tool: 'nm', environmentId: 'local', fixed: true }] } }}
    skillUsage={async () => ({ items: [], unavailableSessions: [], unattributedReads: 0 })} t={makeTranslate(en, common)} />)
  expect(screen.getByText(/Host · Windows/)).toBeTruthy()
  expect(screen.getByText(/Fixture · Linux/)).toBeTruthy()
  expect(screen.getByText(new RegExp(en.toolRuntimeExternalStopped))).toBeTruthy()
  expect(screen.getByText(new RegExp(en.toolRuntimeManagedStopped))).toBeTruthy()
  fireEvent.click(screen.getByText(en.activityRoutes))
  expect(screen.getByText('file → box').parentElement?.textContent).toContain(en.activityAuto)
  expect(screen.getByText('nm → local').parentElement?.textContent).toContain(en.activityFixed)
  expect(screen.getByText(en.activitySince)).toBeTruthy()
  fireEvent.click(screen.getByText(en.activityDetails))
  await screen.findByText(en.activityDetailsFailed)
  fireEvent.click(screen.getByText(en.activityRefresh))
  await screen.findByText(en.activityStale)
  fireEvent.click(screen.getByText(en.activityRefresh))
  await waitFor(() => { expect(screen.queryByText(en.activityStale)).toBeNull() })
  expect(activityDetails).toHaveBeenCalledTimes(3)
})

it('retains the observed archive scope beside a later closing note', async () => {
  const view = archiveCheckpointFixture()
  render(<ActivityPanel project="project" view={view} changed={vi.fn()} openChild={vi.fn()}
    followActivity={async function* () { yield { type: 'snapshot', view, cursor: 1, calls: [], usage: [],
      briefs: [{ projectId: 'project', checkpointId: 'directory', updatedAt: 3, text: 'Reading paused.', next: '' }] } }}
    skillUsage={async () => ({ items: [], unavailableSessions: [], unattributedReads: 0 })}
    activityDetails={async () => ({ items: [], next: null, through: 0 })}
    subscribeReset={() => () => {}} t={makeTranslate(en, common)} />)
  await screen.findByText('Reading paused.')
  expect(screen.getByText('The directory lists an appendix.')).toBeTruthy()
  fireEvent.click(screen.getByText('Saved observations'))
  const quote = screen.getByText(/entry: appendix.txt/u)
  expect(quote.textContent).toBe('entry: appendix.txt\n  pages: 4')
  expect(screen.getByText('Directory listing only.')).toBeTruthy()
  expect(screen.getByText('The four pages have not been read.')).toBeTruthy()
  fireEvent.click(screen.getByText('Original result #18'))
  expect(screen.getByText('archive-session / archive-directory-reader')).toBeTruthy()
})
it('shows historical scope at its saved revision when the current note changes or the history is sampled', () => {
  const view = archiveCheckpointFixture()
  const checkpoint = view.records.find(item => item.kind === 'checkpoint')!.value
  const current = { revision: 7, checkpointId: checkpoint.id, observation: checkpoint.observations![0]! }
  const earlier = { ...current, revision: 2, observation: { ...current.observation, unknown: 'The appendix length still needs checking.' } }
  const timeline = (history?: WorkbenchView['observationHistory']) => <ActivityTimeline project="project"
    view={history ? { ...view, revision: 7, observationHistory: history } : view}
    activity={{ connected: true, calls: [], usage: [], briefs: [], error: '', retry: vi.fn() }} openChild={vi.fn()}
    skillUsage={async () => ({ items: [], unavailableSessions: [], unattributedReads: 0 })}
    activityDetails={async () => ({ items: [], next: null, through: 0 })} t={makeTranslate(en, common)} />
  const panel = render(timeline())
  expect(screen.queryByText('Observation history')).toBeNull()
  panel.rerender(timeline({ observations: [], omitted: false }))
  expect(screen.queryByText('Observation history')).toBeNull()
  panel.rerender(timeline({ observations: [current], omitted: false }))
  expect(screen.queryByText('Observation history')).toBeNull()

  panel.rerender(timeline({ observations: [earlier, current], omitted: false }))
  const trigger = screen.getByText('Observation history')
  const history = trigger.closest('details')!
  expect(history.open).toBe(false)
  fireEvent.click(trigger)
  const row = within(history).getByText('Revision 2 · Read archive directory').closest('li')!
  expect(within(row).getByText(/entry: appendix.txt/u).textContent).toBe(current.observation.quote)
  expect(within(row).getByText('Directory listing only.')).toBeTruthy()
  expect(within(row).getByText('Unverified at the time')).toBeTruthy()
  expect(within(row).getByText(earlier.observation.unknown)).toBeTruthy()
  fireEvent.click(within(row).getByText('Original result #18'))
  expect(within(row).getByText('archive-session / archive-directory-reader')).toBeTruthy()
  expect(within(history).getByText('Revision 7 · Read archive directory')).toBeTruthy()
  expect(within(history).queryByText(/earliest and most recent/u)).toBeNull()
  expect(within(screen.getByText('Saved observations').closest('details')!).queryByText(earlier.observation.unknown)).toBeNull()

  panel.rerender(timeline({ observations: [current], omitted: true }))
  expect(within(history).getByText(/earliest and most recent/u)).toBeTruthy()
})
it('keeps withdrawn premises and superseded judgments labeled in project progress', async () => {
  const openEvidence = vi.fn()
  const timeline = (view: WorkbenchView) => <ActivityTimeline project="project" view={view}
    activity={{ connected: true, calls: [], usage: [], briefs: [], error: '', retry: vi.fn() }} openChild={vi.fn()} openEvidence={openEvidence}
    skillUsage={async () => ({ items: [], unavailableSessions: [], unattributedReads: 0 })}
    activityDetails={async () => ({ items: [], next: null, through: 0 })} t={makeTranslate(en, common)} />
  const panel = render(timeline(archiveCheckpointFixture()))
  expect(screen.queryByText('Analyst judgments')).toBeNull()
  panel.rerender(timeline(archiveJudgmentFixture()))
  expect(screen.getByText(en.judgmentStageHint)).toBeTruthy()
  fireEvent.click(screen.getByText('Analyst judgments'))
  const current = await screen.findByText('Current judgment · The directory lists the appendix')
  fireEvent.click(current)
  expect(screen.getByText('Replaces · Superseded · The appendix is missing')).toBeTruthy()
  fireEvent.click(within(current.closest('details')!).getByRole('button', { name: 'Directory listing' }))
  expect(openEvidence).toHaveBeenCalledWith('listing')
  fireEvent.click(screen.getByText(/review needed · The archive is complete/u))
  expect(screen.getByText('Depends on · Withdrawn · All pages are present')).toBeTruthy()
})
it('uses the current finding instead of a checkpoint historical confirmation', () => {
  render(<ActivityPanel project="project" view={investigationFixture()} changed={vi.fn()} openChild={vi.fn()}
    followActivity={async function* () {}}
    skillUsage={async () => ({ items: [], unavailableSessions: [], unattributedReads: 0 })}
    activityDetails={async () => ({ items: [], next: null, through: 0 })}
    subscribeReset={() => () => {}} t={makeTranslate(en, common)} />)
  const direction = screen.getByRole('heading', { name: 'Inspect authorization' }).closest('article')!
  expect(within(direction).getByText('Suspected')).toBeTruthy()
  expect(within(direction).queryByText('Confirmed')).toBeNull()
  expect(within(direction).queryByText('Old title')).toBeNull()
})
const checkpoint = (id: string, phase: string, title: string) => recordSchema.parse({ kind: 'checkpoint', value: {
  id, engagementId: 'project', phase, title, reason: 'A new caller needs inspection', summary: 'Only an observation',
  next: 'Read the caller', evidenceIds: [], findings: [], createdAt: 1, updatedAt: 1,
} })
it('updates counts during a turn without adding a stage and preserves a return to reconnaissance', async () => {
  const view: WorkbenchView = { revision: 1, records: [checkpoint('first', 'recon', 'Entry inventory'),
    checkpoint('second', 'assessment', 'Access checks'), checkpoint('third', 'recon', 'Supplemental reconnaissance')] }
  let deliver: (frame: SecurityActivityFrame) => void = () => { throw new Error('Subscription not ready') }
  const changed = vi.fn()
  const followActivity = async function* (_project: string, signal: AbortSignal) {
    yield { type: 'snapshot' as const, briefs: [], view, cursor: 0, calls: [], usage: [] }
    while (!signal.aborted) {
      const pending = Promise.withResolvers<SecurityActivityFrame | undefined>()
      deliver = (frame) =>{  pending.resolve(frame) }
      const abort = () =>{  pending.resolve(undefined) }
      signal.addEventListener('abort', abort, { once: true })
      const frame = await pending.promise
      signal.removeEventListener('abort', abort)
      if (frame) yield frame
    }
  }
  const details = vi.fn(async () => ({ items: [], next: null, through: 1 }))
  render(<ActivityPanel project="project" view={view} changed={changed} followActivity={followActivity}
    openChild={vi.fn()}

    skillUsage={async () => ({ items: [], unavailableSessions: [], unattributedReads: 0 })}
    activityDetails={details} subscribeReset={() => () => {}} t={makeTranslate(en, common)} />)
  await screen.findByText('Live updates')
  const usage = { checkpointId: 'third', tool: 'ghidra', verified: true, total: 1, running: 1,
    completed: 0, failed: 0, cancelled: 0, unknown: 0, incomplete: 0 }
  await act(async () => { deliver({ type: 'activity', briefs: [], cursor: 1, calls: [{ checkpointId: 'third', total: 1, latestStart: 1, latestChange: 1 }], usage: [usage] }) })
  expect(screen.getByRole('group', { name: 'ghidra ×1' }).textContent).toContain('Running 1')
  await act(async () => { deliver({ type: 'activity', briefs: [], cursor: 2, calls: [{ checkpointId: 'third', total: 1, latestStart: 1, latestChange: 2 }], usage: [{ ...usage, running: 0, failed: 1 }] }) })
  expect(screen.getByRole('group', { name: 'ghidra ×1' }).textContent).toContain('Failed 1')
  expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(3)
  expect(screen.getAllByText('A new caller needs inspection').every(element => !element.closest('details'))).toBe(true)
  expect(screen.getAllByText('Analysis summary')).toHaveLength(3)
  fireEvent.click(screen.getByText('Inspect calls and evidence'))
  await waitFor(() =>{  expect(details).toHaveBeenCalledWith('project', 'third', 0, undefined) })
  expect(changed).toHaveBeenCalledTimes(1)
})

it('keeps failures of unattributed calls off the confirmed tool card', async () => {
  const view: WorkbenchView = { revision: 1, records: [checkpoint('first', 'recon', 'Entry inventory')] }
  const usage = { checkpointId: 'first', tool: 'radare2', verified: true, total: 1, running: 0,
    completed: 1, failed: 0, cancelled: 0, unknown: 0, incomplete: 0 }
  const followActivity = async function* () {
    const brief = { projectId: 'project', checkpointId: 'first', text: 'Review the log',
      next: '', updatedAt: 5, budget: { used: 101, limit: 100, countCacheReads: false } }
    yield { type: 'snapshot' as const, briefs: [brief], view, cursor: 1,
      calls: [{ checkpointId: 'first', total: 7, latestStart: 7, latestChange: 7 }], usage: [usage,
        { ...usage, tool: '', verified: false, total: 2, completed: 1, failed: 1 },
        { ...usage, tool: '', shell: 'pwsh' as const, verified: false, total: 3, completed: 1, failed: 2, incomplete: 2,
          requestErrors: 1, truncated: 1, withStderr: 1 },
        { ...usage, tool: '', shell: 'bash' as const, verified: false, incomplete: 1 }] }
  }
  render(<ActivityPanel project="project" view={view} changed={() => {}} followActivity={followActivity}
    openChild={vi.fn()}

    skillUsage={async () => ({ items: [], unavailableSessions: [], unattributedReads: 0 })}
    activityDetails={async () => ({ items: [], next: null, through: 1 })}
    subscribeReset={() => () => {}} t={makeTranslate(en, common)} />)
  const card = await screen.findByRole('group', { name: 'radare2 ×1' })
  expect(card.textContent).toContain('Completed 1')
  expect(card.textContent).not.toContain('Failed')
  const other = screen.getByRole('group', { name: 'Other calls ×2' })
  expect(other.textContent).toContain('Completed 1')
  expect(other.textContent).toContain('Failed 1')
  expect(within(other).getByText(en.activityCandidates)).toBeTruthy()
  const shell = screen.getByRole('group', { name: 'PowerShell ×3' })
  for (const label of ['Completed', 'Failed', en.activityRequestError, en.activityTruncated, en.activityStderr])
    expect(shell.textContent).toContain(label + ' 1')
  expect(shell.textContent).not.toContain(en.activityPartial)
  const bash = screen.getByRole('group', { name: 'Bash ×1' })
  expect(bash.textContent).toContain(en.activityPartial)
  expect(bash.textContent).not.toContain(en.activityTruncated)
  expect(screen.getByText(en.activityBudgetReached).parentElement?.textContent).toContain('101 / 100 · Excludes cache reads')
  expect(screen.getByText('Calls · 7')).toBeTruthy()
})

it('shows requested programs with their shell and keeps the same label in call details', async () => {
  const view: WorkbenchView = { revision: 1, records: [checkpoint('first', 'recon', 'Counts')] }
  const shell = { checkpointId: 'first', tool: '', verified: false, shell: 'pwsh' as const, total: 1,
    running: 0, completed: 1, failed: 0, cancelled: 0, unknown: 0, incomplete: 0 }
  const details = async (): Promise<SecurityActivityPage> => ({ through: 46, next: null, items: [{
    id: brandString<SecurityActivity['id']>('job'), projectId: 'project', sessionId: 'session', callId: 'call', checkpointId: 'first',
    shell: 'pwsh', requestedProgram: 'node', verified: false, tools: ['script'], parameters: 'node report.js',
    detail: '', status: 'cancelled', incomplete: true, evidenceIds: [], startedAt: 1, startCursor: 1, cursor: 2,
  }] })
  render(<ActivityTimeline project="project" view={view} openChild={vi.fn()} activityDetails={details}
    skillUsage={vi.fn()} t={makeTranslate(en, common)} activity={{ connected: true, briefs: [], error: '', retry: vi.fn(),
      calls: [{ checkpointId: 'first', total: 46, latestStart: 46, latestChange: 46 }],
      usage: [
        { ...shell, requestedProgram: 'node', total: 35, completed: 31, failed: 3, cancelled: 1, incomplete: 1 },
        { ...shell, requestedProgram: 'python', total: 6, failed: 5 }, shell,
        { ...shell, shell: undefined, tool: 'reader', verified: true, total: 3, completed: 3 },
        { ...shell, shell: undefined, tool: 'writer', verified: true, completed: 0, failed: 1, incomplete: 1 },
      ] }} />)
  expect(screen.getByText('Calls · 46')).toBeTruthy()
  const node = screen.getByRole('group', { name: 'Node.js · PowerShell ×35' })
  expect(node.textContent).toContain('Completed 31')
  expect(node.textContent).toContain(en.activityCancelled + ' 1')
  expect(within(node).getByText('Node.js')).toBeTruthy()
  expect(within(node).getByText('PowerShell')).toBeTruthy()
  expect(screen.getAllByText(en.activityShellHint)).toHaveLength(1)
  expect(screen.getByRole('group', { name: 'Python · PowerShell ×6' }).textContent).toContain('Failed 5')
  expect(screen.getByRole('group', { name: 'PowerShell ×1' })).toBeTruthy()
  fireEvent.click(screen.getByText(en.activityDetails))
  expect(await screen.findByText('Node.js · PowerShell · ' + en.activityCancelled)).toBeTruthy()
})

it('aborts an old project stream and ignores its late frames', async () => {
  const waits: { signal: AbortSignal; done: ReturnType<typeof Promise.withResolvers<SecurityActivityFrame>> }[] = []
  const followActivity = async function* (_project: string, signal: AbortSignal) {
    const done = Promise.withResolvers<SecurityActivityFrame>()
    waits.push({ signal, done })
    yield await done.promise
  }
  const props = { view: { revision: 0, records: [] }, changed: vi.fn(), followActivity,
    openChild: vi.fn(),

    skillUsage: async () => ({ items: [], unavailableSessions: [], unattributedReads: 0 }),
    activityDetails: vi.fn(async () => ({ items: [], next: null, through: 0 })),
    subscribeReset: () => () => {}, t: makeTranslate(en, common) }
  const mounted = render(<ActivityPanel {...props} project="first" />)
  await waitFor(() =>{  expect(waits).toHaveLength(1) })
  mounted.rerender(<ActivityPanel {...props} project="second" />)
  await waitFor(() =>{  expect(waits).toHaveLength(2) })
  expect(waits[0]!.signal.aborted).toBe(true)
  await act(async () => {
    waits[0]!.done.resolve({ type: 'snapshot', briefs: [], cursor: 1, calls: [], usage: [], view: { revision: 99, records: [] } })
    waits[1]!.done.resolve({ type: 'snapshot', briefs: [], cursor: 2, calls: [], usage: [], view: { revision: 2, records: [] } })
  })
  expect(props.changed).toHaveBeenCalledExactlyOnceWith({ revision: 2, records: [] })
})

it('keeps question-scoped child work in its captured direction and sorts it by dispatch time', async () => {
  const child = (id: string, checkpointId: string, createdAt: number) => recordSchema.parse({ kind: 'delegation', value: {
    id, engagementId: 'project', assetId: 'sample', checkpointId, parentSessionId: 'parent', callId: id,
    role: 'researcher', task: 'assessment', question: id, criterion: 'Cite the assigned evidence', createdAt, status: 'pending',
  } })
  const view: WorkbenchView = { revision: 1, records: [checkpoint('first', 'recon', 'Entry inventory'),
    checkpoint('second', 'assessment', 'Access checks'), child('Later parser question', 'first', 2),
    child('Initial parser question', 'first', 1), child('Caller question', 'second', 3), child('Unclassified question', '', 0)] }
  render(<ActivityPanel project="project" view={view} changed={vi.fn()} openChild={vi.fn()}
    followActivity={async function* () {}}
    skillUsage={async () => ({ items: [], unavailableSessions: [], unattributedReads: 0 })}
    activityDetails={async () => ({ items: [], next: null, through: 0 })}
    subscribeReset={() => () => {}} t={makeTranslate(en, common)} />)
  const first = screen.getByRole('heading', { name: 'Entry inventory' }).closest('article')!
  const second = screen.getByRole('heading', { name: 'Access checks' }).closest('article')!
  expect(within(first).getAllByRole('article').map(row => row.getAttribute('aria-label')))
    .toEqual(['Initial parser question', 'Later parser question'])
  expect(within(second).getByRole('article', { name: 'Caller question' })).toBeTruthy()
  expect(within(first).queryByText('Caller question')).toBeNull()
  expect(screen.getByRole('heading', { name: en.activityCurrent }).closest('article')?.textContent).toContain('Unclassified question')
  await waitFor(() => { expect(screen.getByText('Disconnected')).toBeTruthy() })
})
