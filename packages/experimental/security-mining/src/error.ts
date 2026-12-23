/** Structured failures raised by the security mining project service. */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable security-mining failure classes. */
export type MiningErrorCode =
  | 'MINING_PROJECT_NOT_FOUND'
  | 'MINING_STALE_REVISION'
  | 'MINING_OPERATION_REUSED'
  | 'MINING_INVALID_TRANSITION'
  | 'MINING_EVIDENCE_INCOMPLETE'
  | 'MINING_FINDING_NOT_FOUND'
  | 'MINING_FINDING_NOT_REVIEWABLE'
  | 'MINING_REVIEW_NOT_INDEPENDENT'
  | 'MINING_SOURCE_INVALID'
  | 'MINING_SOURCE_LIMIT_EXCEEDED'
  | 'MINING_GIT_COMMAND_FAILED'
  | 'MINING_SNAPSHOT_ROOT_OVERLAP'
  | 'MINING_SNAPSHOT_NOT_FOUND'
  | 'MINING_SNAPSHOT_INTEGRITY_FAILED'
  | 'MINING_ANALYZER_FAILED'
  | 'MINING_ANALYZER_DUPLICATE'
  | 'MINING_ANALYZER_NOT_FOUND'
  | 'MINING_ANALYZER_RUN_NOT_FOUND'
  | 'MINING_VALIDATION_FAILED'
  | 'MINING_VALIDATION_INPUT_LIMIT'
  | 'MINING_VALIDATION_UNSUPPORTED'
  | 'MINING_VALIDATOR_DUPLICATE'
  | 'MINING_VALIDATOR_NOT_FOUND'
  | 'MINING_REVIEW_TARGET_INVALID'
  | 'MINING_REVIEW_WORKER_DUPLICATE'
  | 'MINING_REVIEW_WORKER_FAILED'
  | 'MINING_REVIEW_WORKER_NOT_FOUND'
  | 'MINING_CONFIG_INVALID'
  | 'MINING_NOT_READY'

/** Error with a stable code suitable for callers and persisted operation reports. */
export class MiningError extends HarnessError {
  /**
   * @param code - Stable failure class.
   * @param message - Localized caller-facing detail.
   * @param options - Optional chained cause.
   */
  constructor(code: MiningErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}
