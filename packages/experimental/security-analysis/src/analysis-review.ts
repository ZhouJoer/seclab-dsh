/** Project reviews for one coordinator turn. The budget owns turn boundaries and tool limits. @module */
import type { SessionId } from '@deepseek-ai/dsh-session'
import { investigationProgress, type InvestigationProgress } from './investigation-progress.ts'
import { MINING_PROCESS_REMINDER } from './mining-process.ts'
import { inventoryWarning, ResearchNotebook } from './research-notebook.ts'
import type { SecurityController } from './workbench/controller.ts'
import type { EngagementId } from './workbench/model.ts'
import { LEGACY_MINING_MODULE_ID } from './analysis-modules.ts'

/** Distinct records can quote the same result. Report the limit once per request without requiring a new save. */
function sourceNotice({ current, linked, checklist, inventoryOnly }: InvestigationProgress): string | undefined {
  if (!current || checklist || current.checkId || current.findings.length || !current.summary.trim()) return
  if (!linked.size) return 'The saved summary has no linked usable source. Keep it provisional. On the next normal save cite existing evidenceIds or a short literal result in observations with callId, scope and unknown. Do not rerun tools just to cite them.'
  if (inventoryOnly) return inventoryWarning
  if (linked.size === 1 && current.evidenceIds.length + (current.observations?.length ?? 0) > 1) {
    return 'These citations trace to one tool call. Several excerpts do not independently confirm a claim. Limit it to the observed case. Before generalizing, look for a contrasting case or a separate source in existing results.'
  }
}

const reviewEvidence = 'Use existing results first. If a result contradicts a premise, withdraw the claim and its dependent conclusions before continuing. Check coverage and compare an independent explanation. Name the observation that would distinguish them.'

function reviewHint(current: InvestigationProgress, comparison: boolean, stalled: boolean) {
  if (comparison) return 'A recorded comparison cites an additional source. Apply its result to the judgments that depend on it.'
  if (!stalled) return ''
  const checkpoint = current.current
  if (current.checklist && current.openState === 'working' && checkpoint && checkpoint.checkId === current.openCheckId &&
    !checkpoint.evidenceIds.length)
    return 'This item has no cited evidence. In the next security_progress update, cite existing evidenceIds or a committed toolCallIds entry. Rewording the summary does not advance the item. If blocked, explain what is missing and continue only with independent work.'
  if (current.checklist) return 'Review the last result against its criterion. If verified, use security_progress now. If it only repeats an observation, identify an alternative explanation and what would distinguish it, or mark the item blocked and switch.'
  return reviewEvidence + (current.openCheckId ? ' Open criterion: ' + current.openCheckId + '.' : '')
}

function recordNew(seen: Set<string>, items: Set<string>) {
  const before = seen.size
  for (const id of items) seen.add(id)
  return seen.size > before
}

/** Own the notebook and review history for one project within one user request. */
export class ProjectReview {
  private readonly notebook = new ResearchNotebook()
  private readonly notices = new Set<string>()
  private readonly recorded = new Set<string>()
  private readonly compared = new Set<string>()
  private lastHint: string | undefined
  private deferredHint: string | undefined
  private reviewed = false
  private stalled = 0
  private pending?: 'checkpoint' | 'progress' | 'update'
  private lastActivity?: string

  constructor(readonly projectId: EngagementId, private readonly id: SessionId,
    private readonly controller: Pick<SecurityController, 'view' | 'activity'>) {}

  /** Scheduled idle reviews since recorded progress on an unfinished objective. */
  get stalledReviews(): number { return this.stalled }

  /** Schedule at most one review for the batch, retaining a checkpoint's citation check.
   * @param kind A checkpoint, checklist save or another recorded notebook change.
   */
  changed(kind: 'checkpoint' | 'progress' | 'update'): void {
    if (kind === 'checkpoint') this.pending = kind
    else if (kind === 'progress' && this.stalled && this.pending !== 'checkpoint') this.pending = kind
    else if (this.notebook.published) this.pending ??= kind
  }

  private laterCalls({ current }: InvestigationProgress) {
    if (!current) return ''
    const activity = this.controller.activity?.progress(current.engagementId, this.id, current)
    if (!activity?.pending) return ''
    return '\nThe saved summary predates these Session calls. Reconcile later results before reporting. Invocation status alone establishes no conclusion. '
      + JSON.stringify({ checkpointId: current.id, laterSessionCalls: activity.pending, latestStart: activity.latest })
  }

