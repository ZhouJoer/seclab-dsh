/** Fixed-slot mining extension registration and immutable plan resolution. */

import { createHash } from 'node:crypto'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { MiningError } from './error.ts'
import {
  MINING_EXTENSION_SLOTS,
  type MiningExtensionActivation,
  type MiningExtensionAdapter,
  type MiningExtensionDefinition,
  type MiningExtensionDescriptor,
  type MiningExtensionId,
  type MiningExtensionPlan,
  type MiningExtensionPlanEntry,
  type MiningExtensionSlot,
  type MiningExtensionStageContext,
  type MiningExtensionOutput,
} from './types.ts'

const versionPattern = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/

/**
 * Preserve a typed extension implementation behind the registry's JSON-safe runtime interface.
 * @param definition - Fixed slot, schemas, resource limits and implementation.
 * @returns an adapter that validates every config, input and output.
 */
export function defineMiningExtension<S extends MiningExtensionSlot, I extends JsonValue>(
  definition: MiningExtensionDefinition<S, I>,
): MiningExtensionAdapter {
  return {
    ...definition,
    async run(context, input): Promise<MiningExtensionOutput> {
      const parsedInput = definition.inputSchema.safeParse(input)
      if (!parsedInput.success) {
        throw new MiningError(
          'MINING_EXTENSION_INPUT_INVALID',
          `Mining extension '${definition.id}' input does not match '${definition.inputSchemaId}'.`,
          { cause: parsedInput.error },
        )
      }
      const typedContext: MiningExtensionStageContext<S> = {
        ...context,
        slot: definition.slot,
      }
      const output = await definition.run(typedContext, parsedInput.data)
      const parsedOutput = definition.outputSchema.safeParse(output)
      if (!parsedOutput.success) {
        throw new MiningError(
          'MINING_EXTENSION_OUTPUT_INVALID',
          `Mining extension '${definition.id}' output does not match '${definition.outputSchemaId}'.`,
          { cause: parsedOutput.error },
        )
      }
      return parsedOutput.data
    },
    ...definition.cleanup === undefined ? {} : {
      async cleanup(context: MiningExtensionStageContext): Promise<void> {
        const typedContext: MiningExtensionStageContext<S> = {
          ...context,
          slot: definition.slot,
        }
        await definition.cleanup?.(typedContext)
      },
    },
  }
}

/** Reversible registry for fixed-slot mining extensions. */
export class MiningExtensionRegistry {
  private readonly adapters = new Map<MiningExtensionId, MiningExtensionAdapter>()

  /**
   * Register one extension after all declared dependencies.
   * @param adapter - Validated runtime extension implementation.
   * @returns disposer removing exactly this registration.
   */
  register(adapter: MiningExtensionAdapter): () => void {
    this.assertDescriptor(adapter)
    if (this.adapters.has(adapter.id)) {
      throw new MiningError('MINING_EXTENSION_DUPLICATE', `Mining extension '${adapter.id}' is already registered.`)
    }
    for (const dependency of adapter.dependencies) {
      const registered = this.adapters.get(dependency.id)
      if (registered === undefined || registered.version !== dependency.version) {
        throw new MiningError(
          'MINING_EXTENSION_DEPENDENCY_MISSING',
          `Mining extension '${adapter.id}' requires '${dependency.id}' version '${dependency.version}'.`,
        )
      }
      if (slotIndex(registered.slot) > slotIndex(adapter.slot)) {
        throw new MiningError(
          'MINING_EXTENSION_PLAN_INVALID',
          `Mining extension '${adapter.id}' cannot depend on later slot '${registered.slot}'.`,
        )
      }
    }
    this.adapters.set(adapter.id, adapter)
    return () => {
      if (this.adapters.get(adapter.id) === adapter) this.adapters.delete(adapter.id)
    }
  }

