/** Progress and evidence derived from one coordinator's authorized project revision. @module */
import { staleCheckpointJudgments } from './workbench/judgments.ts'
import type { CheckStep, Engagement, Evidence, Judgment, SecurityCheckpoint, WorkbenchView } from './workbench/model.ts'
import { requirementProgress } from './workbench/requirements.ts'

function openCriterion(requirements: ReturnType<typeof requirementProgress>, checks: ReadonlyMap<string, CheckStep>,
  current: SecurityCheckpoint | undefined) {
  if (requirements.length) {
    const review = requirements.filter(item => item.state === 'review')
    const working = requirements.filter(item => item.state === 'working' && item.next)
    const prerequisites = new Set(requirements.flatMap(item => item.waiting))
    const selected = review.find(item => item.checkId === current?.checkId) ?? review[0]
      ?? working.find(item => item.checkId === current?.checkId) ?? working[0]
      ?? requirements.find(item => item.required && item.state === 'ready')
      ?? requirements.find(item => item.state === 'ready' && prerequisites.has(item.checkId))
    return { focus: selected && checks.get(selected.checkId), openState: selected?.state }
  }
  let focus: CheckStep | undefined
  for (const check of checks.values()) {
    if (check.status === 'running') return { focus: check, openState: undefined }
    if (check.status !== 'planned' || check.progress?.blocked) continue
    if (check.dependencies.some(id => checks.get(id)?.status !== 'completed')) continue
    if (!focus || check.id === current?.checkId) focus = check
  }
  return { focus, openState: undefined }
}

function evidenceIndex(view: WorkbenchView) {
  const sources = new Map<string, string>()
  const inventories = new Set<string>()
  const failures: Evidence[] = []
  for (const row of view.records) {
    if (row.kind !== 'evidence') continue
    const evidence = row.value
    if (evidence.failure !== undefined) {
      failures.push(evidence)
      continue
    }
    if (evidence.incomplete) continue
    const { sessionId, callId } = evidence.source
    sources.set(evidence.id, JSON.stringify([sessionId, callId]))
    if (evidence.observationKind === 'inventory') inventories.add(evidence.id)
  }
  function classifyEvidence(ids: readonly string[]) {
    const usable: string[] = []
    const reviewIds: string[] = []
    for (const id of ids) {
      if (sources.has(id)) usable.push(id)
      else reviewIds.push(id)
    }
    return { usable, reviewIds, inventoryOnly: usable.length > 0 && usable.every(id => inventories.has(id)) }
  }
  return { sources, inventories, failures, classifyEvidence }
}

function checkpointVersion({ id, updatedAt }: NonNullable<Judgment['checkpoint']>) {
  return JSON.stringify([id, updatedAt])
}

function checkpointReview(view: WorkbenchView, projectId: string | undefined, checks: ReadonlyMap<string, CheckStep>) {
  const latest = new Map<CheckStep['id'], SecurityCheckpoint>()
  const reset = new Set<string>()
  let current: SecurityCheckpoint | undefined
  for (const item of view.records) {
    if (item.kind !== 'checkpoint') continue
    current = item.value
    if (!current.checkId) continue
    latest.set(current.checkId, current)
    const check = checks.get(current.checkId)
    if (!check || (check.status !== 'completed' && !check.progress)) {
      reset.add(current.id)
      current = undefined
    }
  }
  // Older journals kept active judgments when a check was reopened.
  const stale = projectId && reset.size ? staleCheckpointJudgments(view.records, projectId, reset) : undefined
  const judgments = view.records.filter(item => item.kind === 'judgment').map(item => stale?.get(item.value.id) ?? item.value)
  const retired = judgments.filter(row => row.status !== 'active' || row.comparison?.outcome === 'contradicts')
  const invalid = new Set<string>()
  for (const row of retired) if (row.checkpoint) invalid.add(checkpointVersion(row.checkpoint))
  const compared = new Set<string>()
  for (const row of judgments) {
    if (row.status !== 'active' || !row.comparison) continue
    for (const id of row.evidenceIds) compared.add(id)
    for (const note of row.observations) compared.add(JSON.stringify([note.sessionId, note.resultSeq]))
  }
  return { current, latest, judgments, retired, invalid, compared }
}

/** Read the saved direction, evidence and progress for one project.
 * @param view - project records visible to the coordinator at one committed revision.
 * @returns Notebook inputs and identities of recorded progress for periodic reviews.
 */
export function investigationProgress(view: WorkbenchView): InvestigationProgress {
  const project = view.records.find(item => item.kind === 'engagement')?.value
  const checks = view.records.filter(item => item.kind === 'check').map(item => item.value)
  const byId = new Map<string, CheckStep>(checks.map(check => [check.id, check]))
  const { current, latest, judgments, retired, invalid, compared } = checkpointReview(view, project?.id, byId)
  const evidence = evidenceIndex(view)
  const recorded = new Set<string>()
  const needsReview = new Set<CheckStep['id']>()
  for (const check of checks) {
    const saved = latest.get(check.id)
    if (saved && invalid.has(checkpointVersion(saved))) {
      needsReview.add(check.id)
      continue
    }
    if (check.status !== 'completed') continue
    const { usable, reviewIds, inventoryOnly } = evidence.classifyEvidence(check.evidenceIds)
    if (!usable.length || reviewIds.length || inventoryOnly) {
      needsReview.add(check.id)
      continue
    }
    for (const id of usable) recorded.add(id)
  }
  for (const row of view.records) {
    if (row.kind === 'finding' || row.kind === 'plan'
      || (row.kind === 'delegation' && row.value.disposition?.decision === 'accepted')) recorded.add(row.value.id)
  }
  const requirements = requirementProgress(view)
  const { focus, openState } = openCriterion(requirements, byId, current)
  for (const item of requirements) if (item.state === 'passed' && !needsReview.has(item.checkId)) recorded.add(item.checkId)

  const outdated = current && (invalid.has(checkpointVersion(current)) || (current.checkId && needsReview.has(current.checkId)))
  const linked = new Set<string>()
  for (const id of current?.evidenceIds ?? []) {
    const source = evidence.sources.get(id)
    if (source) linked.add(source)
  }
  for (const note of current?.observations ?? []) linked.add(JSON.stringify([note.sessionId, note.callId]))
  if (!outdated) {
    if (current?.checkId) recorded.add(JSON.stringify([current.checkId, current.summary, current.next]))
    for (const source of linked) recorded.add(source)
  }
  const inventoryOnly = !!current?.evidenceIds.length && !current.observations?.length
    && current.evidenceIds.every(id => evidence.inventories.has(id))
  return { projectId: project?.id, objective: project?.objective || project?.title, savedOutcome: project?.completion,
    history: view.observationHistory, checklist: requirements.length > 0, checks, focus, openCheckId: focus?.id, openState,
    current, latest, outdated, judgments, retired, compared, needsReview, linked, recorded, inventoryOnly, ...evidence }
}

/** Committed sources and progress visible to one coordinator. */
export type InvestigationProgress = ReturnType<typeof evidenceIndex> & ReturnType<typeof openCriterion>
  & Omit<ReturnType<typeof checkpointReview>, 'invalid'> & {
    projectId: Engagement['id'] | undefined
    objective: string | undefined
    savedOutcome: Engagement['completion']
    history: WorkbenchView['observationHistory']
    checklist: boolean
    checks: CheckStep[]
    openCheckId: CheckStep['id'] | undefined
    outdated: boolean | undefined
    needsReview: Set<CheckStep['id']>
    linked: Set<string>
    recorded: Set<string>
    inventoryOnly: boolean
  }
