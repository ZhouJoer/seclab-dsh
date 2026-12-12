/**
 * Derive coordinator and sidebar progress from the same committed project records.
 * @module
 */
import type { Engagement, WorkbenchView } from './model.ts'

type RequirementProgress = NonNullable<Engagement['requirements']>['items'][number] & {
  title: string
  state: 'passed' | 'waiting' | 'working' | 'blocked' | 'review' | 'ready'
  waiting: string[]
  rationale: string
  next?: string
  criterion: string
}

/** Resolve linked checks without treating work in progress as an accepted result.
 * @param view - records visible to this session.
 * @returns declared deliverables in original order, with outstanding prerequisites.
 */
export function requirementProgress(view: WorkbenchView): RequirementProgress[] {
  const items = view.records.find(row => row.kind === 'engagement')?.value.requirements?.items
  if (!items) return []
  const checks = new Map(view.records.flatMap(row => row.kind === 'check' ? [[String(row.value.id), row.value] as const] : []))
  const assignments = view.records.flatMap(row => row.kind === 'delegation' ? [row.value] : [])
  return items.flatMap((item) => {
    const check = checks.get(item.checkId)
    if (!check) return []
    const waiting = check.dependencies.filter(id => checks.get(id)?.status !== 'completed')
    const linked = assignments.filter(row => row.checkId === check.id)
    const active = linked.some(row => row.status === 'pending' || row.status === 'running')
    const review = linked.some(row => !row.disposition || row.disposition.decision === 'accepted')
    const state: RequirementProgress['state'] = check.status === 'completed' ? 'passed' : waiting.length ? 'waiting'
      : active || check.status === 'running' ? 'working' : check.status !== 'planned' ? 'blocked'
        : review ? 'review' : check.progress?.blocked ? 'blocked' : check.progress ? 'working'
          : check.evidenceIds.length ? 'review' : 'ready'
    return [{ ...item, title: check.title, state, waiting, criterion: check.criterion,
      rationale: check.progress?.summary ?? check.rationale, ...(check.progress && { next: check.progress.next }) }]
  })
}
