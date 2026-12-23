/** Structured failures raised by the security mining project service. */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Every stable security-mining failure code. */
export const MINING_ERROR_CODES = [
  'MINING_PROJECT_NOT_FOUND',
  'MINING_STALE_REVISION',
  'MINING_OPERATION_REUSED',
  'MINING_INVALID_TRANSITION',
  'MINING_EVIDENCE_INCOMPLETE',
  'MINING_FINDING_NOT_FOUND',
  'MINING_FINDING_NOT_REVIEWABLE',
  'MINING_REVIEW_NOT_INDEPENDENT',
  'MINING_SOURCE_INVALID',
  'MINING_SOURCE_LIMIT_EXCEEDED',
  'MINING_GIT_COMMAND_FAILED',
  'MINING_SNAPSHOT_ROOT_OVERLAP',
  'MINING_SNAPSHOT_NOT_FOUND',
  'MINING_SNAPSHOT_INTEGRITY_FAILED',
  'MINING_ANALYZER_FAILED',
  'MINING_ANALYZER_DUPLICATE',
  'MINING_ANALYZER_NOT_FOUND',
  'MINING_ANALYZER_RUN_NOT_FOUND',
  'MINING_DYNAMIC_RUN_NOT_FOUND',
  'MINING_VALIDATION_FAILED',
  'MINING_VALIDATION_INPUT_LIMIT',
  'MINING_VALIDATION_UNSUPPORTED',
  'MINING_VALIDATOR_DUPLICATE',
  'MINING_VALIDATOR_NOT_FOUND',
  'MINING_REVIEW_TARGET_INVALID',
  'MINING_REVIEW_BATCH_NOT_FOUND',
  'MINING_REVIEW_BATCH_INCOMPLETE',
  'MINING_REVIEW_RUN_NOT_FOUND',
  'MINING_REVIEW_WORKER_DUPLICATE',
  'MINING_REVIEW_WORKER_FAILED',
  'MINING_REVIEW_WORKER_NOT_FOUND',
  'MINING_EXTENSION_DUPLICATE',
  'MINING_EXTENSION_DEPENDENCY_MISSING',
  'MINING_EXTENSION_PLAN_INVALID',
  'MINING_EXTENSION_UNAVAILABLE',
  'MINING_EXTENSION_INPUT_INVALID',
  'MINING_EXTENSION_OUTPUT_INVALID',
  'MINING_EXTENSION_STAGE_FAILED',
  'MINING_STAGE_RUN_NOT_FOUND',
  'MINING_REPORT_NOT_FOUND',
  'MINING_REPORT_INVALID',
  'MINING_RUN_RETRY_INVALID',
  'MINING_STORAGE_FAILED',
  'MINING_CONFIG_INVALID',
  'MINING_NOT_READY',
  'MINING_SERVICE_STOPPING',
] as const

/** Stable security-mining failure class. */
export type MiningErrorCode = typeof MINING_ERROR_CODES[number]

/** Component responsible for resolving one expected failure. */
export type MiningFailureOwner = 'caller' | 'security-mining' | 'extension' | 'storage'

/** Durable effect known when one failure is reported. */
export type MiningFailureOutcome = 'not-committed' | 'committed' | 'partial' | 'unknown'

/** Safe next action for one expected failure. */
export type MiningRetryDisposition = 'correct-request' | 'same-operation' | 'new-operation' | 'explicit-resume' | 'never'

/** Handling facts carried with every structured mining failure. */
export interface MiningFailureSemantics {
  readonly owner: MiningFailureOwner
  readonly outcome: MiningFailureOutcome
  readonly retry: MiningRetryDisposition
  readonly cancellation: 'not-applicable' | 'propagated' | 'recorded'
}

const callerFailure: MiningFailureSemantics = {
  owner: 'caller', outcome: 'not-committed', retry: 'correct-request', cancellation: 'not-applicable',
}
const extensionFailure: MiningFailureSemantics = {
  owner: 'extension', outcome: 'not-committed', retry: 'new-operation', cancellation: 'recorded',
}
const storageFailure: MiningFailureSemantics = {
  owner: 'storage', outcome: 'unknown', retry: 'same-operation', cancellation: 'not-applicable',
}

