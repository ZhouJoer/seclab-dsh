/** Registered dynamic validation over verified disposable source copies. */

import { randomUUID } from 'node:crypto'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { brandString } from '@deepseek-ai/dsh-brand'
import { MiningError } from './error.ts'
import {
  MiningCommandExecutor,
  type MiningExecutionRuntimeOptions,
  withVerifiedMiningCopy,
} from './execution-runtime.ts'
import type {
  MiningDynamicValidationCommand, MiningDynamicValidationCommandResult, MiningDynamicValidationResult,
  MiningDynamicValidatorAdapter, MiningDynamicValidatorContext, MiningDynamicValidatorDescriptor,
  MiningDynamicValidatorId, MiningMachineRunId, MiningSnapshot, RunMiningDynamicValidationRequest,
} from './types.ts'

/** Resource limits shared by every registered dynamic validator. */
export interface MiningDynamicValidationRuntimeOptions extends MiningExecutionRuntimeOptions {
  readonly validationInputBytes: number
}

interface MiningDynamicValidationRuntimeContext {
  readonly subprocess: SubprocessRuntime
}

/** Reversible dynamic-validator catalog that rejects ambiguous identities. */
export class MiningDynamicValidatorRegistry {
  private readonly adapters = new Map<MiningDynamicValidatorId, MiningDynamicValidatorAdapter>()

  /**
   * Register one dynamic validator for the calling plugin's activation.
   * @param adapter - Unique validation implementation.
   * @returns disposer removing exactly this contribution.
   */
  register(adapter: MiningDynamicValidatorAdapter): () => void {
    if (this.adapters.has(adapter.id)) {
      throw new MiningError('MINING_VALIDATOR_DUPLICATE', `Mining dynamic validator '${adapter.id}' is already registered.`)
    }
    this.adapters.set(adapter.id, adapter)
    return () => {
      if (this.adapters.get(adapter.id) === adapter) this.adapters.delete(adapter.id)
    }
  }

  /**
   * List registered validator metadata in stable identity order.
   * @returns detached validator descriptors.
   */
  descriptors(): MiningDynamicValidatorDescriptor[] {
    return [...this.adapters.values()]
      .map(adapter => ({ id: adapter.id, title: adapter.title, findingKinds: [...adapter.findingKinds] }))
      .sort((left, right) => left.id.localeCompare(right.id))
  }

  /**
   * Require one registered dynamic validator.
   * @param id - Exact validator identity.
   * @returns the active adapter.
   */
  get(id: MiningDynamicValidatorId): MiningDynamicValidatorAdapter {
    const adapter = this.adapters.get(id)
    if (adapter === undefined) {
      throw new MiningError('MINING_VALIDATOR_NOT_FOUND', `Mining dynamic validator '${id}' is not registered.`)
    }
    return adapter
  }
}

/** Runs registered dynamic validators over core-owned verified source copies. */
export class MiningDynamicValidationRunner {
  /** Reversible catalog used by the owning Cordis service. */
  readonly registry = new MiningDynamicValidatorRegistry()
  private readonly executor: MiningCommandExecutor

  /**
   * @param ctx - Subprocess provider used for every validator command.
   * @param options - Shared input, output and process-cleanup limits.
   */
  constructor(
    ctx: MiningDynamicValidationRuntimeContext,
    private readonly options: MiningDynamicValidationRuntimeOptions,
  ) {
    this.executor = new MiningCommandExecutor(ctx, options)
  }

  /**
   * Validate one hypothesis with one registered adapter.
   * @param request - Snapshot, validator, hypothesis and optional caller cancellation.
   * @param snapshot - Durable manifest whose bytes are verified during copying.
   * @param callerSignal - Caller and service-lifetime cancellation.
   * @returns confirmed report-grade evidence or an explicit non-confirmation after cleanup.
   */
  async validate(
    request: RunMiningDynamicValidationRequest,
    snapshot: MiningSnapshot,
    callerSignal?: AbortSignal,
  ): Promise<MiningDynamicValidationResult> {
    const adapter = this.registry.get(request.validatorId)
    if (!adapter.findingKinds.includes(request.subject.findingKind)) {
      throw new MiningError(
        'MINING_VALIDATION_UNSUPPORTED',
        `Mining dynamic validator '${adapter.id}' does not support '${request.subject.findingKind}'.`,
      )
    }
    const signal = callerSignal ?? new AbortController().signal
    const runId = brandString<MiningMachineRunId>(`validation_${randomUUID()}`)
    try {
      return await withVerifiedMiningCopy(snapshot, signal, 'MINING_VALIDATION_FAILED', adapter.id, async (copy) => {
        const executableCache = new Map<string, Promise<string>>()
        const context: MiningDynamicValidatorContext = {
          runId,
          snapshotId: snapshot.id,
          files: snapshot.files.map(file => ({ ...file })),
          directory: copy.directory,
          subject: {
            ...request.subject,
            locations: request.subject.locations.map(location => ({ ...location })),
          },
          signal,
          execute: command => this.execute(adapter.id, copy.directory, command, signal, executableCache),
        }
        const output = await adapter.validate(context)
        if (output.kind === 'confirmed') {
          return {
            kind: 'confirmed',
            runId,
            validatorId: adapter.id,
            snapshotId: snapshot.id,
            evidence: {
              kind: 'dynamic-confirmation',
              producerRunId: runId,
              environment: output.environment,
              reproduction: [...output.reproduction],
              observedImpact: output.observedImpact,
              artifactRefs: [...output.artifactRefs],
            },
          }
        }
        return {
          kind: 'not-confirmed',
          runId,
          validatorId: adapter.id,
          snapshotId: snapshot.id,
          environment: output.environment,
          reproduction: [...output.reproduction],
          reason: output.reason,
          artifactRefs: [...output.artifactRefs],
        }
      })
    } catch (cause) {
      signal.throwIfAborted()
      if (cause instanceof MiningError) throw cause
      throw new MiningError(
        'MINING_VALIDATION_FAILED',
        `Mining dynamic validator '${adapter.id}' failed.`,
        { cause },
      )
    }
  }

  private execute(
    validatorId: MiningDynamicValidatorId,
    cwd: string,
    command: MiningDynamicValidationCommand,
    signal: AbortSignal,
    executableCache: Map<string, Promise<string>>,
  ): Promise<MiningDynamicValidationCommandResult> {
    if (command.input !== undefined && Buffer.byteLength(command.input) > this.options.validationInputBytes) {
      throw new MiningError(
        'MINING_VALIDATION_INPUT_LIMIT',
        `Mining dynamic validator '${validatorId}' input exceeded ${this.options.validationInputBytes} bytes.`,
      )
    }
    return this.executor.execute(
      validatorId,
      'MINING_VALIDATION_FAILED',
      cwd,
      command,
      signal,
      executableCache,
    )
  }
}
