/** Local tool health and explicitly owned Docker environment lifecycle. @module */
import { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { randomUUID } from 'node:crypto'
import { runProcess, requireProcessSuccess } from './workbench/process.ts'
import type { EnvironmentStatus, SecurityEnvironment } from './workbench/providers.ts'
import type {} from './workbench/index.ts'
import { inspectToolbox } from './toolbox.ts'
import type { ToolboxInventory } from './toolbox-types.ts'
import { inspectDevices, uncheckedDevices } from './device-inventory.ts'
import type { DeviceInventory } from './device-types.ts'

/** Environment manager configuration. */
export interface Config {
  timeoutMs: number
  maxOutputBytes: number
  graceMs: number
  memoryMb: number
  cpus: number
  pids: number
  temporaryMb: number
  /** Operator-selected roots used only to discover local executable installations. */
  searchDirectories?: string[]
}
/** Environment manager plugin identity. */
export const name = 'experimental-security-environment-local'
/** Host service dependencies. */
export const inject = ['securityWorkbench', 'subprocess']
/** Health and lifecycle command bounds. */
export const Config: Schema<Config> = Schema.object({
  searchDirectories: Schema.array(Schema.string()).default([]),
  memoryMb: Schema.number().step(1).min(64).default(2048),
  cpus: Schema.number().min(0.1).default(2),
  pids: Schema.number().step(1).min(16).default(256),
  temporaryMb: Schema.number().step(1).min(16).default(512),
  timeoutMs: Schema.number().step(1).min(1).default(60000),
  maxOutputBytes: Schema.number().step(1).min(4096).default(32768),
  graceMs: Schema.number().step(1).min(1).default(3000),
})

/** Managed environment actions exposed only through the authenticated operator carrier. */
export class LocalEnvironmentManager {
  private readonly containers = new Map<string, string>()
  private readonly starting = new Set<string>()
  constructor(
    private readonly ctx: Context,
    private readonly config: Config,
    /** Deployment identity written on DSH-owned container labels, distinguishing this data root from other installations. */
    private readonly ownerTag: string,
  ) {}

  /** Shared subprocess limits for Docker lifecycle commands.
   * @param signal - caller cancellation.
   */
  private dockerLimits(signal: AbortSignal) {
    return { signal, durationMs: this.config.timeoutMs, maxOutputBytes: this.config.maxOutputBytes, graceMs: this.config.graceMs }
  }
  /** Identify containers created by this provider activation.
   * @param environmentId - configured environment identity.
   * @returns whether this activation owns its live container.
   */
  owns(environmentId: string): boolean {
    return this.containers.has(environmentId)
  }
  /** Query interfaces without opening serial ports or initiating radio operations.
   * @param environment - selected deployment.
   * @param signal - cancellation.
   * @returns measured prerequisites; unsupported platforms do not probe tools.
   */
  async devices(environment: SecurityEnvironment, signal: AbortSignal): Promise<DeviceInventory> {
    if (environment.kind !== 'local' || process.platform !== 'win32') {
      const inventory = uncheckedDevices(environment)
      for (const check of inventory.checks) check.status = 'unsupported'
      return inventory
    }
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(this.config.timeoutMs)])
    const inventory = await this.inventory(environment, bounded, ['python', 'tshark'])
    return inspectDevices(this.ctx, environment, inventory, { durationMs: this.config.timeoutMs,
      maxOutputBytes: this.config.maxOutputBytes, graceMs: this.config.graceMs }, bounded)
  }
  /** Inspect optional installations separately from environment readiness.
   * @param environment - configured world.
   * @param signal - cancellation.
   * @param toolIds - optional tool selection including dependencies.
   * @returns bounded current observations without provisioning.
   */
  inventory(environment: SecurityEnvironment, signal: AbortSignal, toolIds?: readonly string[]): Promise<ToolboxInventory> {
    return inspectToolbox(this.ctx, environment, { durationMs: this.config.timeoutMs,
      maxOutputBytes: this.config.maxOutputBytes, graceMs: this.config.graceMs },
    signal, toolIds, this.ctx.securityWorkbench.toolCatalog().tools,
    environment.kind === 'local'
      ? [...new Set([...(this.config.searchDirectories ?? []), ...(environment.discovery?.searchDirs ?? [])])] : [])
  }
  /**
   * Inspect installed tools without provisioning them.
   * @param environment - operator configuration.
   * @param signal - cancellation lifetime.
   * @returns independent installation and readiness facts.
   */
  async inspect(environment: SecurityEnvironment, signal: AbortSignal): Promise<EnvironmentStatus> {
    const inventory = await this.inventory(environment, signal)
    const tools = inventory.tools.map(tool => ({ id: tool.id, available: tool.status === 'available', version: tool.version, source: tool.source }))
    const diagnostics: string[] = []
    if (inventory.runtime !== 'ready') diagnostics.push(inventory.detail || 'Docker environment is stopped')
    if (environment.kind === 'android') {
      if (!environment.deviceId) diagnostics.push('Android device identity is not configured')
      else {
        try {
          const result = await runProcess(this.ctx, environment, 'adb', ['-s', environment.deviceId, 'get-state'], {
            signal,
            durationMs: this.config.timeoutMs,
            maxOutputBytes: this.config.maxOutputBytes,
            graceMs: this.config.graceMs,
          })
          requireProcessSuccess(result)
          if (result.stdout.trim() !== 'device') diagnostics.push('Android device is not authorized or connected')
        } catch (error) {
          diagnostics.push(error instanceof Error ? error.message : String(error))
        }
      }
    }
    const ready = diagnostics.length === 0
    diagnostics.push(...inventory.tools.filter(tool => tool.status !== 'available').map(tool => tool.id + ': ' + (tool.detail || tool.status)))
    return { id: environment.id, ready, diagnostics, tools }
  }
  /**
   * Start one container from the exact configured image.
   * @param environment - Docker environment whose image already exists locally.
   * @param signal - cancellation lifetime.
   * @returns the owned container identity.
   */
  async start(environment: SecurityEnvironment, signal: AbortSignal): Promise<string> {
    if (environment.externalContainer) throw new Error('External containers are managed outside DSH; start the container through its Docker endpoint')
    if (environment.kind !== 'docker' || !environment.image)
      throw new Error('A Docker environment and explicit image are required')
    if (this.containers.has(environment.id) || this.starting.has(environment.id))
      throw new Error('Environment already owns a container or is starting')
    this.starting.add(environment.id)
    const container = 'dsh-security-' + randomUUID()
    const limits = this.dockerLimits(signal)
    let attempted = false
    try {
      const inspected = await runProcess(this.ctx, environment, 'docker', ['image', 'inspect', '--format', '{{.Id}}', environment.image], limits)
      requireProcessSuccess(inspected)
      const imageId = inspected.stdout.trim()
      if (inspected.truncated || !/^sha256:[a-f0-9]{64}$/u.test(imageId)) throw new Error('Docker did not return an immutable image identity')
      attempted = true
      const result = await runProcess(
        this.ctx,
        environment,
        'docker',
        [
          'run',
          '--detach',
          '--pull=never',
          '--entrypoint',
          'sleep',
          '--name',
          container,
          '--label',
          'dsh.security.environment=' + environment.id,
          '--label',
          'dsh.security.owner=' + this.ownerTag,
          '--network=none',
          '--cap-drop=ALL',
          '--security-opt=no-new-privileges',
          '--read-only',
          '--memory',
          String(this.config.memoryMb) + 'm',
          '--cpus',
          String(this.config.cpus),
          '--pids-limit',
          String(this.config.pids),
          '--tmpfs',
          '/tmp:rw,nosuid,nodev,size=' + String(this.config.temporaryMb) + 'm',
          '--mount',
          'type=bind,source=' + environment.cwd + ',target=/workspace,readonly',
          ...(environment.exchangeRoot
            ? ['--mount', 'type=bind,source=' + environment.exchangeRoot + ',target=/dsh-inputs']
            : []),
          imageId,
          'infinity',
        ],
        limits,
      )
      requireProcessSuccess(result)
      const state = await runProcess(this.ctx, environment, 'docker', ['inspect', '--format', '{{.State.Running}}', container], limits)
      requireProcessSuccess(state)
      if (state.stdout.trim() !== 'true') throw new Error('The selected image did not keep its analysis container running')
      this.containers.set(environment.id, container)
      environment.containerId = container
      environment.resolvedImageId = imageId
      return container
    } catch (error) {
      if (attempted) {
        this.containers.set(environment.id, container)
        environment.containerId = container
        try {
          await this.stop(environment, new AbortController().signal)
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], 'Docker start failed and its container needs cleanup')
        }
      }
      throw error
    } finally {
      this.starting.delete(environment.id)
    }
  }
  /**
   * Admit one execution: adopt this deployment's leftover container, restart a stopped owned one, or start fresh.
   * @param environment - Docker environment whose image already exists locally.
   * @param signal - cancellation lifetime.
   * @returns the owned, running container identity.
   */
  async ensureRunning(environment: SecurityEnvironment, signal: AbortSignal): Promise<string> {
    if (environment.externalContainer) throw new Error('External containers are managed outside DSH; start the container through its Docker endpoint')
    if (environment.kind !== 'docker' || !environment.image)
      throw new Error('A Docker environment and explicit image are required')
    if (this.starting.has(environment.id)) throw new Error('Environment is starting')
    const limits = this.dockerLimits(signal)
    const held = this.containers.get(environment.id)
    if (held) {
      const state = await runProcess(this.ctx, environment, 'docker', ['inspect', '--format', '{{.State.Running}}', held], limits)
      if (state.exitCode === 0 && state.stdout.trim() === 'true') {
        environment.containerId = held
        return held
      }
      if (state.exitCode === 0 && state.stdout.trim() === 'false') {
        // A killed container still exists; its contents are disposable, so restart it in place.
        const restarted = await runProcess(this.ctx, environment, 'docker', ['start', held], limits)
        requireProcessSuccess(restarted)
        environment.containerId = held
        return held
      }
      // Docker no longer knows the recorded container; forget it before adoption or a fresh start.
      this.containers.delete(environment.id)
      delete environment.containerId
    }
    const inspected = await runProcess(this.ctx, environment, 'docker', ['image', 'inspect', '--format', '{{.Id}}', environment.image], limits)
    requireProcessSuccess(inspected)
    const imageId = inspected.stdout.trim()
    if (inspected.truncated || !/^sha256:[a-f0-9]{64}$/u.test(imageId)) throw new Error('Docker did not return an immutable image identity')
    const leftovers = await runProcess(this.ctx, environment, 'docker',
      ['ps', '-a', '--filter', 'label.dsh.security.environment=' + environment.id,
        '--filter', 'label.dsh.security.owner=' + this.ownerTag,
        '--format', '{{.Names}}'], limits)
    requireProcessSuccess(leftovers)
    for (const name of leftovers.stdout.split('\n').map(line => line.trim()).filter(Boolean)) {
      const state = await runProcess(this.ctx, environment, 'docker', ['inspect', '--format', '{{.State.Running}} {{.Image}}', name], limits)
      requireProcessSuccess(state)
      const [running, image] = state.stdout.trim().split(' ')
      if (running === 'true' && image === imageId) {
        // A previous Host lifetime left a matching running container for this deployment; take it over.
        this.containers.set(environment.id, name)
        environment.containerId = name
        environment.resolvedImageId = imageId
        return name
      }
      const removed = await runProcess(this.ctx, environment, 'docker', ['rm', '--force', name], limits)
      requireProcessSuccess(removed)
    }
    return await this.start(environment, signal)
  }
  /**
   * Stop only the container created by this manager.
   * @param environment - configured owner.
   * @param signal - cancellation lifetime.
   * @returns completion after Docker confirms removal, or after an externally removed container is forgotten.
   */
  async stop(environment: SecurityEnvironment, signal: AbortSignal): Promise<void> {
    if (environment.externalContainer) throw new Error('External containers are managed outside DSH; stop the container through its Docker endpoint')
    if (this.starting.has(environment.id) && !this.containers.has(environment.id)) throw new Error('Environment is starting')
    const container = this.containers.get(environment.id)
    if (!container) throw new Error('This activation does not own the environment container')
    const limits = this.dockerLimits(signal)
    const result = await runProcess(this.ctx, environment, 'docker', ['rm', '--force', container], limits)
    if (result.exitCode !== 0 || result.signal !== null || result.timedOut || result.cancelled) {
      const state = await runProcess(this.ctx, environment, 'docker', ['inspect', '--format', '{{.Id}}', container], limits)
      // Docker already lost the container: the removal goal holds, so forget the record; a still-present container is a real failure.
      if (state.exitCode === 0) requireProcessSuccess(result)
    }
    this.containers.delete(environment.id)
    delete environment.containerId
  }
}
/**
 * Register the environment manager beside the security service.
 * @param ctx - injected host context.
 * @param config - command limits.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const controller = await ctx.securityWorkbench.ready
  const manager = new LocalEnvironmentManager(ctx, config, ctx.securityWorkbench.ownerTag())
  const lifetime = new AbortController()
  const pending = new Set<Promise<unknown>>()
  const run = async <T>(signal: AbortSignal, action: (signal: AbortSignal) => Promise<T>, cleanup = false): Promise<T> => {
    if (!cleanup) lifetime.signal.throwIfAborted()
    const operation = action(cleanup ? signal : AbortSignal.any([signal, lifetime.signal]))
    pending.add(operation)
    try { return await operation } finally { pending.delete(operation) }
  }
  ctx.effect(function* () {
    yield ctx.effect(() => controller.environments.register({ id: 'local', manager: {
      devices: (environment, signal) => run(signal, bounded => manager.devices(environment, bounded)),
      inventory: (environment, signal, tools) => run(signal, bounded => manager.inventory(environment, bounded, tools)),
      inspect: (environment, signal) => run(signal, bounded => manager.inspect(environment, bounded)),
      start: (environment, signal) => run(signal, bounded => manager.start(environment, bounded)),
      ensureRunning: (environment, signal) => run(signal, bounded => manager.ensureRunning(environment, bounded)),
      stop: (environment, signal) => run(signal, bounded => manager.stop(environment, bounded), true),
    } }))
    yield ctx.effect(() => async () => {
      lifetime.abort(new Error('Security environment provider disposed'))
      await Promise.allSettled([...pending])
      const owned = controller.options.environments.filter(environment => manager.owns(environment.id))
      await controller.releaseEnvironments(owned.map(environment => environment.id), async () => {
        const results = await Promise.allSettled(owned.filter(environment => manager.owns(environment.id))
          .map(environment => manager.stop(environment, new AbortController().signal)))
        const failures = results.flatMap((result) => {
          if (result.status === 'fulfilled') return []
          const reason: unknown = result.reason
          return [reason]
        })
        if (failures.length) throw new AggregateError(failures, 'Security environment cleanup failed')
      })
      await Promise.allSettled([...pending])
    })
  })
}
