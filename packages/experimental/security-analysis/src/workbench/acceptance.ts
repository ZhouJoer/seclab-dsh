/** Atomic registration and acceptance of coordinator deliverables. @module */
import { randomUUID } from 'node:crypto'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { z } from 'zod'
import { engagementSchema, checkSchema, type CheckStep, type Citation, type Engagement, type SecurityDelegation, type SecurityRecord, type WorkbenchView } from './model.ts'
import type { SecurityCommand } from './commands.ts'
import type { SecurityActivityStore } from './activity.ts'
import type { ArtifactStore } from './artifacts.ts'

type Action<K extends string> = Extract<SecurityCommand['action'], { kind: K }>

/** Register a dependency graph in one commit. Input keys are local to the project.
 * @param project - bound project without a previous checklist.
 * @param action - complete list in presentation order.
 * @returns the updated project and one single-asset check per deliverable.
 */
export function createRequirements(project: Engagement, action: Action<'requirements'>): SecurityRecord[] {
  const ids = new Map(action.items.map(row => [row.key, randomUUID()]))
  if (ids.size !== action.items.length || !action.items.some(row => row.required))
    throw new HarnessError('Use unique keys and at least one required deliverable', 'INVALID_REQUIREMENTS')
  const ready = new Set<string>()
  while (ready.size < ids.size) {
    const next = action.items.find(row => !ready.has(row.key) && row.dependsOn.every(key => ready.has(key)))
    if (!next) throw new HarnessError('Unknown or cyclic prerequisites: ' +
      action.items.filter(row => !ready.has(row.key)).map(row => row.key).join(', '), 'INVALID_REQUIREMENTS')
    ready.add(next.key)
  }
  const checks = action.items.map(row => checkSchema.parse({ id: ids.get(row.key), engagementId: project.id,
    assetId: row.assetId, phase: row.phase, title: row.title, criterion: row.criterion,
    dependencies: [...new Set(row.dependsOn)].map(key => ids.get(key)), status: 'planned', evidenceIds: [], attempts: 0, rationale: '' }))
  const items = action.items.map(({ key, required }) => ({ key, required, checkId: ids.get(key) }))
  return [{ kind: 'engagement', value: engagementSchema.parse({ ...project, requirements: { version: 1, items } }) },
    ...checks.map(value => ({ kind: 'check' as const, value }))]
}

/** Check the asset of a same-project observation for a registered item, including during recovery.
 * @param view - records at the current revision.
 * @param project - project that owns the item.
 * @param target - registered asset.
 * @param source - asset of the cited observation.
 * @returns whether the source matches or is a measured file imported directly from the primary workspace.
 */
export function matchesRequirementAsset(view: WorkbenchView, project: Engagement, target: string, source: string): boolean {
  if (target === source) return true
  return project.workspaceMaterials?.assetId === target && view.records.some(row =>
    row.kind === 'asset' && row.value.engagementId === project.id && row.value.id === target &&
    'kind' in row.value && row.value.kind === 'workspace') && view.records.some(record =>
    record.kind === 'asset' && record.value.id === source && record.value.engagementId === project.id &&
    !('kind' in record.value) && record.value.identity === 'measured' && record.value.parentId === target &&
    record.value.inputSource?.kind === 'path')
}

/** Check explicit references against the registered target. Only the project's workspace includes its directly imported files.
 * @param view - authoritative transaction snapshot.
 * @param project - coordinator's project.
 * @param check - registered deliverable.
 * @param ids - saved observations to use for progress or the final result.
 */
export function assertRequirementSources(view: WorkbenchView, project: Engagement, check: CheckStep, ids: readonly string[]): void {
  for (const id of ids) {
    const row = view.records.find(record => record.kind === 'evidence' && record.value.id === id &&
      record.value.engagementId === project.id)
    if (row?.kind !== 'evidence')
      throw new HarnessError('Unknown or foreign project record. Use saved evidenceIds or cite a native call in toolCallIds.', 'UNKNOWN_EVIDENCE')
    const source = row.value.assetId
    if (matchesRequirementAsset(view, project, check.assetId, source)) continue
    throw new HarnessError(`Evidence ${id} belongs to another asset (${source}). Use evidence for ${check.assetId}.`, 'EVIDENCE_ASSET_MISMATCH')
  }
}

/** Reuse unambiguous provider records for explicitly cited coordinator calls. Native citations still require the Session reader.
 * @param view - records visible at commit.
 * @param projectId - current project.
 * @param sessionId - submitting coordinator.
 * @param action - submitted progress or completion references.
 * @returns saved IDs and remaining citations for validation.
 */
export function progressSources(view: WorkbenchView, projectId: string, sessionId: string,
  action: Action<'progress' | 'finish'>): { ids: string[]; citations: Citation[] } {
  const ids = new Set(action.evidenceIds)
  const citations: Citation[] = []
  for (const citation of action.citations ?? []) {
    if (citation.kind !== 'tool' || (citation.sessionId ?? sessionId) !== sessionId) {
      citations.push(citation)
      continue
    }
    const matches = view.records.flatMap(row => row.kind === 'evidence' && row.value.engagementId === projectId &&
      row.value.source.sessionId === sessionId && row.value.source.callId === citation.callId && row.value.source.channel === 'tool' &&
      row.value.provider !== 'session-tool' && row.value.provider !== 'source-citation' ? [row.value.id] : [])
    if (matches.length > 1)
      throw new HarnessError('This call saved multiple observations. Select the relevant evidenceIds instead of its toolCallIds entry.', 'AMBIGUOUS_EVIDENCE')
    if (matches[0]) ids.add(matches[0])
    else citations.push(citation)
  }
  return { ids: [...ids], citations }
}