  /**
   * Read one exact registered implementation.
   * @param id - Extension identity.
   * @param version - Optional required version from a locked plan.
   * @returns the exact implementation, or `undefined` when unavailable.
   */
  get(id: MiningExtensionId, version?: string): MiningExtensionAdapter | undefined {
    const adapter = this.adapters.get(id)
    return adapter !== undefined && (version === undefined || adapter.version === version) ? adapter : undefined
  }

  /**
   * List detached descriptors in fixed slot and identity order.
   * @returns current public extension catalog.
   */
  descriptors(): MiningExtensionDescriptor[] {
    return [...this.adapters.values()]
      .sort(compareAdapters)
      .map(descriptor => detachedDescriptor(descriptor))
  }

  /**
   * Validate activation config and freeze an exact ordered execution plan.
   * @param activations - Explicit extensions and project-owned JSON config.
   * @returns immutable versioned plan suitable for durable storage.
   */
  resolve(activations: readonly MiningExtensionActivation[]): MiningExtensionPlan {
    const selected = new Map<MiningExtensionId, { readonly adapter: MiningExtensionAdapter; readonly config: JsonValue }>()
    for (const activation of activations) {
      if (selected.has(activation.id)) {
        throw new MiningError('MINING_EXTENSION_PLAN_INVALID', `Mining extension '${activation.id}' is activated more than once.`)
      }
      const adapter = this.adapters.get(activation.id)
      if (adapter === undefined) {
        throw new MiningError('MINING_EXTENSION_UNAVAILABLE', `Mining extension '${activation.id}' is not registered.`)
      }
      const parsed = adapter.configSchema.safeParse(activation.config)
      if (!parsed.success) {
        throw new MiningError(
          'MINING_CONFIG_INVALID',
          `Mining extension '${activation.id}' configuration does not match '${adapter.configSchemaId}'.`,
          { cause: parsed.error },
        )
      }
      selected.set(activation.id, { adapter, config: parsed.data })
    }
    for (const { adapter } of selected.values()) {
      for (const dependency of adapter.dependencies) {
        const active = selected.get(dependency.id)
        if (active === undefined || active.adapter.version !== dependency.version) {
          throw new MiningError(
            'MINING_EXTENSION_DEPENDENCY_MISSING',
            `Mining extension '${adapter.id}' requires activated '${dependency.id}' version '${dependency.version}'.`,
          )
        }
      }
    }
    const ordered = topologicalOrder(selected)
    const entries = ordered.map(({ adapter, config }, order): MiningExtensionPlanEntry => ({
      ...detachedDescriptor(adapter),
      order,
      config,
      configDigest: digestJson(config),
    }))
    return {
      version: 1,
      entries,
      digest: digestJson(entries),
    }
  }

