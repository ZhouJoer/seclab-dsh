/** Structured mining progress and deterministic process-document projections. @module */
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import type { CheckStep, WorkbenchView } from './workbench/model.ts'

/** Appended to a mining task's continuation and compaction-recovery deliveries. */
export const MINING_PROCESS_REMINDER = 'This mining task keeps authoritative progress as structured workbench checks and projects it to analysisDirectory/process/. Before further reading, use security_mining_process to record the current stage, analyzer result or queue result; do not edit projected process Markdown by hand. Derive queue state, completion counts and checkpoint coverage only from the structured process state, never from conversation estimates.'

const text = z.string().trim().min(1)
const evidenceIds = z.array(text).max(20).default([])
const miningBase = { version: z.literal(1), parentCheckId: text }
const miningLanguageFamilySchema = z.enum(['c-cpp', 'jvm', 'javascript', 'go', 'python', 'other'])

/** Versioned mining-specific facts attached to ordinary checks. */
export const miningCheckMetadataSchema = z.discriminatedUnion('kind', [
  z.object({ version: z.literal(1), kind: z.literal('stage'),
    stage: z.enum(['environment', 'queue', 'triage', 'validation']),
    document: z.enum(['environment.md', 'queue.md', 'triage.md', 'validation.md']),
    languageFamilies: z.array(miningLanguageFamilySchema).max(20).default([]),
    summary: z.string().max(2000).optional(), blocker: z.string().max(1000).optional() }).strict(),
  z.object({ ...miningBase, kind: z.literal('analyzer'), tool: text.max(64),
    configuration: z.string().max(2000), evidenceIds,
    issue: z.string().max(2000).optional(), unavailableReason: z.string().max(1000).optional() }).strict(),
  z.object({ ...miningBase, kind: z.literal('queue-item'), key: text.max(128),
    category: z.enum(['general', 'public-api-boundary']), entryPoint: text.max(600),
    untrustedInput: text.max(600), sensitiveOperation: text.max(600), exposure: text.max(300),
    complexity: text.max(300), source: text.max(600), rankReason: text.max(600),
    weaknessClasses: z.array(text.max(100)).min(1).max(20),
    codeAndCallers: z.string().max(2000).optional(), analyzerEvidenceIds: evidenceIds,
    analyzerUnavailableReason: z.string().max(1000).optional(), searchScope: z.string().max(1500).optional(),
    conclusion: z.string().max(2000).optional(), finalStatus: z.enum(['completed', 'blocked', 'skipped']).optional() }).strict(),
  z.object({ ...miningBase, kind: z.literal('variant'), name: text.max(128), buildTag: text.max(64),
    sourceAssetId: text, planIds: z.array(text).max(20).default([]), evidenceIds,
    conclusion: z.string().max(2000).optional() }).strict(),
])
/** Versioned mining-specific facts attached to ordinary checks. */
export type MiningCheckMetadata = z.infer<typeof miningCheckMetadataSchema>

/** Model request accepted by the specialized mining-process tool. */
export const miningProcessActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('stage-note'), checkId: text, summary: text.max(2000),
    blocker: z.string().max(1000).optional(),
    languageFamilies: z.array(miningLanguageFamilySchema).min(1).max(20).optional() }).strict(),
  z.object({ kind: z.literal('register-analyzer'), checkId: text, tool: text.max(64),
    configuration: text.max(2000) }).strict(),
  z.object({ kind: z.literal('record-analyzer'), checkId: text,
    outcome: z.enum(['usable', 'configuration-error', 'unavailable']), evidenceId: text.optional(),
    detail: text.max(2000) }).strict(),
  z.object({ kind: z.literal('register-queue'), checkId: text, items: z.array(z.object({
    key: text.max(128), category: z.enum(['general', 'public-api-boundary']).default('general'),
    entryPoint: text.max(600), untrustedInput: text.max(600), sensitiveOperation: text.max(600),
    exposure: text.max(300), complexity: text.max(300), source: text.max(600), rankReason: text.max(600),
    weaknessClasses: z.array(text.max(100)).min(1).max(20),
  }).strict()).min(1).max(100) }).strict(),
  z.object({ kind: z.literal('record-queue'), checkId: text, codeAndCallers: text.max(2000),
    analyzerEvidenceIds: z.array(text).max(20).default([]), analyzerUnavailableReason: z.string().max(1000).optional(),
    searchScope: text.max(1500), conclusion: text.max(2000),
    status: z.enum(['completed', 'blocked', 'skipped']) }).strict(),
  z.object({ kind: z.literal('register-variant'), checkId: text, name: text.max(128),
    sourceAssetId: text, buildTag: text.max(64) }).strict(),
  z.object({ kind: z.literal('record-variant'), checkId: text, planIds: z.array(text).min(1).max(20),
    evidenceIds: z.array(text).min(1).max(20), conclusion: text.max(2000) }).strict(),
])
/** Model request accepted by the specialized mining-process tool. */
export type MiningProcessAction = z.infer<typeof miningProcessActionSchema>

function miningChecks(view: WorkbenchView, engagementId: string): CheckStep[] {
  return view.records.flatMap(record => record.kind === 'check' && record.value.engagementId === engagementId
    && record.value.mining ? [record.value] : [])
}

