/** Project-local revisions of analyst interpretations and their explicit dependencies. @module */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { SecurityCommand } from './commands.ts'
import { dependentIds } from './dependencies.ts'
import { judgmentSchema, type Judgment, type SecurityCheckpoint, type SecurityRecord } from './model.ts'

type Change = Extract<SecurityCommand['action'], { kind: 'judge' | 'withdraw-judgment' }>
type Save = Extract<SecurityCommand['action'], { kind: 'checkpoint' }>

function invalid(message: string): never {
  throw new HarnessError(message, 'INVALID_JUDGMENT')
}

function checkpointSources(checkpoint: SecurityCheckpoint) {
  return { observations: checkpoint.observations ?? [], evidenceIds: checkpoint.evidenceIds,
    checkpoint: { id: checkpoint.id, updatedAt: checkpoint.updatedAt } }
}

function staleVersions(active: Judgment[], roots: string[]) {
  const changed = new Map<Judgment['id'], Judgment>()
  if (!roots.length) return changed
  const affected = dependentIds(roots, active.map(row => [row.id, row.dependsOn] as const))
  for (const row of active) if (affected.has(row.id)) changed.set(row.id, { ...row, status: 'stale' })
  return changed
}

/** Retire interpretations of reopened checks and the judgments that depend on them.
 * @param records - committed journal snapshot.
 * @param projectId - project owning the reopened checks.
 * @param checkpointIds - all directions previously saved for those checks.
 * @returns Only the project's active judgments that become stale, keyed by version.
 */
export function staleCheckpointJudgments(records: readonly SecurityRecord[], projectId: string,
  checkpointIds: ReadonlySet<string>): Map<Judgment['id'], Judgment> {
  const active: Judgment[] = []
  const roots: string[] = []
  if (checkpointIds.size) for (const record of records) {
    if (record.kind !== 'judgment' || record.value.engagementId !== projectId || record.value.status !== 'active') continue
    const row = record.value
    active.push(row)
    if (row.checkpoint && checkpointIds.has(row.checkpoint.id)) roots.push(row.id)
  }
  return staleVersions(active, roots)
}

/** Commit explicit corrections and independently cited counterexamples with the checkpoint.
 * @param records - committed project data before this save.
 * @param checkpoint - new checkpoint with its resolved citations.
 * @param action - only newly supplied excerpts can record a contradiction.
 * @returns Changed judgments. A counterexample targets its named claim, never the new checkpoint summary.
 */
export function checkpointJudgments(records: SecurityRecord[], checkpoint: SecurityCheckpoint, action: Save): SecurityRecord[] {
  const changes = action.correction ? correctCheckpoint(records, checkpoint, action.correction) : []
  for (const [index, note] of (action.observations ?? []).entries()) {
    const title = note.contradicts
    if (!title) continue
    const observation = checkpoint.observations?.[index]
    if (!observation) invalid('A contradiction requires a resolved checkpoint quote.')
    const matches = (row: SecurityRecord) => row.kind === 'judgment' && row.value.engagementId === checkpoint.engagementId
      && row.value.status === 'active' && row.value.comparison?.outcome === 'contradicts' && row.value.title === title
      && row.value.observations.some(source => isDeepStrictEqual(source, observation))
    if (records.some(matches) || changes.some(matches)) continue
    changes.push(...reviseJudgments(records, checkpoint.engagementId, { kind: 'judge', title,
      comparison: { criterion: observation.scope, result: observation.quote, outcome: 'contradicts' } },
    { observations: [observation], evidenceIds: [] }))
  }
  return changes
}