  private assertDescriptor(adapter: MiningExtensionAdapter): void {
    if (!versionPattern.test(adapter.version)) {
      throw new MiningError('MINING_CONFIG_INVALID', `Mining extension '${adapter.id}' has invalid version '${adapter.version}'.`)
    }
    if (adapter.id.trim().length === 0 || adapter.title.trim().length === 0) {
      throw new MiningError('MINING_CONFIG_INVALID', 'Mining extension identities and titles must be nonblank.')
    }
    if (!MINING_EXTENSION_SLOTS.includes(adapter.slot)) {
      throw new MiningError('MINING_CONFIG_INVALID', `Mining extension '${adapter.id}' uses an unsupported slot.`)
    }
    if (!Number.isInteger(adapter.maxParallel) || adapter.maxParallel < 1
      || !Number.isInteger(adapter.timeoutMs) || adapter.timeoutMs < 1) {
      throw new MiningError('MINING_CONFIG_INVALID', `Mining extension '${adapter.id}' has invalid execution limits.`)
    }
    if ([adapter.configSchemaId, adapter.inputSchemaId, adapter.outputSchemaId].some(id => id.trim().length === 0)) {
      throw new MiningError('MINING_CONFIG_INVALID', `Mining extension '${adapter.id}' must identify every runtime schema.`)
    }
    if (adapter.slot === 'after-report' && adapter.mode === 'blocking') {
      throw new MiningError('MINING_CONFIG_INVALID', `Mining extension '${adapter.id}' cannot block after report admission.`)
    }
    if (new Set(adapter.authorities).size !== adapter.authorities.length) {
      throw new MiningError('MINING_CONFIG_INVALID', `Mining extension '${adapter.id}' repeats an authority declaration.`)
    }
    if (adapter.authorities.includes('process:direct') && !adapter.authorities.includes('snapshot:read')) {
      throw new MiningError(
        'MINING_CONFIG_INVALID',
        `Mining extension '${adapter.id}' must declare snapshot reads before direct process execution.`,
      )
    }
    const dependencyIds = new Set<MiningExtensionId>()
    for (const dependency of adapter.dependencies) {
      if (dependency.id === adapter.id || dependencyIds.has(dependency.id) || !versionPattern.test(dependency.version)) {
        throw new MiningError('MINING_CONFIG_INVALID', `Mining extension '${adapter.id}' has an invalid dependency declaration.`)
      }
      dependencyIds.add(dependency.id)
    }
  }
}

function topologicalOrder(
  selected: ReadonlyMap<MiningExtensionId, { readonly adapter: MiningExtensionAdapter; readonly config: JsonValue }>,
): { readonly adapter: MiningExtensionAdapter; readonly config: JsonValue }[] {
  const pending = new Map(selected)
  const emitted = new Set<MiningExtensionId>()
  const ordered: { readonly adapter: MiningExtensionAdapter; readonly config: JsonValue }[] = []
  while (pending.size > 0) {
    const ready = [...pending.values()]
      .filter(({ adapter }) => adapter.dependencies.every(dependency => emitted.has(dependency.id)))
      .sort((left, right) => compareAdapters(left.adapter, right.adapter))
    if (ready.length === 0) {
      throw new MiningError('MINING_EXTENSION_PLAN_INVALID', 'Mining extension dependencies contain a cycle.')
    }
    for (const item of ready) {
      ordered.push(item)
      emitted.add(item.adapter.id)
      pending.delete(item.adapter.id)
    }
  }
  return ordered
}

function compareAdapters(left: MiningExtensionDescriptor, right: MiningExtensionDescriptor): number {
  return slotIndex(left.slot) - slotIndex(right.slot) || left.id.localeCompare(right.id)
}

function slotIndex(slot: MiningExtensionSlot): number {
  return MINING_EXTENSION_SLOTS.indexOf(slot)
}

function detachedDescriptor(descriptor: MiningExtensionDescriptor): MiningExtensionDescriptor {
  return {
    id: descriptor.id,
    version: descriptor.version,
    title: descriptor.title,
    slot: descriptor.slot,
    dependencies: descriptor.dependencies.map(dependency => ({ ...dependency })),
    mode: descriptor.mode,
    retry: descriptor.retry,
    recovery: descriptor.recovery,
    authorities: [...descriptor.authorities],
    maxParallel: descriptor.maxParallel,
    timeoutMs: descriptor.timeoutMs,
    configSchemaId: descriptor.configSchemaId,
    inputSchemaId: descriptor.inputSchemaId,
    outputSchemaId: descriptor.outputSchemaId,
  }
}

/**
 * Produce the stable SHA-256 digest used by extension plans and stage records.
 * @param value - JSON value or array of plan entries.
 * @returns lowercase hexadecimal digest.
 */
export function digestJson(
  value: JsonValue | MiningExtensionOutput | readonly MiningExtensionPlanEntry[],
): string {
  const json = JSON.parse(JSON.stringify(value)) as JsonValue
  return createHash('sha256').update(canonicalJson(json)).digest('hex')
}

function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`
  const entries = Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`
}
