/** Investigation reviews and budget wrap-up across internal continuations of a user's analysis request. @module */
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { EngagementId } from './workbench/model.ts'
import { ProjectReview } from './analysis-review.ts'
import type { ExperienceLibrary } from './experience.ts'
import type { ExperienceUsage } from './experience-usage.ts'
import { measurementReminder, registerMeasurementRecall } from './measurement-recall.ts'
import { differingRows } from './measurement-review.ts'
import { z } from 'zod'
import { createUserMessage, type MessageId, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { WorkbenchConfig } from './index.ts'
import type { SecurityController } from './workbench/controller.ts'
import type { SecurityActivityBrief } from './workbench/activity.ts'
import { JobId } from '@deepseek-ai/dsh-jobs'
import type { AnalysisModuleId } from './analysis-modules.ts'

/** Current exploration permission for a user-requested analysis and its internal continuations. */
export type AnalysisPhase = 'exploring' | 'closing' | 'finalizing'

type BudgetConfig = Pick<WorkbenchConfig, 'analysisTurnTokens' | 'analysisCountCacheReads' | 'analysisReviewSteps'
  | 'analysisReviewFailures' | 'analysisWrapUpSteps' | 'analysisRecallEntries' | 'analysisRecallMinUnitless' | 'analysisRecallTolerance'
  | 'experienceBatchSize'>
interface AnalysisBudget {
  installRecall: (usage: ExperienceUsage) => Promise<void>
  snapshot: (id: SessionId) => SecurityActivityBrief['budget']
  phase: (agent: Agent) => AnalysisPhase
  stalledReviews: (agent: Agent) => number
  prepareDelivery: (agent: Agent, message: UserMessage) => boolean
}
interface TurnBudget {
  used: number
  closing: boolean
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
  experience: ReturnType<ExperienceLibrary['forRequest']>
  experienceProject?: string
  checkMethods?: boolean
  remindedMethods?: boolean
  counterevidence?: boolean
  missedEdit?: { path: string; count: number }
  rejected?: { fingerprint: string; count: number }
  project?: ProjectReview
  /** Undefined until the current step returns its first tool result. */
  batchFailed?: boolean
}

const fileArgument = z.object({ file_path: z.string() })
const invalidInputs = new Set(['INVALID_ARGS', 'INVALID_REQUIREMENTS', 'INVALID_REQUIREMENT_RESULT', 'INVALID_CHECKPOINT', 'INVALID_JUDGMENT',
  'REQUIREMENTS_NEEDED', 'PROGRESS_STALLED', 'INVALID_PROGRESS', 'MISSING_EVIDENCE', 'UNKNOWN_EVIDENCE',
  'EVIDENCE_ASSET_MISMATCH', 'AMBIGUOUS_EVIDENCE'])

function inputFingerprint(name: string, args: unknown): string {
  return createHash('sha256').update(JSON.stringify([name, args])).digest('hex')
}

const cleanupTools = new Set(['job_list', 'job_output', 'job_kill'])
const cleanupArguments = z.object({ job_id: z.string() })
const collectedJob = z.object({ job: z.object({ status: z.enum(['completed', 'killed', 'failed']) }) })
// security_review stays admitted so a reviewer in wrap-up can still persist its verdict.
const closingTools = new Set(['security_scope', 'security_evidence', 'security_help', 'security_review', 'security_command', 'security_checkpoint', 'security_progress', 'security_complete', 'premise_check'])
const closingActions = [
  'checkpoint', 'complete-task', 'report', 'judge', 'withdraw-judgment', 'progress', 'finish', 'delegation-disposition',
] as const
const closingCommand = z.object({ action: z.object({ kind: z.enum(closingActions) }) })
const reviewCommand = z.object({ action: z.object({ kind: z.enum([...closingActions, 'reopen', 'reconcile']) }) })
const closingPremise = z.object({ action: z.enum(['inspect', 'prepare', 'save']) })
const savedPremise = z.object({ status: z.literal('saved') })
const contradictedPremise = z.object({ status: z.literal('contradicted') })
const contradictedJudgment = z.object({ action: z.object({ kind: z.literal('judge'),
  comparison: z.object({ outcome: z.literal('contradicts') }) }) })
const observation = z.object({ evidenceId: z.string(), operation: z.string().optional(),
  incomplete: z.boolean().optional(), status: z.string().optional(), items: z.unknown().optional() })
const batchOperations = z.array(z.object({ operation: z.string() }))
const foregroundShell = z.object({ kind: z.literal('foreground'), exitCode: z.number().nullable(),
  signal: z.string().nullable(), timedOut: z.boolean(), aborted: z.boolean(),
  stdout: z.object({ text: z.string(), truncated: z.boolean() }).optional() })
const readResult = z.object({ truncatedLines: z.array(z.number().int()) })

/** Deliver pending reviews once, including when the latest result crosses the exploration allowance. */
function resultReviews(state: TurnBudget, activeModules: readonly AnalysisModuleId[],
  delivery: ReturnType<ExperienceUsage['delivery']> & { slots: number }): string[] {
  const notices: string[] = []
  if (state.differingRows) {
    const [first, second] = state.differingRows
    notices.push('The same comparison context and input label have different output on stdout lines ' + String(first) + ' and ' + String(second)
      + '. Compare the changed fields and verify that all relevant conditions matched. If comparable, withdraw stability claims for those fields and conclusions that depend on them. Otherwise keep the cause unresolved and isolate one variable. Use explicit group headings or a JSON context field in later measurement output.')
    delete state.differingRows
  }
  if (state.counterevidence) {
    notices.push('A recorded check contradicts a premise. Withdraw dependent conclusions before proceeding. Keep independent results. If an earlier claim was saved, cite the conflict and set replaces on the revised judgment or correction on the new checkpoint.')
    delete state.counterevidence
  }
  const hint = state.experience.take(state.closing, activeModules, delivery)
  if (hint) notices.push(hint)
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

function savedAction(name: string, args: unknown, value: unknown) {
  switch (name) {
    case 'security_progress': return 'progress'
    case 'security_complete': return 'complete-task'
    case 'security_checkpoint': return 'checkpoint'
    case 'security_command': return reviewCommand.safeParse(args).data?.action.kind
    case 'premise_check':
      if (closingPremise.safeParse(args).data?.action === 'save' && savedPremise.safeParse(value).success) return 'checkpoint'
      return
    default: return
  }
}

function allowsClosingCall(name: string, args: unknown): boolean {
  if (!closingTools.has(name)) return false
  if (name === 'premise_check') return closingPremise.safeParse(args).success
  return name !== 'security_command' || closingCommand.safeParse(args).success
}

/** Install per-Session accounting without changing provider usage or billing totals.
 * @param ctx - security plugin context owning the listeners and tool guard.
 * @param config - resolved exploration limit and cache accounting policy.
 * @param getController Current owner of project permissions, journal reads and activity.
 * @param experience Reviewed methods available to this workbench.
 * @returns Phase and delivery controls, with recovery installed after the task and method contexts.
 */
export function installAnalysisBudget(ctx: Context, config: BudgetConfig,
  getController: () => SecurityController | undefined, experience: ExperienceLibrary): AnalysisBudget {
  const roleOf = (id: SessionId) => {
    const binding = getController()?.binding(id)
    return binding?.active === false ? undefined : binding?.role
  }
  const modulesFor = (id: SessionId): readonly AnalysisModuleId[] => getController()?.moduleSelection(id)?.modules ?? []
  const turns = new Map<SessionId, TurnBudget>()
  const toolRestrictions = new Map<Agent, () => void>()
  const hideTools = (agent: Agent): void => {
    if (!toolRestrictions.has(agent)) toolRestrictions.set(agent, agent.ctx.tools.restrict({ allow: [] }))
  }
  const showTools = (agent: Agent): void => {
    toolRestrictions.get(agent)?.()
    toolRestrictions.delete(agent)
  }
  let recallFor: Awaited<ReturnType<typeof registerMeasurementRecall>> | undefined
  let usage: ExperienceUsage | undefined
  function deliveryFor(agent: Agent) {
    const binding = getController()?.binding(agent.id)
    if (!binding || !usage) throw new Error('Experience delivery requires a bound project and registered projection')
    return { slots: config.experienceBatchSize, ...usage.delivery(agent.session, binding.engagementId) }
  }
  function projectFor(agent: Agent) {
    const controller = getController()
    const binding = controller?.binding(agent.id)
    if (!controller || binding?.role !== 'coordinator') return
    const state = stateFor(agent.id)
    if (state.project?.projectId !== binding.engagementId) {
      state.project = new ProjectReview(brandString<EngagementId>(binding.engagementId), agent.id, controller)
    }
    return state.project
  }
  function recoveryMessage(agent: Agent) {
    const project = projectFor(agent)
    if (!project) return
    const recall = recallFor?.(agent, project.projectId)
    if (!recall) return
    const notes = recall.recap === null ? '' : project.read('restore')
    return measurementReminder(recall, notes)
  }
  function closingNotes(agent: Agent, state: TurnBudget): string {
    const review = resultReviews(state, modulesFor(agent.id), deliveryFor(agent)).map(text => '\n' + text).join('')
    const project = projectFor(agent)
    if (!project || recallFor?.(agent, project.projectId)?.recap != null) return review
    return review + project.read('closing')
  }
  function stateFor(id: SessionId): TurnBudget {
    let state = turns.get(id)
    if (!state) {
      state = { used: 0, closing: false, steps: 0, stepsSinceReview: 0, failedBatches: 0, experience: experience.forRequest(),
        collectedJobs: new Set(), cleanupReads: new Set(), cleanupKills: new Set() }
      turns.set(id, state)
    }
    const project = getController()?.binding(id)?.engagementId
    if (project && state.experienceProject !== project) {
      if (state.experienceProject) state.experience = experience.forRequest()
      state.experienceProject = project
      delete state.checkMethods
      delete state.remindedMethods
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
    if (state.saved || state.finalizing || !allowsClosingCall(exec.name, exec.arguments))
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
        const activeModules = modulesFor(exec.agent.id)
        const recovery = shellRecovery(shell.data)
        if (recovery) state.shellFailures = { count: (state.shellFailures?.count ?? 0) + 1,
          recovery, notified: state.shellFailures?.notified ?? false }
        else {
          delete state.shellFailures
          const { stdout } = shell.data
          if (stdout?.truncated) state.experience.observe({ signal: 'incomplete' }, activeModules, exec.callId)
          else if (stdout) {
            if (selectsWindow(exec.arguments)) state.experience.observe({ signal: 'sampled' }, activeModules, exec.callId)
            state.experience.observe({ text: stdout.text }, activeModules, exec.callId)
            if (!state.differingRows) {
              const rows = differingRows(stdout.text)
              if (rows) state.differingRows = rows
            }
          }
        }
      }
    }
    if (exec.agent && !result.isError && roleOf(exec.agent.id) === 'coordinator') {
      const hints = stateFor(exec.agent.id).experience
      const activeModules = modulesFor(exec.agent.id)
      const record = result.value && typeof result.value === 'object' && 'evidenceId' in result.value
        ? observation.safeParse(result.value).data : undefined
      if (record?.incomplete || record?.status === 'incomplete') hints.observe({ signal: 'incomplete' }, activeModules, exec.callId)
      if (record?.operation) {
        const operation = record.operation.slice(record.operation.lastIndexOf('.') + 1)
        hints.observe({ operation }, activeModules, exec.callId)
        if (operation === 'batch') {
          const batch = batchOperations.safeParse(record.items)
          if (batch.success) for (const item of batch.data)
            hints.observe({ operation: item.operation.slice(item.operation.lastIndexOf('.') + 1) }, activeModules, exec.callId)
        }
      } else if (exec.name === 'read') {
        const nativeRead = readResult.safeParse(result.value)
        if (nativeRead.success && nativeRead.data.truncatedLines.length)
          hints.observe({ signal: 'incomplete' }, activeModules, exec.callId)
        for (const block of result.content) if (block.type === 'text') hints.observe({ text: block.text }, activeModules, exec.callId)
      }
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
    if (!exec.agent || !state || result.isError) return
    const action = savedAction(exec.name, exec.arguments, result.value)
    if (exec.name === 'premise_check' || action === 'checkpoint') state.checkMethods = true
    if (!action) return
    if (state.closing) {
      if (action === 'progress' || action === 'finish') state.progressSaved = true
      if (action === 'checkpoint' || action === 'complete-task' || action === 'report') state.saved = true
    } else if (action !== 'report') {
      projectFor(exec.agent)?.changed(action === 'checkpoint' || action === 'progress' ? action : 'update')
    }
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
      const project = projectFor(agent)
      const restoring = !!project && recallFor?.(agent, project.projectId)?.recap != null
      if (turn > 1 && step === 1 && project && !restoring) {
        const handoff = project.read('resume')
        if (handoff) {
          return { ...decision, messages: [...decision.messages, createUserMessage({
            source: { kind: 'plugin:security-analysis-budget' },
            content: [{ type: 'text', text: handoff }],
          })] }
        }
      }
      const review = turns.get(agent.id)
      if (!review || review.batchFailed === undefined || !roleOf(agent.id)) return decision
      review.failedBatches = review.batchFailed ? review.failedBatches + 1 : 0
      delete review.batchFailed
      const scheduled = ++review.stepsSinceReview >= config.analysisReviewSteps
      const notices = resultReviews(review, modulesFor(agent.id), deliveryFor(agent))
      if (review.checkMethods && usage && review.experienceProject) {
        delete review.checkMethods
        const methods = usage.status(agent.session, review.experienceProject)
        const linked = methods.flatMap((row) => {
          const test = row.linked ?? row.candidate
          return test && row.applied === undefined ? [{ key: row.key, assessment: 'r' + String(test.assessment),
            outcome: test.outcome, sourceMatched: !!row.linked }] : []
        })
        if (linked.length) notices.push('Related checks ' + JSON.stringify(linked.slice(0, config.experienceBatchSize))
          + '. Only if you applied a method, use security_help with experience set to its key and assessment set to its result reference.'
          + ' Applying a method does not verify its conclusion.')
        else if (!review.remindedMethods && methods.some(row => !row.linked && row.state !== 'suggested')) {
          review.remindedMethods = true
          notices.push('A method reminder or lookup has no linked check. Keep conclusions within the observed scope. '
            + 'If relying on it, cite the original observation and a later completed check in premise_check submit. '
            + 'Use security_help with experience="?status" to inspect recorded links.')
        }
      }
      const shell = review.shellFailures
      if (shell && !shell.notified && shell.count >= config.analysisReviewFailures) {
        notices.push('Repeated foreground shell failures. ' + shell.recovery)
        shell.notified = true
      }
      if (review.failedBatches === config.analysisReviewFailures) {
        notices.push('Repeated tool failures. Use the returned parameter or status detail. Retry only when the input or blocking condition changes.')
      }
      if (project) {
        const busy = ctx.jobs.list(agent.id).some(job => job.owner === agent.id
          && (job.status === 'running' || job.status === 'stopping'))
        notices.push(...project.afterBatch({ scheduled, busy, restoring,
          repeatedFailure: review.failedBatches >= config.analysisReviewFailures }))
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
              + closingNotes(agent, state) }] })] }
      }
      if (!state.cleanupAdvanced) state.steps++
      state.cleanupAdvanced = false
      const messages = decision.messages.filter(message => message.source.kind !== 'user')
      const changes = closingNotes(agent, state)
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
          + 'You have at most ' + String(config.analysisWrapUpSteps) + ' tool-bearing steps for security_scope, security_evidence or security_help reads, premise_check inspect/prepare/save, security_progress for existing results, security_checkpoint, security_complete, and security_command progress, finish, delegation-disposition, judge, withdraw-judgment or report actions. Record any correction before the final checkpoint. Premise preparation records existing evidence and uncertainty; it does not authorize experiments or consultations and does not save a checkpoint. A premise_check save succeeds only when its receipt says saved. Existing-job cleanup remains available after saving and does not consume these save steps: job_list once, job_output once per owned job, and job_kill for obsolete running jobs. If a job is still relevant and cannot finish within that read, report its id and pending status for handoff. If the objective is already verified, use security_complete to save results; otherwise save unfinished checklist items with security_progress, or use premise_check save or security_checkpoint when there is no checklist. Generate a report only on explicit user request; the Host supplies its revision and operation identity. For security_command, read the latest revision if needed and use a fresh operationId for changed input. A failed save is not a saved checkpoint. After saving a checkpoint, completion or report, or exhaustion of these steps, finish existing-job cleanup and give the final response without further exploration. Only complete a task when its objective is already verified. Tool definitions remain visible, but exploration calls are denied. For a delegated assignment, return only the assigned JSON report with summary, evidenceIds, uncertainty and nextSteps.'
          + closingNotes(agent, state) }],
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
    async installRecall(reader) {
      usage = reader
      recallFor = await registerMeasurementRecall(ctx, config)
      // Recovery follows task and method context, including a retry that skips pre-step.
      ctx.on('agent/pre-step', async ({ agent, signal, step }, next) => {
        const decision = await next()
        if (decision.kind === 'reject' || signal.aborted || (step === 1 && !decision.messages.length)) return decision
        const message = recoveryMessage(agent)
        return message ? { ...decision, messages: [...decision.messages, message] } : decision
      }, { prepend: true })
      ctx.on('agent/request-finish', async ({ agent, signal, reason }, next) => {
        const action = await next()
        if ((reason.kind === 'error' || reason.kind === 'aborted') && action?.kind === 'retry' && !signal.aborted) {
          const message = recoveryMessage(agent)
          if (message) agent.session.append('user/message', message, { surfaceOp: 'append' })
        }
        return action
      }, { prepend: true })
    },
    snapshot(id) {
      const state = turns.get(id)
      if (!state || config.analysisTurnTokens === 0 || roleOf(id) !== 'coordinator') return undefined
      return { used: state.used, limit: config.analysisTurnTokens, countCacheReads: config.analysisCountCacheReads }
    },
    phase(agent: Agent): AnalysisPhase {
      const state = closingState(agent)
      return state?.saved || state?.finalizing ? 'finalizing' : state ? 'closing' : 'exploring'
    },
    stalledReviews(agent: Agent): number {
      const project = turns.get(agent.id)?.project
      if (!project || project.projectId !== getController()?.binding(agent.id)?.engagementId) return 0
      return project.stalledReviews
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
