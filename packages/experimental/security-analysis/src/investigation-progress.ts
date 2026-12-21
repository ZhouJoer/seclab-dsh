/** Progress and evidence derived from one coordinator's authorized project revision. @module */
import { staleCheckpointJudgments } from './workbench/judgments.ts'
import type { CheckStep, Engagement, Evidence, Judgment, SecurityCheckpoint, WorkbenchView } from './workbench/model.ts'
import { requirementProgress } from './workbench/requirements.ts'
import { matchesRequirementAsset } from './workbench/acceptance.ts'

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

function evidenceIndex(view: WorkbenchView, project: Engagement | undefined, accepted: ReadonlyMap<string, CheckStep>) {
  const sources = new Map<string, string>()
  const identities = new Map<string, string>()
  const partial = new Map<string, Evidence>()
  const inventories = new Set<string>()
  const failures: Evidence[] = []
  for (const row of view.records) {
    if (row.kind !== 'evidence') continue
    const evidence = row.value
    if (evidence.failure !== undefined) {
      failures.push(evidence)
      continue
    }
    identities.set(evidence.id, JSON.stringify([evidence.assetId, evidence.provider, evidence.operation,
      evidence.requestHash ?? evidence.request, evidence.artifact.sha256, evidence.incomplete]))
    if (evidence.observationKind === 'inventory') inventories.add(evidence.id)
    if (evidence.incomplete) {
      partial.set(evidence.id, evidence)
      continue
    }
    const { sessionId, callId } = evidence.source
    sources.set(evidence.id, JSON.stringify([sessionId, callId]))
  }
  const scoped = new Map<string, CheckStep>()
  for (const check of accepted.values()) if (check.coverage?.trim()) scoped.set(check.id, check)
  function classifyEvidence(ids: readonly string[], checkId?: string) {
    const check = checkId && scoped.get(checkId)
    const usable: string[] = []
    const scopedIds: string[] = []
    const reviewIds: string[] = []
    for (const id of ids) {
      const source = partial.get(id)
      if (sources.has(id)) usable.push(id)
      else if (check && project && source && source.engagementId === check.engagementId && check.evidenceIds.includes(id)
        && matchesRequirementAsset(view, project, check.assetId, source.assetId)) scopedIds.push(id)
      else reviewIds.push(id)
    }
    const cited = [...usable, ...scopedIds]
    return { usable, scopedIds, reviewIds, inventoryOnly: cited.length > 0 && cited.every(id => inventories.has(id)) }
  }
  return { sources, identities, inventories, failures, classifyEvidence }
}

function observationProgressIdentity(observation: NonNullable<SecurityCheckpoint['observations']>[number]): string {
  return JSON.stringify([observation.quote, observation.scope, observation.unknown])
}

function checkpointVersion({ id, updatedAt }: NonNullable<Judgment['checkpoint']>) {
  return JSON.stringify([id, updatedAt])
}