function correctCheckpoint(records: SecurityRecord[], checkpoint: SecurityCheckpoint, correction: NonNullable<Save['correction']>): SecurityRecord[] {
  if (!checkpoint.reason.trim() || !checkpoint.summary.trim()) invalid('Supply the conflict in reason and the revised interpretation or uncertainty in summary.')
  let replaces: string
  if ('judgmentId' in correction) replaces = correction.judgmentId
  else {
    const prior = records.find(row => row.kind === 'checkpoint' && row.value.engagementId === checkpoint.engagementId
      && row.value.id === correction.checkpointId)
    if (prior?.kind !== 'checkpoint') invalid('Choose a checkpoint from this project for correction.')
    if (prior.value.updatedAt !== correction.updatedAt) invalid('The checkpoint changed. Read its current summary and updatedAt with security_scope before correcting it.')
    if (!prior.value.summary.trim()) invalid('This checkpoint has no summary to correct. Omit correction or identify the earlier judgment.')
    const matching = records.flatMap(row => row.kind === 'judgment' && row.value.engagementId === checkpoint.engagementId
      && row.value.checkpoint?.id === prior.value.id && row.value.checkpoint.updatedAt === correction.updatedAt
      && row.value.title === prior.value.summary.trim() ? [row.value] : [])
    if (matching.length > 1) invalid('Several judgments cite this summary. Select its judgmentId with security_scope.')
    const existing = matching[0]
    if (existing) replaces = existing.id
    else {
      const original = judgmentSchema.parse({ id: randomUUID(), engagementId: checkpoint.engagementId, title: prior.value.summary,
        status: 'active', dependsOn: [], ...checkpointSources(prior.value) })
      records = [...records, { kind: 'judgment', value: original }]
      replaces = original.id
    }
  }
  return reviseJudgments(records, checkpoint.engagementId, { kind: 'judge', title: checkpoint.summary, replaces,
    reason: checkpoint.reason }, checkpointSources(checkpoint))
}

/** Return all records for one atomic revision. Dependencies bind to specific versions and never follow a replacement.
 * @param records - committed journal snapshot.
 * @param projectId - authorized coordinator project.
 * @param action - proposed assessment, correction or withdrawal.
 * @param sources - checked project references and resolved original excerpts.
 * @returns new interpretation, disposition and affected descendants, without modifying the input.
 */
export function reviseJudgments(records: SecurityRecord[], projectId: string, action: Change,
  sources: Pick<Judgment, 'observations' | 'evidenceIds' | 'checkpoint'>): SecurityRecord[] {
  const existing = new Map<string, Judgment>()
  for (const item of records) {
    if (item.kind !== 'judgment' || item.value.engagementId !== projectId) continue
    existing.set(item.value.id, item.value)
  }
  const target = action.kind === 'judge' ? action.replaces : action.id
  const previous = target ? existing.get(target) : undefined
  if (target && (!previous || (previous.status !== 'active' && previous.status !== 'stale')))
    invalid('Select an active or stale judgment in this project with security_scope.')
  if (target && !action.reason) invalid('Explain why the earlier judgment needs correction.')
  if (!target && action.reason) invalid('Supply a reason only when replacing or withdrawing a judgment.')

  const active = [...existing.values()].filter(row => row.status === 'active')
  const roots: string[] = previous ? [previous.id] : []
  const checkpoint = sources.checkpoint
  // Only an exact claim on the same frozen checkpoint identifies a premise without an explicit replacement ID.
  if (action.kind === 'judge' && action.comparison?.outcome === 'contradicts' && checkpoint) {
    for (const row of active) {
      if (row.checkpoint?.id === checkpoint.id && row.checkpoint.updatedAt === checkpoint.updatedAt
        && row.title === action.title && row.comparison?.outcome !== 'contradicts') roots.push(row.id)
    }
  }
  const affected = staleVersions(active, roots)
  const changes = [...affected.values()].filter(row => row.id !== previous?.id)
  if (action.kind === 'withdraw-judgment') {
    if (previous) changes.unshift({ ...previous, status: 'withdrawn', reason: action.reason })
  } else {
    if (action.comparison && !sources.observations.length && !sources.evidenceIds.length)
      invalid('Cite the observation used for this comparison or omit comparison to record an untested interpretation.')
    const dependsOn = [...new Set(action.dependsOn)].map((id) => {
      const parent = existing.get(id)
      if (!parent || parent.status !== 'active' || affected.has(parent.id) || parent.comparison?.outcome === 'contradicts')
        invalid('Dependencies must remain active in this project and cannot contradict their own claim.')
      return parent.id
    })
    const next = judgmentSchema.parse({ id: randomUUID(), engagementId: projectId, title: action.title, status: 'active',
      dependsOn, ...sources, ...(action.comparison && { comparison: action.comparison }),
      ...(previous && { replaces: previous.id }) })
    if (previous) changes.unshift({ ...previous, status: 'superseded', replacedBy: next.id, reason: action.reason })
    changes.unshift(next)
  }
  return changes.map(value => ({ kind: 'judgment', value }))
}
