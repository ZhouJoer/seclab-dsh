/** Project reviews for one coordinator turn. The budget owns turn boundaries and tool limits. @module */
import type { SessionId } from '@deepseek-ai/dsh-session'
import { investigationProgress, type InvestigationProgress } from './investigation-progress.ts'
import { MINING_PROCESS_REMINDER } from './mining-process.ts'
import { inventoryWarning, ResearchNotebook } from './research-notebook.ts'
import type { SecurityController } from './workbench/controller.ts'
import type { EngagementId } from './workbench/model.ts'

/** Distinct records can quote the same result. Report the limit once per request without requiring a new save. */
function sourceNotice({ current, linked, checklist, inventoryOnly }: InvestigationProgress): string | undefined {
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
  return notice
}

function reviewHint(current: InvestigationProgress, comparison: boolean, stalled: boolean) {
  if (comparison) return 'A recorded comparison cites an additional source. Apply its result to the judgments that depend on it.'
  if (!stalled) return ''
  if (current.checklist) return 'Review the last result against its criterion. If verified, use security_progress now. If it only repeats an observation, identify an alternative explanation and what would distinguish it, or mark the item blocked and switch.'
  return 'Use existing results first. If a result contradicts a premise, withdraw the claim and its dependent conclusions before continuing. Check coverage and compare an independent explanation. Name the observation that would distinguish them.'
    + (current.openCheckId ? ' Open criterion: ' + current.openCheckId + '.' : '')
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
  private lastHint?: string
  private pending?: 'checkpoint' | 'update'
  private closingActivity?: string

  constructor(readonly projectId: EngagementId, private readonly id: SessionId,
    private readonly controller: Pick<SecurityController, 'view' | 'activity'>) {}

  /** Schedule at most one review for the batch, retaining a checkpoint's citation check.
   * @param kind A saved checkpoint or another recorded notebook change.
   */
  changed(kind: 'checkpoint' | 'update'): void {
    if (kind === 'checkpoint') this.pending = kind
    else if (this.notebook.published) this.pending ??= kind
  }

  private progress() {
    return investigationProgress(this.controller.view(this.id))
  }

  private laterCalls({ current }: InvestigationProgress) {
    if (!current) return ''
    const activity = this.controller.activity?.progress(current.engagementId, this.id, current)
    if (!activity?.pending) return ''
    return '\nThe saved summary predates these Session calls. Reconcile later results before reporting. Invocation status alone establishes no conclusion. '
      + JSON.stringify({ checkpointId: current.id, laterSessionCalls: activity.pending, latestStart: activity.latest })
  }

  /** Read a standalone notebook on continuation, compaction or entry into wrap-up.
   * @param mode The event that caused the reading.
   * @returns Current notes and any later Session activity.
   */
  read(mode: 'resume' | 'restore' | 'closing' | 'delivery'): string {
    const current = this.progress()
    const reading = mode === 'closing' ? 'full' : 'update'
    const notes = this.notebook.read(current, mode === 'restore' ? 'restore' : reading)
    if (mode === 'resume' || mode === 'restore') return notes && notes + this.laterCalls(current)
    const activity = this.laterCalls(current)
    const changed = activity !== this.closingActivity
    this.closingActivity = activity
    return notes + (changed ? activity : '')
  }

  /** Read the process-document reminder for a mining task's continuation or recovery.
   * @returns Reminder text, empty when the selected task does not include the mining module.
   */
  processDocuments(): string {
    const project = this.controller.view(this.id).records.find(row => row.kind === 'engagement')?.value
    return project?.moduleSelection?.modules.includes('mining') ? MINING_PROCESS_REMINDER : ''
  }

  /** Combine one batch's source and progress notices without repeating restored notes.
   * @param batch Review interval, active job and notebook recovery state for the request.
   * @returns Ordered reminders to include in the ordinary model request.
   */
  afterBatch(batch: { scheduled: boolean; busy: boolean; restoring: boolean }): string[] {
    const { scheduled, busy, restoring } = batch
    if (!scheduled && !this.pending) return []
    const current = this.progress()
    const notices: string[] = []
    const source = this.pending === 'checkpoint' && sourceNotice(current)
    delete this.pending
    if (source && !this.notices.has(source)) {
      this.notices.add(source)
      notices.push(source)
    }
    let include = this.notebook.published
    if (scheduled) {
      const initial = this.lastHint === undefined
      const comparison = recordNew(this.compared, current.compared)
      const advanced = recordNew(this.recorded, current.recorded)
      const stalled = !initial && !busy && !advanced
      const hint = reviewHint(current, !initial && comparison, stalled)
      if (!notices.length && hint && hint !== this.lastHint) notices.push(hint)
      this.lastHint = hint
      include ||= !!(current.judgments.length || current.checklist
        || (stalled && (current.linked.size || current.history?.observations.length || current.failures.length)))
    }
    if (include && !restoring) {
      const notes = this.notebook.read(current)
      if (notes) notices.push(notes + this.laterCalls(current))
    }
    return notices
  }
}
