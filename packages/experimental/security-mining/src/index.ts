/**
 * Restart-safe project control for major source security reviews.
 * @module @deepseek-ai/dsh-security-mining
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-storage-domain'
import { MiningProjectJournal } from './journal.ts'
import type {
  CreateMiningProjectRequest, MiningFinding, MiningProject, MiningProjectId, MiningReport,
  ProposeMiningFindingRequest, ReviewMiningFindingRequest, SignoffMiningFindingRequest,
  TransitionMiningProjectRequest,
} from './types.ts'

export { MiningError } from './error.ts'
export type { MiningErrorCode } from './error.ts'
export { MINING_CHECKS } from './types.ts'
export type {
  CreateMiningProjectRequest, MiningActiveProjectState, MiningCheck, MiningFailurePhase,
  MiningDynamicEvidence, MiningFinding, MiningFindingDisposition, MiningFindingEvidence, MiningFindingId,
  MiningFindingKind, MiningHumanReviewerId, MiningMachineReviewId, MiningMachineRunId, MiningOperationId,
  MiningProject, MiningProjectId, MiningProjectState, MiningProjectTransition, MiningProofStep, MiningReport,
  MiningReportId, MiningSnapshotId, MiningSource, MiningSourceLocation, MiningStaticEvidence,
  ProposeMiningFindingRequest, ReviewMiningFindingRequest, SignoffMiningFindingRequest,
  TransitionMiningProjectRequest,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Restart-safe source security review project controller. */
    securityMining: SecurityMining
  }
}

/** Cordis service for durable mining project state and guarded mutations. */
export class SecurityMining extends Service {
  static inject = ['storageDomain']

  private readonly journal: MiningProjectJournal

  /** @param ctx - Host context carrying the storage-domain facility. */
  constructor(ctx: Context) {
    super(ctx, 'securityMining')
    this.journal = new MiningProjectJournal(ctx)
  }

  protected async *[Service.init](): AsyncGenerator<() => Promise<void>, void> {
    await this.journal.open()
    await this.journal.recoverInterrupted(Date.now())
    yield () => this.journal.close()
  }

  /**
   * Create one fixed-scope full-review project.
   * @param request - Idempotency key, title and source location.
   * @returns the durable draft project.
   */
  createProject(request: CreateMiningProjectRequest): Promise<MiningProject> {
    return this.journal.create(request, Date.now())
  }

  /**
   * Apply one allowed lifecycle transition at an expected revision.
   * @param request - Revision guard, operation key and transition.
   * @returns the durable project snapshot produced by the operation.
   */
  transitionProject(request: TransitionMiningProjectRequest): Promise<MiningProject> {
    return this.journal.transition(request, Date.now())
  }

  /**
   * Submit one major finding with sufficient evidence for independent review.
   * @param request - Finding content and dynamic confirmation or complete static proof.
   * @returns the durable finding awaiting machine review.
   */
  proposeFinding(request: ProposeMiningFindingRequest): Promise<MiningFinding> {
    return this.journal.proposeFinding(request, Date.now())
  }

  /**
   * Record an independent machine-review decision.
   * @param request - Reviewer run, decision and rationale.
   * @returns the durable finding after machine review.
   */
  reviewFinding(request: ReviewMiningFindingRequest): Promise<MiningFinding> {
    return this.journal.reviewFinding(request, Date.now())
  }

  /**
   * Record an authenticated human decision after machine acceptance.
   * @param request - Human reviewer identity, decision and rationale.
   * @returns the durable confirmed or rejected finding.
   */
  signoffFinding(request: SignoffMiningFindingRequest): Promise<MiningFinding> {
    return this.journal.signoffFinding(request, Date.now())
  }

  /**
   * List every candidate and reviewed finding of one project.
   * @param projectId - Owning project.
   * @returns detached finding snapshots.
   */
  findings(projectId: MiningProjectId): MiningFinding[] {
    return this.journal.findings(projectId)
  }

  /**
   * Build the human-review report from findings accepted by both reviewers.
   * @param projectId - Owning project.
   * @returns current project, confirmed findings and the count omitted by the evidence/review rules.
   */
  report(projectId: MiningProjectId): MiningReport {
    return this.journal.report(projectId)
  }

  /**
   * Read one current project.
   * @param id - Project identifier.
   * @returns the current project, or `undefined` when absent.
   */
  project(id: MiningProjectId): MiningProject | undefined {
    return this.journal.get(id)
  }

  /**
   * List all current projects by creation order.
   * @returns detached project snapshots.
   */
  projects(): MiningProject[] {
    return this.journal.list()
  }
}

export default SecurityMining