/** Default handling policy for every machine-routable mining failure. */
export const MINING_FAILURE_SEMANTICS: Readonly<Record<MiningErrorCode, MiningFailureSemantics>> = {
  MINING_PROJECT_NOT_FOUND: callerFailure,
  MINING_STALE_REVISION: callerFailure,
  MINING_OPERATION_REUSED: callerFailure,
  MINING_INVALID_TRANSITION: callerFailure,
  MINING_EVIDENCE_INCOMPLETE: callerFailure,
  MINING_FINDING_NOT_FOUND: callerFailure,
  MINING_FINDING_NOT_REVIEWABLE: callerFailure,
  MINING_REVIEW_NOT_INDEPENDENT: callerFailure,
  MINING_SOURCE_INVALID: callerFailure,
  MINING_SOURCE_LIMIT_EXCEEDED: callerFailure,
  MINING_GIT_COMMAND_FAILED: { ...storageFailure, outcome: 'not-committed', retry: 'new-operation' },
  MINING_SNAPSHOT_ROOT_OVERLAP: callerFailure,
  MINING_SNAPSHOT_NOT_FOUND: callerFailure,
  MINING_SNAPSHOT_INTEGRITY_FAILED: { ...storageFailure, outcome: 'not-committed', retry: 'new-operation' },
  MINING_ANALYZER_FAILED: extensionFailure,
  MINING_ANALYZER_DUPLICATE: callerFailure,
  MINING_ANALYZER_NOT_FOUND: callerFailure,
  MINING_ANALYZER_RUN_NOT_FOUND: callerFailure,
  MINING_DYNAMIC_RUN_NOT_FOUND: callerFailure,
  MINING_VALIDATION_FAILED: extensionFailure,
  MINING_VALIDATION_INPUT_LIMIT: callerFailure,
  MINING_VALIDATION_UNSUPPORTED: callerFailure,
  MINING_VALIDATOR_DUPLICATE: callerFailure,
  MINING_VALIDATOR_NOT_FOUND: callerFailure,
  MINING_REVIEW_TARGET_INVALID: callerFailure,
  MINING_REVIEW_BATCH_NOT_FOUND: callerFailure,
  MINING_REVIEW_BATCH_INCOMPLETE: { ...callerFailure, retry: 'new-operation' },
  MINING_REVIEW_RUN_NOT_FOUND: callerFailure,
  MINING_REVIEW_WORKER_DUPLICATE: callerFailure,
  MINING_REVIEW_WORKER_FAILED: extensionFailure,
  MINING_REVIEW_WORKER_NOT_FOUND: callerFailure,
  MINING_EXTENSION_DUPLICATE: callerFailure,
  MINING_EXTENSION_DEPENDENCY_MISSING: callerFailure,
  MINING_EXTENSION_PLAN_INVALID: callerFailure,
  MINING_EXTENSION_UNAVAILABLE: { ...extensionFailure, retry: 'explicit-resume' },
  MINING_EXTENSION_INPUT_INVALID: callerFailure,
  MINING_EXTENSION_OUTPUT_INVALID: extensionFailure,
  MINING_EXTENSION_STAGE_FAILED: extensionFailure,
  MINING_STAGE_RUN_NOT_FOUND: callerFailure,
  MINING_REPORT_NOT_FOUND: callerFailure,
  MINING_REPORT_INVALID: { ...callerFailure, owner: 'security-mining', outcome: 'unknown', retry: 'never' },
  MINING_RUN_RETRY_INVALID: callerFailure,
  MINING_STORAGE_FAILED: storageFailure,
  MINING_CONFIG_INVALID: callerFailure,
  MINING_NOT_READY: { ...callerFailure, owner: 'security-mining', retry: 'same-operation' },
  MINING_SERVICE_STOPPING: {
    owner: 'security-mining', outcome: 'not-committed', retry: 'explicit-resume', cancellation: 'propagated',
  },
}

interface MiningErrorOptions extends ErrorOptions {
  readonly semantics?: MiningFailureSemantics
}

/** Error with stable routing and recovery facts for callers and durable run records. */
export class MiningError extends HarnessError {
  /** Stable mining-specific failure class. */
  override readonly code: MiningErrorCode
  /** Handling owner, committed outcome, retry action, and cancellation behavior. */
  readonly semantics: MiningFailureSemantics

  /**
   * @param code - Stable failure class.
   * @param message - Actionable caller-facing detail.
   * @param options - Optional chained cause and context-specific handling facts.
   */
  constructor(code: MiningErrorCode, message: string, options?: MiningErrorOptions) {
    super(message, code, options?.cause === undefined ? undefined : { cause: options.cause })
    this.code = code
    this.name = 'MiningError'
    this.semantics = options?.semantics ?? MINING_FAILURE_SEMANTICS[code]
  }
}
