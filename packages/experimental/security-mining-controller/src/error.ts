/** Structured failures raised by the mining Session control plane. */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable failure codes owned by the mining controller. */
export type MiningControllerErrorCode =
  | 'MINING_SESSION_NOT_FOUND'
  | 'MINING_SESSION_OPERATION_REUSED'
  | 'MINING_SESSION_BINDING_CONFLICT'
  | 'MINING_SESSION_AUTH_REQUIRED'
  | 'MINING_SESSION_INVALID_REQUEST'
  | 'MINING_SESSION_TOOLSET_UNAVAILABLE'

/** Machine-routable control-plane failure. */
export class MiningControllerError extends HarnessError {
  override readonly code: MiningControllerErrorCode

  /**
   * @param code - Stable control-plane failure code.
   * @param message - Actionable caller-facing detail.
   * @param options - Optional chained failure.
   */
  constructor(code: MiningControllerErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
    this.code = code
    this.name = 'MiningControllerError'
  }
}