/** Preserve child-owned evidence references independently of the presence of a final report.
 * @param view - current journal.
 * @param assignment - settled worker.
 * @param reason - terminal condition.
 * @returns read-only references to committed evidence within the assignment.
 */
export function handoff(view: WorkbenchView, assignment: SecurityDelegation,
  reason: NonNullable<SecurityDelegation['handoff']>['reason']): NonNullable<SecurityDelegation['handoff']> {
  const ids = view.records.flatMap(row => row.kind === 'evidence' && row.value.engagementId === assignment.engagementId
    && row.value.assetId === assignment.assetId && row.value.source.sessionId === assignment.child?.childSessionId
    ? [row.value.id] : [])
  return { evidenceIds: ids, total: ids.length, reason }
}

const recorded = z.array(z.object({ type: z.string(), data: z.object({
  name: z.string().optional(), callId: z.string().optional(),
  message: z.object({ isError: z.boolean().optional(), toolCallId: z.string().optional() }).optional(),
}) }))

/** Verify the source and declared scope of the evidence used for acceptance.
 * @param view - committed records after scope checks.
 * @param action - evidence and coverage for a result. A checklist item also requires settled assignments.
 * @param artifacts - digest-verifying storage.
 * @param activity - trusted execution status for recorded shell calls.
 */
export async function validateSupport(view: WorkbenchView, action: {
  checkId: string | undefined
  evidenceIds: readonly string[]
  coverage: string | undefined
}, artifacts: ArtifactStore, activity?: SecurityActivityStore): Promise<void> {
  for (const row of view.records) {
    if (action.checkId && row.kind === 'delegation' && row.value.checkId === action.checkId &&
      (!row.value.disposition || row.value.status === 'pending' || row.value.status === 'running'))
      throw new HarnessError('Settle and review linked assignments before acceptance', 'CHECK_BUSY')
    if (row.kind !== 'evidence' || !action.evidenceIds.includes(row.value.id)) continue
    const evidence = row.value
    const unfinished = evidence.planId && !view.records.some(entry => entry.kind === 'execution' &&
      entry.value.planId === evidence.planId && entry.value.status === 'completed')
    if (unfinished || evidence.failure !== undefined || (evidence.incomplete && !action.coverage))
      throw new HarnessError('Exclude failures and specify coverage for partial evidence: ' + evidence.id, 'INSUFFICIENT_EVIDENCE')
    const bytes = await artifacts.read(evidence.artifact)
    if (evidence.provider === 'session-tool') {
      const events = recorded.parse(JSON.parse(bytes.toString('utf8')))
      const calls = events.filter(event => event.type === 'tool/call')
      const results = events.filter(event => event.type === 'tool/result')
      if (!calls.length || results.some(event => event.data.message?.isError) || calls.some(({ data }) => {
        if (!data.callId || !results.some(result => result.data.message?.toolCallId === data.callId)) return true
        if (data.name === 'job_output') return true
        if (data.name !== 'pwsh' && data.name !== 'bash') return false
        const run = activity?.invocation(evidence.source.sessionId, data.callId)
        return run?.projectId !== evidence.engagementId || run.status !== 'completed' || run.incomplete
      }))
        throw new HarnessError('Use successful structured evidence or a verified artifact read for this check', 'INSUFFICIENT_EVIDENCE')
    }
  }
}

/** Require exactly one supported result for each mandatory item, including report retries.
 * @param view - authoritative transaction snapshot.
 * @param requirements - immutable checklist.
 * @param results - proposed outcome rows.
 * @returns verified evidence to reuse when a result omits redundant IDs.
 */
export function assertCoverage(view: WorkbenchView, requirements: NonNullable<Engagement['requirements']>,
  results: readonly { requirement?: string | undefined; evidenceIds: readonly string[] }[]): Map<string, string[]> {
  const accepted = new Map<string, string[]>()
  const seen = new Set<string>()
  const gaps = new Set(requirements.items.filter(row => row.required).map(row => row.key))
  for (const result of results) {
    const item = requirements.items.find(row => row.key === result.requirement)
    if (!item || seen.has(item.key)) throw new HarnessError('Each result needs a unique declared requirement key', 'INVALID_REQUIREMENT_RESULT')
    seen.add(item.key)
    const check = view.records.find(row => row.kind === 'check' && row.value.id === item.checkId)
    if (check?.kind !== 'check' || check.value.status !== 'completed' ||
      !check.value.evidenceIds.some(id => !result.evidenceIds.length || result.evidenceIds.includes(id))) gaps.add(item.key)
    else {
      accepted.set(item.key, check.value.evidenceIds)
      gaps.delete(item.key)
    }
  }
  if (gaps.size) throw new HarnessError('Missing accepted results or matching evidence: ' + [...gaps].join(', '), 'INCOMPLETE_REQUIREMENTS')
  return accepted
}