  /** Routine checkpoint saves already have a receipt in the conversation. */
  private assessment(current: InvestigationProgress) {
    if (!current.checks.length && !current.judgments.length && !current.savedOutcome) return ''
    return this.notebook.read(current)
  }

  /** Restore a notebook on continuation or compaction. During wrap-up, report changes and later calls once.
   * @param mode The event that caused the reading.
   * @returns Current notes and any later Session activity.
   */
  read(mode: 'resume' | 'restore' | 'closing'): string {
    const view = this.controller.view(this.id)
    const current = investigationProgress(view)
    const reading = mode === 'restore' ? 'restore' : 'update'
    const notes = mode === 'closing' ? this.assessment(current) : this.notebook.read(current, reading)
    const activity = this.laterCalls(current)
    const include = mode === 'restore' || activity !== this.lastActivity
    this.lastActivity = activity
    const text = notes + (include ? activity : '')
    if (mode === 'closing') return text
    const project = view.records.find(row => row.kind === 'engagement')?.value
    const reminder = project?.moduleSelection?.modules.includes(LEGACY_MINING_MODULE_ID) ? MINING_PROCESS_REMINDER : ''
    const intro = mode === 'resume' && notes
      ? 'Saved project data from earlier work. Apply recorded corrections to the current objective. Reuse existing observations unless the input changed or evidence conflicts. '
      : ''
    return [reminder, intro + text].filter(Boolean).join(' ')
  }

  /** Combine one batch's source and progress notices without repeating restored notes.
   * @param batch Review interval, repeated failures, active jobs and notebook recovery for this request.
   * @returns Ordered reminders to include in the ordinary model request.
   */
  afterBatch(batch: { scheduled: boolean; busy: boolean; restoring: boolean; repeatedFailure?: boolean }): string[] {
    const { scheduled, busy, restoring } = batch
    if (!scheduled && !this.pending && !this.deferredHint) return []
    const view = this.controller.view(this.id)
    const current = investigationProgress(view)
    const notices: string[] = []
    const source = this.pending === 'checkpoint' && sourceNotice(current)
    const pendingObjective = !!((current.openCheckId || current.current) && !current.readyToSubmit && !current.savedOutcome)
    const unseenRecorded = [...current.recorded].some(id => !this.recorded.has(id))
    const unseenComparison = [...current.compared].some(id => !this.compared.has(id))
    if (this.pending && (!pendingObjective || unseenRecorded || unseenComparison)) {
      this.stalled = 0
      this.lastHint = undefined
      this.deferredHint = undefined
    }
    delete this.pending
    const firstNotice = (text: string) => {
      if (this.notices.has(text)) return
      this.notices.add(text)
      notices.push(text)
    }
    if (source) firstNotice(source)
    if (!pendingObjective) this.deferredHint = undefined
    if (!scheduled && this.deferredHint && !notices.length && !busy && !restoring) {
      notices.push(this.deferredHint)
      this.lastHint = this.deferredHint
      this.deferredHint = undefined
    }
    if (scheduled) {
      const initial = !this.reviewed
      const comparison = recordNew(this.compared, current.compared)
      const advanced = recordNew(this.recorded, current.recorded)
      const idle = !initial && !busy && !restoring && !advanced && !comparison
      const idleStalled = idle && pendingObjective
      if (!pendingObjective || advanced || comparison) this.stalled = 0
      else if (idleStalled) this.stalled++
      if (idle && batch.repeatedFailure && !current.current && !current.checklist && !current.openCheckId && !current.savedOutcome)
        firstNotice(reviewEvidence)
      const hint = reviewHint(current, !initial && comparison, idleStalled)
      if (hint && hint !== this.lastHint) {
        if (!notices.length) {
          notices.push(hint)
          this.lastHint = hint
          this.deferredHint = undefined
        } else this.deferredHint = hint
      } else if (!hint && (!pendingObjective || advanced || comparison)) {
        this.deferredHint = undefined
      }
      this.reviewed = true
      const project = view.records.find(row => row.kind === 'engagement')?.value
      if (project?.moduleSelection?.modules.includes(LEGACY_MINING_MODULE_ID)) notices.unshift(MINING_PROCESS_REMINDER)
    }
    if (!restoring && (scheduled || this.notebook.published)) {
      const notes = this.assessment(current)
      if (notes) notices.push(notes)
    }
    return notices
  }
}