function cell(value: string | undefined): string {
  return (value ?? '').replaceAll('|', '\\|').replaceAll(/\r?\n/gu, ' ')
}

function stage(checks: readonly CheckStep[], name: Extract<MiningCheckMetadata, { kind: 'stage' }>['stage']): CheckStep | undefined {
  return checks.find(check => check.mining?.kind === 'stage' && check.mining.stage === name)
}

function heading(title: string, check: CheckStep | undefined): string[] {
  return [`# ${title}`, '', `Status: ${check?.status ?? 'not started'}`, '',
    ...(check?.mining?.kind === 'stage' && check.mining.summary ? [check.mining.summary, ''] : []),
    ...(check?.mining?.kind === 'stage' && check.mining.blocker ? [`Blocker: ${check.mining.blocker}`, ''] : [])]
}

function analyzerStatus(check: CheckStep): string {
  if (check.mining?.kind !== 'analyzer') return check.status
  if (check.mining.issue) return 'configuration-error'
  if (check.mining.unavailableReason) return 'unavailable'
  return check.status
}

/** Render all process documents from the durable mining checks.
 * @param view - project view containing stage and child checks.
 * @param engagementId - task owning the process.
 * @returns fixed filenames and complete Markdown content.
 */
export function renderMiningProcessDocuments(view: WorkbenchView, engagementId: string): Record<string, string> {
  const checks = miningChecks(view, engagementId)
  const analyzers = checks.filter(check => check.mining?.kind === 'analyzer')
  const queue = checks.filter(check => check.mining?.kind === 'queue-item')
  const variants = checks.filter(check => check.mining?.kind === 'variant')
  const environmentStage = stage(checks, 'environment')
  const environment = heading('Mining environment', environmentStage)
  if (environmentStage?.mining?.kind === 'stage')
    environment.push(`Language families: ${environmentStage.mining.languageFamilies.join(', ') || 'not recorded'}`, '')
  environment.push('| Analyzer | Configuration | Evidence | Availability | Status |', '| --- | --- | --- | --- | --- |')
  for (const check of analyzers) if (check.mining?.kind === 'analyzer') environment.push(
    `| ${cell(check.mining.tool)} | ${cell(check.mining.configuration)} | ${cell(check.mining.evidenceIds.join(', '))} | ${cell(check.mining.unavailableReason ?? check.mining.issue ?? 'available')} | ${analyzerStatus(check)} |`)
  const queueDocument = heading('Ranked audit queue', stage(checks, 'queue'))
  queueDocument.push('| Key | Category | Entry point | Untrusted input | Sensitive operation | Exposure | Complexity | Source | Rank reason | Weakness classes | Status |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const check of queue) if (check.mining?.kind === 'queue-item') queueDocument.push(
    `| ${cell(check.mining.key)} | ${check.mining.category} | ${cell(check.mining.entryPoint)} | ${cell(check.mining.untrustedInput)} | ${cell(check.mining.sensitiveOperation)} | ${cell(check.mining.exposure)} | ${cell(check.mining.complexity)} | ${cell(check.mining.source)} | ${cell(check.mining.rankReason)} | ${cell(check.mining.weaknessClasses.join(', '))} | ${check.mining.finalStatus ?? check.status} |`)
  const triage = heading('Queue triage', stage(checks, 'triage'))
  triage.push('| Key | Code and callers | Analyzer evidence or unavailable reason | Search scope | Conclusion | Final status |',
    '| --- | --- | --- | --- | --- | --- |')
  for (const check of queue) if (check.mining?.kind === 'queue-item') triage.push(
    `| ${cell(check.mining.key)} | ${cell(check.mining.codeAndCallers)} | ${cell(check.mining.analyzerEvidenceIds.join(', ') || check.mining.analyzerUnavailableReason)} | ${cell(check.mining.searchScope)} | ${cell(check.mining.conclusion)} | ${check.mining.finalStatus ?? 'pending'} |`)
  const validation = heading('Validation', stage(checks, 'validation'))
  validation.push('| Variant | Build tag | Source asset | Plans | Evidence | Conclusion | Status |',
    '| --- | --- | --- | --- | --- | --- | --- |')
  for (const check of variants) if (check.mining?.kind === 'variant') validation.push(
    `| ${cell(check.mining.name)} | ${cell(check.mining.buildTag)} | ${cell(check.mining.sourceAssetId)} | ${cell(check.mining.planIds.join(', '))} | ${cell(check.mining.evidenceIds.join(', '))} | ${cell(check.mining.conclusion)} | ${check.status} |`)
  return { 'environment.md': environment.join('\n') + '\n', 'queue.md': queueDocument.join('\n') + '\n',
    'triage.md': triage.join('\n') + '\n', 'validation.md': validation.join('\n') + '\n' }
}

/** Atomically refresh process Markdown from the durable workbench state.
 * @param directory - Session-specific analysis directory.
 * @param view - current project view.
 * @param engagementId - task owning the process.
 */
export async function writeMiningProcessDocuments(directory: string, view: WorkbenchView, engagementId: string): Promise<void> {
  const documents = renderMiningProcessDocuments(view, engagementId)
  await Promise.all(Object.entries(documents).map(async ([name, markdown]) => {
    await writeFileAtomic(join(directory, 'process', name), markdown, { mode: 0o600, dirMode: 0o700 })
  }))
}