function checkpointReview(view: WorkbenchView, projectId: string | undefined, checks: ReadonlyMap<string, CheckStep>) {
  const latest = new Map<CheckStep['id'], SecurityCheckpoint>()
  const reset = new Set<string>()
  let current: SecurityCheckpoint | undefined
  let previous: SecurityCheckpoint | undefined
  for (const item of view.records) {
    if (item.kind !== 'checkpoint') continue
    previous = current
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
  if (!view.observationHistory?.omitted || !previous || current?.previousCheckpointId !== previous.id
    || current.checkId !== previous.checkId || previous.engagementId !== projectId || invalid.has(checkpointVersion(previous))) {
    previous = undefined
  }
  return { current, previous, latest, judgments, retired, invalid, compared }
}

/** Read the saved direction, evidence and progress for one project.
 * @param view - project records visible to the coordinator at one committed revision.
 * @returns Notebook inputs and identities of recorded progress for periodic reviews.
 */
export function investigationProgress(view: WorkbenchView): InvestigationProgress {
  const project = view.records.find(item => item.kind === 'engagement')?.value
  const checks = view.records.filter(item => item.kind === 'check').map(item => item.value)
  const byId = new Map<string, CheckStep>(checks.map(check => [check.id, check]))
  const { current, previous, latest, judgments, retired, invalid, compared } = checkpointReview(view, project?.id, byId)
  const needsReview = new Set<CheckStep['id']>()
  for (const [id, saved] of latest) if (invalid.has(checkpointVersion(saved)) && byId.has(id)) needsReview.add(id)
  const requirements = requirementProgress(view)
  const accepted = new Map<string, CheckStep>()
  for (const item of requirements) {
    const check = byId.get(item.checkId)
    if (item.state === 'passed' && check && check.engagementId === project?.id && !needsReview.has(check.id))
      accepted.set(item.key, check)
  }
  const evidence = evidenceIndex(view, project, accepted)
  const recorded = new Set<string>()
  for (const check of checks) {
    if (check.status !== 'completed' || needsReview.has(check.id)) continue
    const { reviewIds, inventoryOnly } = evidence.classifyEvidence(check.evidenceIds, check.id)
    if (!check.evidenceIds.length || reviewIds.length || inventoryOnly) {
      needsReview.add(check.id)
      continue
    }
    for (const id of check.evidenceIds) {
      const identity = evidence.identities.get(id)
      if (identity) recorded.add(identity)
    }
  }
  for (const row of view.records) {
    if (row.kind === 'finding' || row.kind === 'plan'
      || (row.kind === 'delegation' && row.value.disposition?.decision === 'accepted')) recorded.add(row.value.id)
  }
  const { focus, openState } = openCriterion(requirements, byId, current)
  for (const check of accepted.values()) if (!needsReview.has(check.id)) recorded.add(check.id)
  const reviewItems = requirements.filter(item => item.required && item.state === 'passed' && needsReview.has(item.checkId))
  const readyToSubmit = !reviewItems.length && requirements.length > 0
    && requirements.every(item => !item.required || item.state === 'passed')

  const outdated = current && (invalid.has(checkpointVersion(current)) || (current.checkId && needsReview.has(current.checkId)))
  const linked = new Set<string>()
  const direction = new Set<string>()
  for (const id of current?.evidenceIds ?? []) {
    const source = evidence.sources.get(id)
    if (source) linked.add(source)
    const identity = evidence.identities.get(id)
    if (identity) direction.add(identity)
  }
  for (const note of current?.observations ?? []) {
    linked.add(JSON.stringify([note.sessionId, note.callId]))
    direction.add(observationProgressIdentity(note))
  }
  for (const item of requirements) {
    if (item.state !== 'working' && item.state !== 'blocked') continue
    const saved = latest.get(item.checkId)
    if (!saved || !byId.get(item.checkId)?.progress || invalid.has(checkpointVersion(saved))) continue
    recorded.add(JSON.stringify([item.checkId, item.state]))
    for (const id of saved.evidenceIds) {
      const identity = evidence.identities.get(id)
      if (identity) recorded.add(identity)
    }
  }
  if (!outdated) for (const identity of direction) recorded.add(identity)
  const inventoryOnly = !!current?.evidenceIds.length && !current.observations?.length
    && current.evidenceIds.every(id => evidence.inventories.has(id))
  return { projectId: project?.id, objective: project?.objective || project?.title, savedOutcome: project?.completion,
    history: view.observationHistory, checklist: requirements.length > 0, requirements, reviewItems, readyToSubmit,
    checks, focus, openCheckId: focus?.id, openState,
    current, previous, latest, outdated, judgments, retired, compared, accepted, needsReview, linked, recorded, inventoryOnly, ...evidence }
}

/** Committed sources and progress visible to one coordinator. */
export type InvestigationProgress = ReturnType<typeof evidenceIndex> & ReturnType<typeof openCriterion>
  & Omit<ReturnType<typeof checkpointReview>, 'invalid'> & {
    projectId: Engagement['id'] | undefined
    objective: string | undefined
    savedOutcome: Engagement['completion']
    history: WorkbenchView['observationHistory']
    checklist: boolean
    requirements: ReturnType<typeof requirementProgress>
    reviewItems: ReturnType<typeof requirementProgress>
    readyToSubmit: boolean
    checks: CheckStep[]
    accepted: ReadonlyMap<string, CheckStep>
    openCheckId: CheckStep['id'] | undefined
    outdated: boolean | undefined
    needsReview: Set<CheckStep['id']>
    linked: Set<string>
    recorded: Set<string>
    inventoryOnly: boolean
  }
