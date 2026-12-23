/** Serialized durable journal for mining Session creation and ownership. */

import { createHash } from 'node:crypto'
import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain'
import type { MiningProjectId } from '@deepseek-ai/dsh-security-mining/types'
import { SessionId, type SessionId as SessionIdType } from '@deepseek-ai/dsh-session'
import { MiningControllerError } from './error.ts'
import {
  miningSessionDomain,
  type StoredMiningSessionAdoption,
  type StoredMiningSessionOperation,
} from './domain.ts'
import type {
  AdoptMiningSessionRequest,
  CreateMiningSessionRequest,
  MiningSessionBinding,
  MiningSessionOperationId,
} from './types.ts'

type MiningSessionDomain = Domain<typeof miningSessionDomain>

/** Storage facility required by the mining Session journal. */
export interface MiningSessionJournalContext {
  readonly storageDomain: {
    open(spec: typeof miningSessionDomain): Promise<MiningSessionDomain>
  }
}

/** Durable single-writer journal for creation reconciliation and bindings. */
export class MiningSessionJournal {
  private domain: MiningSessionDomain | undefined
  private writes: Promise<void> = Promise.resolve()

  /** @param ctx - Context carrying the routed storage-domain facility. */
  constructor(private readonly ctx: MiningSessionJournalContext) {}

  /** Open and validate the controller domain. @returns completion after validation. */
  async open(): Promise<void> {
    this.domain = await this.ctx.storageDomain.open(miningSessionDomain)
  }

  /** Drain writes and release the domain. @returns completion after durable close. */
  async close(): Promise<void> {
    await this.writes
    await this.requireDomain().close()
    this.domain = undefined
  }

  /**
   * Reserve deterministic Session ownership for an idempotent create request.
   * @param request - Normalized create fields.
   * @param now - Host-owned timestamp.
   * @returns the existing or newly durable operation.
   */
  reserve(request: CreateMiningSessionRequest, now: number): Promise<StoredMiningSessionOperation> {
    return this.enqueue(async () => {
      const operations = this.operationsTable()
      const fingerprint = requestFingerprint(request)
      const existing = operations.get(request.operationId)
      if (existing !== undefined) {
        if (existing.fingerprint !== fingerprint) {
          throw new MiningControllerError(
            'MINING_SESSION_OPERATION_REUSED',
            `Mining Session operation '${request.operationId}' was already used for different creation input.`,
          )
        }
        return snapshotOperation(existing)
      }
      const operation: StoredMiningSessionOperation = {
        operationId: request.operationId,
        fingerprint,
        request,
        sessionId: sessionIdFor(request.operationId),
        state: 'reserved',
        createdAt: now,
        updatedAt: now,
      }
      await operations.put(operation.operationId, operation)
      return snapshotOperation(operation)
    })
  }

  /**
   * Reserve deterministic Session ownership for an explicit early-project adoption.
   * @param request - Normalized adoption fields.
   * @param now - Host-owned timestamp.
   * @returns the existing or newly durable adoption operation.
   */
  reserveAdoption(request: AdoptMiningSessionRequest, now: number): Promise<StoredMiningSessionAdoption> {
    return this.enqueue(async () => {
      const adoptions = this.adoptionsTable()
      const fingerprint = adoptionFingerprint(request)
      const existing = adoptions.get(request.operationId)
      if (existing !== undefined) {
        if (existing.fingerprint !== fingerprint) {
          throw new MiningControllerError(
            'MINING_SESSION_OPERATION_REUSED',
            `Mining Session operation '${request.operationId}' was already used for different adoption input.`,
          )
        }
        return structuredClone(existing)
      }
      const adoption: StoredMiningSessionAdoption = {
        operationId: request.operationId,
        fingerprint,
        request,
        sessionId: sessionIdFor(request.operationId, 'mining_adopt_'),
        state: 'reserved',
        createdAt: now,
        updatedAt: now,
      }
      await adoptions.put(adoption.operationId, adoption)
      return structuredClone(adoption)
    })
  }

