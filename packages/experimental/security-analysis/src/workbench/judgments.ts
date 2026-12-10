/** Project-local revisions of analyst interpretations and their explicit dependencies. @module */
import { randomUUID } from 'node:crypto'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { SecurityCommand } from './commands.ts'
import { dependentIds } from './dependencies.ts'
import { judgmentSchema, type Judgment, type SecurityRecord } from './model.ts'

type Change = Extract<SecurityCommand['action'], { kind: 'judge' | 'withdraw-judgment' }>

function invalid(message: string): never {
  throw new HarnessError(message, 'INVALID_JUDGMENT')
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
  const affected = previous ? dependentIds([previous.id], active.map(row => [row.id, row.dependsOn] as const)) : new Set<string>()
  const changes: Judgment[] = active.filter(row => row !== previous && affected.has(row.id)).map(row => ({ ...row, status: 'stale' }))
  if (action.kind === 'withdraw-judgment') {
    if (previous) changes.unshift({ ...previous, status: 'withdrawn', reason: action.reason })
  } else {
    if (action.comparison && !sources.observations.length && !sources.evidenceIds.length)
      invalid('Cite the observation used for this comparison or omit comparison to record an untested interpretation.')
    const dependsOn = [...new Set(action.dependsOn)].map((id) => {
      const parent = existing.get(id)
      if (!parent || parent.status !== 'active' || affected.has(id) || parent.comparison?.outcome === 'contradicts')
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
