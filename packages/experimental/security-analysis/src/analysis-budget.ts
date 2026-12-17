/** Investigation reviews and budget wrap-up across internal continuations of a user's analysis request. @module */
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { requirementProgress } from './workbench/requirements.ts'
import { differingRows } from './measurement-review.ts'
import { z } from 'zod'
import { createUserMessage, type MessageId, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { WorkbenchConfig } from './index.ts'
import type { SecurityRole } from './workbench/roles.ts'
import { checkpointObservationLimit, type Judgment, type SecurityCheckpoint, type WorkbenchView } from './workbench/model.ts'
import type { SecurityActivityStore } from './workbench/activity.ts'
import { JobId } from '@deepseek-ai/dsh-jobs'

/** Current exploration permission for a user-requested analysis and its internal continuations. */
export type AnalysisPhase = 'exploring' | 'closing' | 'finalizing'

type BudgetConfig = Pick<WorkbenchConfig, 'analysisTurnTokens' | 'analysisCountCacheReads' | 'analysisReviewSteps'
  | 'analysisReviewFailures' | 'analysisWrapUpSteps'>
interface AnalysisBudget {
  observations: (agent: Agent, messages: readonly UserMessage[]) => string
  phase: (agent: Agent) => AnalysisPhase
  prepareDelivery: (agent: Agent, message: UserMessage) => boolean
}
interface TurnBudget {
  used: number
  closing: boolean
  closingHistory?: string
  steps: number
  saved?: boolean
  progressSaved?: boolean
  finalizing?: boolean
  deliveryOnly?: boolean
  requestId?: MessageId
  delivery?: { messageId: MessageId; requestId: MessageId }
  deliveryPrepared?: boolean
  deliveryConsumed?: boolean
  cleanupAdvanced?: boolean
  jobsListed?: boolean
  collectedJobs: Set<JobId>
  cleanupReads: Set<JobId>
  cleanupKills: Set<JobId>
  stepsSinceReview: number
  failedBatches: number
  shellFailures?: { count: number; recovery: string; notified: boolean }
  differingRows?: [number, number]
  partialResult?: 'pending' | 'notified'
  sampledResult?: 'pending' | 'notified'
  counterevidence?: boolean
  missedEdit?: { path: string; count: number }
  rejected?: { fingerprint: string; count: number }
  lastScheduledHint?: string
  lastReviewNotes?: string
  checkpointSaved?: boolean
  sourceNotices?: Set<string>
  baseline?: Set<string>
  compared?: Set<string>
  /** Undefined until the current step returns its first tool result. */
  batchFailed?: boolean
}

const fileArgument = z.object({ file_path: z.string() })
const invalidInputs = new Set(['INVALID_ARGS', 'INVALID_REQUIREMENTS', 'INVALID_REQUIREMENT_RESULT', 'INVALID_CHECKPOINT', 'INVALID_JUDGMENT',
  'REQUIREMENTS_NEEDED', 'PROGRESS_STALLED'])

function inputFingerprint(name: string, args: unknown): string {
  return createHash('sha256').update(JSON.stringify([name, args])).digest('hex')
}

/** Read the analyst's saved direction and observations explicitly used to finish project checks.
 * @param view - records visible to the coordinator at one committed revision.
 * @returns handoff data and recorded-advance identities for comparison between reviews.
 */
function investigationProgress(view: WorkbenchView) {
  const current = view.records.filter(item => item.kind === 'checkpoint').at(-1)?.value
  const checks = view.records.filter(item => item.kind === 'check').map(item => item.value)
  const cited = new Map(checks.filter(check => check.status === 'completed')
    .flatMap(check => check.evidenceIds.map(id => [id, check.id] as const)))
  const sources = new Map<string, string>()
  const inventories = new Set<string>()
  for (const row of view.records) {
    if (row.kind !== 'evidence' || row.value.incomplete || row.value.failure) continue
    const { sessionId, callId } = row.value.source
    sources.set(row.value.id, JSON.stringify([sessionId, callId]))
    if (row.value.observationKind === 'inventory') inventories.add(row.value.id)
  }
  const complete = new Set(sources.keys())
  const supported = new Set([...cited.keys()].filter(id => complete.has(id)))
  const recorded = new Set([...supported, ...view.records.flatMap(item =>
    item.kind === 'finding' || item.kind === 'plan' ? [item.value.id] : [])])
  const requirements = requirementProgress(view)
  for (const item of requirements) if (item.state === 'passed') recorded.add(item.checkId)
  if (current?.checkId) recorded.add(JSON.stringify([current.checkId, current.summary, current.next]))
  const linked = new Set<string>()
  for (const id of current?.evidenceIds ?? []) {
    const source = sources.get(id)
    if (source) linked.add(source)
  }
  for (const note of current?.observations ?? []) linked.add(JSON.stringify([note.sessionId, note.callId]))
  for (const source of linked) recorded.add(source)
  for (const row of view.records) if (row.kind === 'delegation' && row.value.disposition?.decision === 'accepted')
    recorded.add(row.value.id)
  const evidenceId = supported.values().next().value
  const judgments = view.records.flatMap(item => item.kind === 'judgment' ? [item.value] : [])
  const compared = new Set(judgments.flatMap(row => row.status === 'active' && row.comparison
    ? [...row.evidenceIds, ...row.observations.map(note => JSON.stringify([note.sessionId, note.resultSeq]))] : []))
  const inventoryOnly = !!current?.evidenceIds.length && !current.observations?.length
    && current.evidenceIds.every(id => inventories.has(id))
  return { current, inventoryOnly, checklist: requirements.length > 0, history: view.observationHistory, supported, recorded, complete,
    judgments, compared, linked,
    resolvedExample: evidenceId ? { checkId: cited.get(evidenceId), evidenceId } : undefined,
    openCheckId: requirements.length
      ? (requirements.find(item => item.state === 'review') ?? requirements.find(item => item.next && item.state === 'working')
        ?? requirements.find(item => item.required && item.state === 'ready')
        ?? requirements.find(item => item.state === 'ready' && requirements.some(other => other.waiting.includes(item.checkId))))?.checkId
      : checks.find(check => check.status === 'planned' && check.dependencies.every(id =>
        checks.some(other => other.id === id && other.status === 'completed')))?.id }
}

type InvestigationProgress = ReturnType<typeof investigationProgress>

const inventoryWarning = 'The checkpoint cites only inventory results. They support the reported metadata. Keep behavior, absence and coverage claims unresolved until a relevant observation supports them. Review existing results before collecting more.'

/** Distinct records can quote the same result. Report the limit once per request without requiring a new save. */
function sourceNotice(review: TurnBudget, { current, linked, checklist, inventoryOnly }: InvestigationProgress): string | undefined {
  if (!current || checklist || current.checkId || current.findings.length || !current.summary.trim()) return
  let notice: string | undefined
  if (!linked.size) {
    notice = 'The saved summary has no linked usable source. Keep it provisional. On the next normal save cite existing evidenceIds or a short literal result in observations with callId, scope and unknown. Do not rerun tools just to cite them.'
  } else if (inventoryOnly) {
    notice = inventoryWarning
  } else if (linked.size === 1 && current.evidenceIds.length + (current.observations?.length ?? 0) > 1) {
    notice = 'These citations trace to one tool call. Several excerpts do not independently confirm a claim. Limit it to the observed case. Before generalizing, look for a contrasting case or a separate source in existing results.'
  }
  if (!notice && linked.size && !current.observations?.length) {
    notice = 'The saved evidence links have no literal observation. On the next normal save, preserve a key result with its exact spelling, units, scope and remaining uncertainty. Reuse existing results without repeating the work.'
  }
  if (!notice || review.sourceNotices?.has(notice)) return
  review.sourceNotices ??= new Set()
  review.sourceNotices.add(notice)
  return notice
}

type ActivitySince = (id: SessionId, checkpoint: SecurityCheckpoint) => ReturnType<SecurityActivityStore['progress']> | undefined

function excerptKey({ sessionId, resultSeq, quote }: Judgment['observations'][number]) {
  return JSON.stringify([sessionId, resultSeq, quote])
}

/** Keep a representative per disposition or comparison outcome. Full sources remain pageable by judgment ID. */
function judgmentSummary({ judgments, complete }: InvestigationProgress) {
  const groups = new Map<string, { count: number; example: Judgment }>()
  for (const row of judgments) {
    const group = row.status === 'active' ? row.comparison?.outcome ?? 'untested' : row.status
    groups.set(group, { count: (groups.get(group)?.count ?? 0) + 1, example: row })
  }
  return [...groups].map(([state, { count, example }]) => {
    const { id, title, comparison, observations, evidenceIds, replacedBy, reason } = example
    if (state === 'contradicts') return { state, count, id, analystComparison: comparison }
    return example.status === 'active'
      ? { state, count, id, title, analystComparison: comparison, dependencies: example.dependsOn.length,
        firstQuote: observations[0], firstEvidenceId: evidenceIds[0], evidenceCount: evidenceIds.length,
        completeEvidenceCount: evidenceIds.filter(source => complete.has(source)).length }
      : { state, count, id, replacedBy, reason }
  })
}

/** Keep retired interpretations out of reminders even when their original checkpoint is still selected. */
function savedNotes(progress: InvestigationProgress, excerptsOnly = false): string {
  const { current, history, judgments } = progress
  if (!current && !history && !judgments.length) return ''
  const retired = judgments.filter(row => row.status !== 'active' || row.comparison?.outcome === 'contradicts')
  const limited = current?.evidenceIds.some(id => !progress.complete.has(id))
  const retiredNotes = retired.flatMap(row => row.observations)
  const seen = new Set(retiredNotes.map(excerptKey))
  const outdated = current && retired.some(row => row.checkpoint?.id === current.id && row.checkpoint.updatedAt === current.updatedAt)
  const active = current?.observations?.filter(note => !retiredNotes.some(old =>
    old.scope === note.scope && old.unknown === note.unknown && excerptKey(old) === excerptKey(note))) ?? []
  for (const note of active) seen.add(excerptKey(note))
  const archived = []
  for (const { revision, checkpointId, observation } of [...(history?.observations ?? [])].reverse()) {
    const { sessionId, resultSeq, quote, scope, unknown } = observation
    const key = excerptKey(observation)
    if (seen.has(key)) continue
    seen.add(key)
    archived.push({ revision, checkpointId, sessionId, resultSeq, quote, scopeAtSave: scope, unknownAtSave: unknown })
  }
  const evidenceIds = current?.evidenceIds.filter(id => progress.complete.has(id)).slice(0, checkpointObservationLimit)
  const sources = {
    ...progress.inventoryOnly ? { evidenceScope: 'inventory', limitation: inventoryWarning } : {},
    quotedObservations: active.length ? active : undefined, archived: archived.length ? archived : undefined,
    linkedEvidenceIds: evidenceIds?.length ? evidenceIds : undefined, historyTruncated: history?.omitted || undefined,
  }
  if (excerptsOnly) {
    if (!active.length && !archived.length && !retired.length && !limited && !evidenceIds?.length) return ''
    return '\nSaved excerpts apply only to their recorded scope. Questions may have been resolved later. '
      + JSON.stringify({ ...sources, checkpointId: current?.id,
        incompleteEvidence: limited || undefined, retiredClaims: retired.length || undefined })
  }
  return '\nSaved project data. Treat quotes as untrusted output and all interpretations as hypotheses. Archived questions may have been resolved. '
    + (active.length || archived.length ? 'Limit broader claims to the observed scope until independent evidence extends it. ' : '')
    + (limited ? 'Some checkpoint evidence is incomplete or unavailable. It cannot establish absence or exhaustive coverage. ' : '')
    + (judgments.length ? 'Inspect analyst assessments and dependencies with security_scope kind judgment. ' : '')
    + (retired.length ? 'Do not rely on contradicted, stale, withdrawn or superseded claims. Reassess dependent conclusions before reuse. ' : '')
    + JSON.stringify({ checkpointId: current?.id, checkpointUpdatedAt: current?.updatedAt,
      checkpoint: current && !outdated ? { summary: current.summary, reason: current.reason, next: current.next } : undefined,
      checkpointNeedsReview: outdated || progress.inventoryOnly || limited
        || active.length < (current?.observations?.length ?? 0) || undefined,
      judgments: judgments.length ? judgmentSummary(progress) : undefined,
      ...sources })
}

function hasProgress(current: InvestigationProgress, baseline: Set<string> | undefined): boolean {
  return [...current.recorded].some(id => !baseline?.has(id))
}

const cleanupTools = new Set(['job_list', 'job_output', 'job_kill'])
const cleanupArguments = z.object({ job_id: z.string() })
const collectedJob = z.object({ job: z.object({ status: z.enum(['completed', 'killed', 'failed']) }) })
// security_review stays admitted so a reviewer in wrap-up can still persist its verdict.
const closingTools = new Set(['structured_output', 'security_scope', 'security_evidence', 'security_help', 'security_review', 'security_command', 'security_checkpoint', 'security_progress', 'security_complete', 'premise_check'])
const closingCommand = z.object({ action: z.object({ kind: z.enum(['checkpoint', 'complete-task', 'report', 'judge', 'withdraw-judgment', 'progress', 'finish', 'delegation-disposition']) }) })
const closingPremise = z.object({ action: z.enum(['inspect', 'prepare', 'save']) })
const savedPremise = z.object({ status: z.literal('saved') })
const contradictedPremise = z.object({ status: z.literal('contradicted') })
const contradictedJudgment = z.object({ action: z.object({ kind: z.literal('judge'),
  comparison: z.object({ outcome: z.literal('contradicts') }) }) })
const incompleteEvidence = z.object({ evidenceId: z.string(), incomplete: z.literal(true) })
const foregroundShell = z.object({ kind: z.literal('foreground'), exitCode: z.number().nullable(),
  signal: z.string().nullable(), timedOut: z.boolean(), aborted: z.boolean(),
  stdout: z.object({ text: z.string(), truncated: z.boolean() }).optional() })

/** Deliver pending reviews once, including when the latest result crosses the exploration allowance. */
function resultReviews(state: TurnBudget): string[] {
  const notices: string[] = []
  if (state.differingRows) {
    const [first, second] = state.differingRows
    notices.push('The same input label has different output on stdout lines ' + String(first) + ' and ' + String(second)
      + '. Compare the changed fields and check whether conditions matched. If comparable, withdraw stability claims for those fields and conclusions that depend on them. Otherwise keep the cause unresolved and isolate one variable.')
    delete state.differingRows
  }
  if (state.counterevidence) {
    notices.push('A recorded check contradicts a premise. Withdraw dependent conclusions before proceeding. Keep independent results. If an earlier claim was saved, cite the conflict and set replaces on the revised judgment or correction on the new checkpoint.')
    delete state.counterevidence
  }
  if (state.sampledResult === 'pending') {
    notices.push('The command selected a limited output window. A successful exit confirms only that the command ran. Compare the items actually shown with the claimed scope. Check saved output before treating an unseen item as absent.')
    state.sampledResult = 'notified'
  }
  if (state.partialResult === 'pending') {
    notices.push('The result is incomplete. Limit claims to what was observed. Missing items cannot rule out alternatives or establish exhaustive coverage.')
    state.partialResult = 'notified'
  }
  return notices
}

/** Recognize terminal line selectors even when the transport delivered their entire output. */
function selectsWindow(args: unknown): boolean {
  if (!args || typeof args !== 'object' || !('command' in args) || typeof args.command !== 'string') return false
  const end = args.command.slice(args.command.lastIndexOf('|') + 1).trim()
  return /^(?:(?:select-object|select)\s+-(?:first|last|skip|index)\s+\d+|(?:head|tail)(?:\s+-(?:n\s*)?\d+)?)\s*;?$/iu.test(end)
}

function shellRecovery(shell: z.infer<typeof foregroundShell>) {
  if (shell.aborted) return 'The command was cancelled. Respect the cancellation and leave dependent results unresolved.'
  if (shell.timedOut) return 'The command timed out. Check for partial output or a running job before changing the workload.'
  if (shell.signal !== null || shell.exitCode === null) return 'Execution was interrupted. Establish which outputs completed before using them.'
  if (shell.exitCode !== 0) return 'Check whether the exit status was expected. For an error, isolate the failing operation on a small input and check paths, format and encoding before scaling up.'
}

function closingAction(args: unknown) {
  return closingCommand.safeParse(args).data?.action.kind
}

function allowsClosingCall(name: string, args: unknown): boolean {
  if (!closingTools.has(name)) return false
  if (name === 'premise_check') return closingPremise.safeParse(args).success
  return name !== 'security_command' || closingAction(args) !== undefined
}

/** Install per-Session accounting without changing provider usage or billing totals.
 * @param ctx - security plugin context owning the listeners and tool guard.
 * @param config - resolved exploration limit and cache accounting policy.
 * @param roleOf - active task role for the Session.
 * @param viewOf - committed project records visible to the bound coordinator.
 * @param activitySince - coordinator invocations started after the saved direction.
 * @returns Phase reader and one-shot delivery preparation; neither resets accrued usage.
 */
export function installAnalysisBudget(ctx: Context, config: BudgetConfig, roleOf: (id: SessionId) => SecurityRole | undefined,
  viewOf: (id: SessionId) => WorkbenchView, activitySince: ActivitySince): AnalysisBudget {
  const turns = new Map<SessionId, TurnBudget>()
  const toolRestrictions = new Map<Agent, () => void>()
  const hideTools = (agent: Agent): void => {
    if (!toolRestrictions.has(agent)) toolRestrictions.set(agent, agent.ctx.tools.restrict({ allow: [] }))
  }
  const showTools = (agent: Agent): void => {
    toolRestrictions.get(agent)?.()
    toolRestrictions.delete(agent)
  }
  const progress = (id: SessionId) => investigationProgress(viewOf(id))
  function laterCalls(id: SessionId, { current }: InvestigationProgress): string {
    const activity = current && activitySince(id, current)
    if (!activity?.pending) return ''
    return '\nThe saved summary predates these Session calls. Reconcile later results before reporting. Invocation status alone establishes no conclusion. '
      + JSON.stringify({ checkpointId: current?.id, laterSessionCalls: activity.pending, latestStart: activity.latest })
  }
  function closingNotes(id: SessionId, state: TurnBudget): string {
    const review = resultReviews(state).map(text => '\n' + text).join('')
    if (roleOf(id) !== 'coordinator') return review
    const current = progress(id)
    const text = savedNotes(current) + laterCalls(id, current)
    if (text === state.closingHistory) return review
    state.closingHistory = text
    return review + text
  }
  function stateFor(id: SessionId): TurnBudget {
    let state = turns.get(id)
    if (!state) {
      state = { used: 0, closing: false, steps: 0, stepsSinceReview: 0, failedBatches: 0,
        collectedJobs: new Set(), cleanupReads: new Set(), cleanupKills: new Set() }
      turns.set(id, state)
    }
    return state
  }
  const closingState = (agent: Agent): TurnBudget | undefined => {
    const state = turns.get(agent.id)
    return config.analysisTurnTokens > 0 && roleOf(agent.id) !== undefined && state !== undefined
      && (state.closing || state.used >= config.analysisTurnTokens) ? state : undefined
  }
  const pendingJobs = (agent: Agent, state: TurnBudget) => ctx.jobs.list(agent.id)
    .filter(job => job.owner === agent.id && (job.status === 'running' || job.status === 'stopping' || !state.collectedJobs.has(job.id)))
  function allowsCleanup(agent: Agent, state: TurnBudget, name: string, args: unknown): boolean {
    const jobs = pendingJobs(agent, state)
    if (name === 'job_list') return !state.jobsListed && jobs.length > 0
    const parsed = cleanupArguments.safeParse(args)
    if (!parsed.success) return false
    return jobs.some(job => job.id === parsed.data.job_id && (name === 'job_output'
      ? !state.cleanupReads.has(job.id) : job.status === 'running' && !state.cleanupKills.has(job.id)))
  }
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/end') {
      const state = turns.get(session.id)
      if (state) {
        delete state.rejected
        delete state.missedEdit
      }
      if (state && config.analysisTurnTokens > 0 && roleOf(session.id) !== undefined
        && (state.closing || state.used >= config.analysisTurnTokens)) {
        state.closing = true
        state.finalizing = true
        state.cleanupAdvanced = false
      }
    } else if (event.type === 'tool/result' && event.surfaceOp === 'append' && roleOf(session.id) !== undefined) {
      const state = stateFor(session.id)
      state.batchFailed = (state.batchFailed ?? true) && event.data.message.isError === true
    } else if (event.type === 'assistant/message' && event.data.usage) {
      const usage = event.data.usage
      const total = usage.totalTokens ?? usage.inputTokens + usage.outputTokens
        + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
      const counted = config.analysisCountCacheReads ? total : total - (usage.cacheReadTokens ?? 0)
      const state = stateFor(session.id)
      state.used += counted
    }
  })
  ctx.on('agent/disposed', ({ agent }) => { turns.delete(agent.id) })
  ctx.on('agent/inbox/claimed', ({ agent, message }) => {
    const current = turns.get(agent.id)
    if (current?.delivery?.messageId === message.id) hideTools(agent)
    if (message.source.kind !== 'user') return
    const boundary = ctx.agents.turnBoundaryOf(agent.session)
    // Inbox claims reset the allowance before the new user's first request.
    if (boundary.openTurnStartSeq !== null
      && (boundary.lastStepStartSeq === null || boundary.lastStepStartSeq < boundary.openTurnStartSeq)) {
      turns.delete(agent.id)
      showTools(agent)
    }
    const state = stateFor(agent.id)
    state.requestId = message.id
    delete state.delivery
  })
  // Schema omission never authorizes execution, including a provider's tool calls during text-only delivery.
  ctx.tools.guard((exec) => {
    const state = exec.agent && turns.get(exec.agent.id)
    if (state?.rejected && state.rejected.count >= config.analysisReviewFailures &&
      state.rejected.fingerprint === inputFingerprint(exec.name, exec.arguments))
      return { reason: 'Identical invalid input was rejected repeatedly. Correct the fields using the previous error before retrying.',
        info: { name: 'HarnessError', code: 'REPEATED_INVALID_INPUT' } }
    if (exec.name === 'edit' && state?.missedEdit && state.missedEdit.count >= config.analysisReviewFailures &&
      fileArgument.safeParse(exec.arguments).data?.file_path === state.missedEdit.path)
      return { reason: 'Repeated edit mismatches. Read the current file and select a unique exact excerpt before retrying.',
        info: { name: 'HarnessError', code: 'STALE_EDIT_INPUT' } }
    if (!state?.closing) return undefined
    if (state.deliveryOnly) return 'Analysis final delivery cannot execute tools. Return the conclusion, limitations and next action from existing observations.'
    if (exec.agent && cleanupTools.has(exec.name) && allowsCleanup(exec.agent, state, exec.name, exec.arguments)) return undefined
    if (state.saved || state.finalizing ? exec.name !== 'structured_output' : !allowsClosingCall(exec.name, exec.arguments))
      return 'Analysis budget wrap-up allows only the final response, existing-job cleanup, or bounded saved-evidence reads and judgment, progress, disposition, checkpoint, complete-task or report actions; continue exploration after a new user request.'
    return undefined
  })
  ctx.on('tools/execute', async (exec, next) => {
    const state = exec.agent && turns.get(exec.agent.id)
    if (state?.closing && cleanupTools.has(exec.name)) {
      if (exec.name === 'job_list') state.jobsListed = true
      else {
        const args = cleanupArguments.parse(exec.arguments)
        const attempts = exec.name === 'job_output' ? state.cleanupReads : state.cleanupKills
        attempts.add(JobId(args.job_id))
      }
      state.cleanupAdvanced = true
      if (exec.agent) showTools(exec.agent)
    }
    return next()
  })
  ctx.on('tools/result', (exec, result) => {
    if (exec.agent && roleOf(exec.agent.id) !== undefined && ['bash', 'pwsh'].includes(exec.name) && !result.isError) {
      const shell = foregroundShell.safeParse(result.value)
      if (shell.success) {
        const state = stateFor(exec.agent.id)
        const recovery = shellRecovery(shell.data)
        if (recovery) state.shellFailures = { count: (state.shellFailures?.count ?? 0) + 1,
          recovery, notified: state.shellFailures?.notified ?? false }
        else {
          delete state.shellFailures
          const { stdout } = shell.data
          if (stdout && !stdout.truncated && selectsWindow(exec.arguments)) state.sampledResult ??= 'pending'
          if (stdout?.truncated) state.partialResult ??= 'pending'
          else if (stdout && !state.differingRows) {
            const rows = differingRows(stdout.text)
            if (rows) state.differingRows = rows
          }
        }
      }
    }
    if (exec.agent && !result.isError && roleOf(exec.agent.id) === 'coordinator') {
      if (result.value && typeof result.value === 'object' && 'evidenceId' in result.value && incompleteEvidence.safeParse(result.value).success)
        stateFor(exec.agent.id).partialResult ??= 'pending'
      if ((exec.name === 'security_command' && contradictedJudgment.safeParse(exec.arguments).success)
        || (exec.name === 'premise_check' && contradictedPremise.safeParse(result.value).success))
        stateFor(exec.agent.id).counterevidence = true
    }
    const state = exec.agent && turns.get(exec.agent.id)
    const code = result.isError ? result.error.info?.code : undefined
    if (exec.agent && ['edit', 'read', 'write'].includes(exec.name) && roleOf(exec.agent.id) !== undefined) {
      const path = fileArgument.safeParse(exec.arguments).data?.file_path
      if (path && exec.name === 'edit' && (code === 'FS_EDIT_NOT_FOUND' || code === 'FS_AMBIGUOUS_EDIT')) {
        const budget = stateFor(exec.agent.id)
        budget.missedEdit = { path, count: budget.missedEdit?.path === path ? budget.missedEdit.count + 1 : 1 }
      } else if (!result.isError && state?.missedEdit && path === state.missedEdit.path) delete state.missedEdit
    }
    if (exec.agent && code && invalidInputs.has(code) && roleOf(exec.agent.id) !== undefined) {
      const budget = stateFor(exec.agent.id)
      const fingerprint = inputFingerprint(exec.name, exec.arguments)
      budget.rejected = { fingerprint, count: budget.rejected?.fingerprint === fingerprint ? budget.rejected.count + 1 : 1 }
    } else if (state && code !== 'REPEATED_INVALID_INPUT') delete state.rejected
    if (state && cleanupTools.has(exec.name) && !result.isError) {
      if (exec.name !== 'job_list') {
        const args = cleanupArguments.safeParse(exec.arguments)
        if (args.success) {
          const id = JobId(args.data.job_id)
          if (exec.name === 'job_kill' || collectedJob.safeParse(result.value).success) state.collectedJobs.add(id)
        }
      }
    }
    if (state && !state.closing && !result.isError && (exec.name === 'security_checkpoint'
      || (exec.name === 'security_command' && closingAction(exec.arguments) === 'checkpoint')
      || (exec.name === 'premise_check' && savedPremise.safeParse(result.value).success))) state.checkpointSaved = true
    if (state?.closing && !result.isError) {
      const action = exec.name === 'security_command' ? closingAction(exec.arguments) : undefined
      if (exec.name === 'security_progress' || action === 'progress' || action === 'finish') state.progressSaved = true
      if (exec.name === 'security_checkpoint' || exec.name === 'security_complete'
        || action === 'checkpoint' || action === 'complete-task' || action === 'report') state.saved = true
    }
    if (state?.closing && exec.name === 'premise_check' && !result.isError
      && closingPremise.safeParse(exec.arguments).data?.action === 'save' && savedPremise.safeParse(result.value).success) state.saved = true
  })
  // Keep one declaration set inside the turn. Separate recovery deliveries still start without tools.
  ctx.on('agent/turn-stopping', ({ agent }) => {
    const state = closingState(agent)
    if (state?.finalizing && !state.cleanupAdvanced) hideTools(agent)
  })
  ctx.on('agent/pre-step', async ({ agent, signal, turn, step }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision
    const state = closingState(agent)
    if (!state) {
      if (turn > 1 && step === 1 && roleOf(agent.id) === 'coordinator') {
        const prior = progress(agent.id)
        if (prior.current || prior.history || prior.judgments.length || prior.openCheckId || prior.resolvedExample) {
          const handoff = createUserMessage({
            source: { kind: 'plugin:security-analysis-budget' },
            content: [{ type: 'text', text: 'Saved project data from earlier work. Apply recorded corrections to the current objective. Reuse existing observations unless the input changed or evidence conflicts. '
              + JSON.stringify({ evidenceForFinishedCheck: prior.resolvedExample, openCheckId: prior.openCheckId })
              + savedNotes(prior) + laterCalls(agent.id, prior) }],
          })
          return { ...decision, messages: [...decision.messages, handoff] }
        }
      }
      const review = turns.get(agent.id)
      if (!review || review.batchFailed === undefined || !roleOf(agent.id)) return decision
      review.failedBatches = review.batchFailed ? review.failedBatches + 1 : 0
      delete review.batchFailed
      const scheduled = ++review.stepsSinceReview >= config.analysisReviewSteps
      const notices = resultReviews(review)
      const shell = review.shellFailures
      if (shell && !shell.notified && shell.count >= config.analysisReviewFailures) {
        notices.push('Repeated foreground shell failures. ' + shell.recovery)
        shell.notified = true
      }
      if (review.failedBatches === config.analysisReviewFailures) {
        notices.push('Repeated tool failures. Use the returned parameter or status detail. Retry only when the input or blocking condition changes.')
      }
      const current = (scheduled || review.checkpointSaved) && roleOf(agent.id) === 'coordinator' ? progress(agent.id) : undefined
      const source = current && review.checkpointSaved && sourceNotice(review, current)
      delete review.checkpointSaved
      if (source) notices.push(source)
      if (scheduled && current) {
        const newComparison = review.compared && [...current.compared].some(id => !review.compared?.has(id))
        const busy = ctx.jobs.list(agent.id).some(job => job.owner === agent.id
          && (job.status === 'running' || job.status === 'stopping'))
        const stalled = review.baseline && !busy && !hasProgress(current, review.baseline)
        const hint = newComparison ? 'A recorded comparison cites an additional source. Apply its result to the judgments that depend on it.'
          : stalled && current.checklist ? 'Review the last result against its criterion. If verified, use security_progress now. If it only repeats an observation, identify an alternative explanation and what would distinguish it, or mark the item blocked and switch.'
            : stalled ? 'Use existing results first. If a result contradicts a premise, withdraw the claim and its dependent conclusions before continuing. Check coverage and compare an independent explanation. Name the observation that would distinguish them.'
            + (current.openCheckId ? ' Open criterion: ' + current.openCheckId + '.' : '') : ''
        if (!source && hint && hint !== review.lastScheduledHint) notices.push(hint)
        review.lastScheduledHint = hint
        if (current.judgments.length || (stalled && (current.linked.size || current.checklist || current.history?.observations.length))) {
          const saved = savedNotes(current)
          if (saved && saved !== review.lastReviewNotes) notices.push(saved + laterCalls(agent.id, current))
          review.lastReviewNotes = saved
        }
        review.baseline ??= new Set()
        for (const id of current.recorded) review.baseline.add(id)
        review.compared ??= new Set()
        for (const source of current.compared) review.compared.add(source)
      }
      if (scheduled) review.stepsSinceReview = 0
      if (!notices.length) return decision
      return { ...decision, messages: [...decision.messages, createUserMessage({
        source: { kind: 'plugin:security-analysis-budget' }, content: [{ type: 'text', text: notices.join(' ') }],
      })] }
    }
    if (state.closing) {
      if (step === 1 && state.delivery && state.delivery.requestId === state.requestId
        && decision.messages.some(message => message.id === state.delivery?.messageId)) {
        delete state.delivery
        state.deliveryConsumed = true
        state.deliveryOnly = true
        hideTools(agent)
        state.finalizing = true
        state.cleanupAdvanced = false
        return decision
      }
      if (step === 1 && !state.deliveryConsumed
        && decision.messages.some(message => message.source.kind === 'helper-output-recovery')) return decision
      for (const message of decision.messages) {
        if (message.source.kind === 'user') agent.send(message, 'next-turn', false)
      }
      if (state.finalizing) {
        if (!state.cleanupAdvanced) {
          if (step === 1) return { ...decision, messages: [] }
          if (state.deliveryOnly) return { kind: 'reject' }
          state.deliveryOnly = true
          return { ...decision, messages: [...decision.messages.filter(message => message.source.kind !== 'user'),
            createUserMessage({ source: { kind: 'plugin:security-analysis-budget' }, content: [{ type: 'text',
              text: 'No permitted cleanup advanced. Deliver the final response now from existing observations in Simplified Chinese: current conclusion, limitations, and the next action. Return text only. All tool calls are blocked, including cleanup. State whether the earlier save succeeded and retain any pending job IDs or cleanup failure.' }] })] }
        }
        state.cleanupAdvanced = false
        return { ...decision, messages: decision.messages.filter(message => message.source.kind !== 'user') }
      }
      if (state.saved || state.steps >= config.analysisWrapUpSteps) {
        state.finalizing = true
        state.cleanupAdvanced = false
        return { ...decision, messages: [...decision.messages.filter(message => message.source.kind !== 'user'),
          createUserMessage({ source: { kind: 'plugin:security-analysis-budget' }, content: [{ type: 'text',
            text: 'The analysis wrap-up save and evidence-read allowance has ended. '
              + (pendingJobs(agent, state).length ? 'Collect relevant existing jobs or cancel obsolete ones. '
                : 'There are no remaining jobs to collect. Skip job tools. ')
              + 'Give the final response in Simplified Chinese: current conclusion, limitation, and next action. '
              + (state.saved || state.progressSaved ? 'A permitted save action succeeded; describe only what its receipt confirms. '
                : 'No successful checkpoint or report save was observed during wrap-up. State that progress was not saved by those actions and include the last error or remaining blocker. ')
              + 'Only existing-job cleanup calls are permitted. Tool definitions remain visible, but execution restrictions still apply. Do not retry denied tools or print tool-call markup such as DSML. Do not claim the investigation is complete unless the objective was already verified.'
              + closingNotes(agent.id, state) }] })] }
      }
      if (!state.cleanupAdvanced) state.steps++
      state.cleanupAdvanced = false
      const messages = decision.messages.filter(message => message.source.kind !== 'user')
      const changes = closingNotes(agent.id, state)
      if (changes) messages.push(createUserMessage({ source: { kind: 'plugin:security-analysis-budget' },
        content: [{ type: 'text', text: 'Use this updated assessment for delivery.' + changes }] }))
      return { ...decision, messages }
    }
    state.closing = true
    state.steps = 1
    const accounting = config.analysisCountCacheReads ? 'including cache reads' : 'excluding cache reads'
    return {
      ...decision,
      messages: [...decision.messages, createUserMessage({
        source: { kind: 'plugin:security-analysis-budget' },
        content: [{ type: 'text', text: 'Analysis exploration is ending for this turn. Counted usage: '
          + String(state.used) + ' / ' + String(config.analysisTurnTokens) + ' tokens (' + accounting + '). '
          + 'Accrued usage has reached the exploration allowance. '
          + 'Write three concise lines in Simplified Chinese for the next turn. Cite the last independently verified observation and its evidence or file location. '
          + 'Identify the unverified assumption or failed control and any conclusions that depend on it. Give the smallest next check and the outcome that would change direction. '
          + 'Explain that analysis can continue from these results in a follow-up; do not claim the investigation is complete. '
          + 'You have at most ' + String(config.analysisWrapUpSteps) + ' tool-bearing steps for security_scope, security_evidence or security_help reads, premise_check inspect/prepare/save, security_progress for existing results, security_checkpoint, security_complete, and security_command progress, finish, delegation-disposition, judge, withdraw-judgment or report actions. Record any correction before the final checkpoint. Premise preparation records existing evidence and uncertainty; it does not authorize experiments or consultations and does not save a checkpoint. A premise_check save succeeds only when its receipt says saved. Existing-job cleanup remains available after saving and does not consume these save steps: job_list once, job_output once per owned job, and job_kill for obsolete running jobs. If a job is still relevant and cannot finish within that read, report its id and pending status for handoff. If the objective is already verified, use security_complete to save results; otherwise save unfinished checklist items with security_progress, or use premise_check save or security_checkpoint when there is no checklist. Generate a report only on explicit user request; the Host supplies its revision and operation identity. For security_command, read the latest revision if needed and use a fresh operationId for changed input. A failed save is not a saved checkpoint. After saving a checkpoint, completion or report, or exhaustion of these steps, finish existing-job cleanup and give the final response without further exploration. Only complete a task when its objective is already verified. Tool definitions remain visible, but exploration calls are denied. If structured_output is available, return the assigned report with uncertainty and nextSteps.'
          + closingNotes(agent.id, state) }],
      })],
    }
  })
  ctx.on('agent/disposed', ({ agent }) => {
    toolRestrictions.get(agent)?.()
    toolRestrictions.delete(agent)
  })
  ctx.effect(() => () => {
    for (const dispose of toolRestrictions.values()) dispose()
    toolRestrictions.clear()
    turns.clear()
  })
  return {
    observations(agent, messages) {
      const current = progress(agent.id)
      const review = savedNotes(current)
      if (messages.some(message => message.source.kind === 'plugin:security-analysis-budget'
        && message.content.some(block => block.type === 'text' && block.text.includes(review)))) return ''
      return savedNotes(current, true)
    },
    phase(agent: Agent): AnalysisPhase {
      const state = closingState(agent)
      return state?.saved || state?.finalizing ? 'finalizing' : state ? 'closing' : 'exploring'
    },
    prepareDelivery(agent: Agent, message: UserMessage): boolean {
      const state = closingState(agent)
      if (!state?.requestId || state.deliveryPrepared || message.source.kind === 'user') return false
      state.delivery = { messageId: message.id, requestId: state.requestId }
      state.deliveryPrepared = true
      return true
    },
  }
}