  /**
   * Commit a Session-to-project binding and finish the creation receipt.
   * @param operationId - Reserved creation identity.
   * @param binding - Reconciled Session and project facts.
   * @param now - Host-owned timestamp.
   * @returns the durable binding.
   */
  bind(
    operationId: MiningSessionOperationId,
    binding: MiningSessionBinding,
    now: number,
  ): Promise<MiningSessionBinding> {
    return this.enqueue(async () => {
      const operations = this.operationsTable()
      const operation = operations.get(operationId)
      if (operation === undefined) {
        throw new MiningControllerError(
          'MINING_SESSION_NOT_FOUND',
          `Mining Session operation '${operationId}' is not reserved.`,
        )
      }
      if (operation.sessionId !== binding.sessionId || operation.operationId !== binding.operationId) {
        throw new MiningControllerError(
          'MINING_SESSION_BINDING_CONFLICT',
          `Mining Session operation '${operationId}' cannot bind a different Session.`,
        )
      }
      const bindings = this.bindingsTable()
      const existing = bindings.get(binding.sessionId)
      if (existing !== undefined && existing.projectId !== binding.projectId) {
        throw new MiningControllerError(
          'MINING_SESSION_BINDING_CONFLICT',
          `Session '${binding.sessionId}' already belongs to mining project '${existing.projectId}'.`,
        )
      }
      if (existing === undefined) await bindings.put(binding.sessionId, binding)
      if (operation.state !== 'bound' || operation.projectId !== binding.projectId) {
        await operations.put(operationId, {
          ...operation,
          projectId: binding.projectId,
          state: 'bound',
          updatedAt: now,
        })
      }
      return snapshotBinding(existing ?? binding)
    })
  }

  /**
   * Commit the dedicated Session binding for an explicit adoption operation.
   * @param operationId - Reserved adoption identity.
   * @param binding - Reconciled Session and existing project facts.
   * @param now - Host-owned timestamp.
   * @returns the durable binding.
   */
  bindAdoption(operationId: MiningSessionOperationId, binding: MiningSessionBinding, now: number): Promise<MiningSessionBinding> {
    return this.enqueue(async () => {
      const adoptions = this.adoptionsTable()
      const adoption = adoptions.get(operationId)
      if (adoption === undefined) {
        throw new MiningControllerError('MINING_SESSION_NOT_FOUND',
          `Mining Session adoption '${operationId}' is not reserved.`)
      }
      if (adoption.sessionId !== binding.sessionId || adoption.request.projectId !== binding.projectId) {
        throw new MiningControllerError('MINING_SESSION_BINDING_CONFLICT',
          `Mining Session adoption '${operationId}' cannot bind a different Session or project.`)
      }
      const bindings = this.bindingsTable()
      const existingSession = bindings.get(binding.sessionId)
      const existingProject = this.bindingByProject(binding.projectId)
      if (existingSession !== undefined && existingSession.projectId !== binding.projectId
        || existingProject !== undefined && existingProject.sessionId !== binding.sessionId) {
        throw new MiningControllerError('MINING_SESSION_BINDING_CONFLICT',
          `Mining project '${binding.projectId}' already has a different dedicated Session.`)
      }
      if (existingSession === undefined) await bindings.put(binding.sessionId, binding)
      if (adoption.state !== 'bound') await adoptions.put(operationId, { ...adoption, state: 'bound', updatedAt: now })
      return snapshotBinding(existingSession ?? binding)
    })
  }

  /**
   * Read a binding by its dedicated Session.
   * @param sessionId - Session identity.
   * @returns detached binding or absence.
   */
  binding(sessionId: SessionIdType): MiningSessionBinding | undefined {
    const value = this.bindingsTable().get(sessionId)
    return value === undefined ? undefined : snapshotBinding(value)
  }

  /**
   * Read a binding by mining project.
   * @param projectId - Project identity.
   * @returns detached binding or absence.
   */
  bindingByProject(projectId: MiningProjectId): MiningSessionBinding | undefined {
    for (const [, binding] of this.bindingsTable().entries()) {
      if (binding.projectId === projectId) return snapshotBinding(binding)
    }
    return undefined
  }

  /**
   * List bindings in commit order.
   * @returns detached durable bindings.
   */
  bindings(): MiningSessionBinding[] {
    return [...this.bindingsTable().entries()].map(([, binding]) => snapshotBinding(binding))
  }

  /**
   * Read one creation operation.
   * @param operationId - Caller idempotency key.
   * @returns detached operation or absence.
   */
  operation(operationId: MiningSessionOperationId): StoredMiningSessionOperation | undefined {
    const value = this.operationsTable().get(operationId)
    return value === undefined ? undefined : snapshotOperation(value)
  }

  /**
   * List creation operations requiring reconciliation or serving retries.
   * @returns detached operations.
   */
  operations(): StoredMiningSessionOperation[] {
    return [...this.operationsTable().entries()].map(([, operation]) => snapshotOperation(operation))
  }

  /** List explicit adoption operations requiring reconciliation or serving retries.
   * @returns detached adoption operations. */
  adoptions(): StoredMiningSessionAdoption[] {
    return [...this.adoptionsTable().entries()].map(([, adoption]) => structuredClone(adoption))
  }

  /**
   * Whether ordinary Session creation must not adopt this identity.
   * @param sessionId - Candidate Session.
   * @returns ownership status.
   */
  ownsSession(sessionId: SessionIdType): boolean {
    return this.binding(sessionId) !== undefined
      || this.operations().some(operation => operation.sessionId === sessionId)
      || this.adoptions().some(adoption => adoption.sessionId === sessionId)
  }

  private requireDomain(): MiningSessionDomain {
    if (this.domain === undefined) {
      throw new MiningControllerError('MINING_SESSION_NOT_FOUND', 'Mining Session journal is not open.')
    }
    return this.domain
  }

  private operationsTable(): KvTable<MiningSessionOperationId, StoredMiningSessionOperation> {
    return this.requireDomain().table('operations')
  }

  private adoptionsTable(): KvTable<MiningSessionOperationId, StoredMiningSessionAdoption> {
    return this.requireDomain().table('adoptions')
  }

  private bindingsTable(): KvTable<SessionIdType, MiningSessionBinding> {
    return this.requireDomain().table('bindings')
  }

  private enqueue<T>(write: () => Promise<T>): Promise<T> {
    const result = this.writes.then(write)
    this.writes = result.then(() => undefined, () => undefined)
    return result
  }
}

function requestFingerprint(request: CreateMiningSessionRequest): string {
  return createHash('sha256').update(canonicalJson({
    title: request.title,
    objective: request.objective,
    source: request.source,
    origin: request.origin ?? null,
    extensions: request.extensions ?? [],
    cwd: request.cwd ?? null,
    ...(request.workspaceId === undefined ? {} : { workspaceId: request.workspaceId }),
  })).digest('hex')
}

function adoptionFingerprint(request: AdoptMiningSessionRequest): string {
  return createHash('sha256').update(canonicalJson({
    projectId: request.projectId,
    objective: request.objective,
    cwd: request.cwd ?? null,
  })).digest('hex')
}

function sessionIdFor(operationId: MiningSessionOperationId, prefix: string = 'mining_'): SessionIdType {
  const digest = createHash('sha256').update(operationId).digest('hex').slice(0, 24)
  return SessionId(prefix + digest)
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Readonly<Record<string, unknown>>
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

function snapshotBinding(binding: MiningSessionBinding): MiningSessionBinding {
  return structuredClone(binding)
}

function snapshotOperation(operation: StoredMiningSessionOperation): StoredMiningSessionOperation {
  return structuredClone(operation)
}
