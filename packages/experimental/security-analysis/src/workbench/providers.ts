/** Environment and analysis providers used by the security service. @module */
import type { ArtifactStore } from './artifacts.ts'
import type { AnalysisOperation, Asset, Evidence } from './model.ts'
import type { ToolboxInventory } from '../toolbox-types.ts'
import type { HttpSummary } from '../http-model.ts'

/** Operator-configured tool location. */
export interface ToolInstallation {
  /** Private Host temporary directory for this executable; never changes global environment variables. */
  temporaryDirectory?: string | undefined
  /** Provider-facing tool identity within one environment. */
  id: string
  /** Host executable or executable path inside the selected container. */
  command: string
  /** Interpreter or launcher arguments prepended to every invocation, including version queries. */
  prefixArgs?: string[]
  /** Fixed arguments for reporting the installed version, without a shell. */
  versionArgs: string[]
  /** Operator-recorded origin of the installation. */
  source: string
}
/** An operator-selected execution environment; container images never silently change. */
export interface SecurityEnvironment {
  /** Stable identity used in project scope and execution leases. */
  id: string
  /** Local process, Docker container or selected Android device. */
  kind: 'local' | 'docker' | 'android'
  /** Operator-facing environment name. */
  label: string
  /** Absolute Host directory available as the analysis workspace. */
  cwd: string
  /** Explicit adb/Frida device identity for Android operations. */
  deviceId?: string
  /** Exact local Docker image reference; missing images are not downloaded. */
  image?: string
  /** Existing container managed outside DSH, on the configured Docker endpoint. */
  externalContainer?: {
    /** Docker container name or ID; DSH never starts, stops or removes it. */
    name: string
    /** Absolute POSIX directory in the container; Host paths are not mounted or translated. */
    workdir: string
  } | undefined
  /** Installed tool declarations, independent of current runtime readiness. */
  tools: ToolInstallation[]
  /** Local-only extra executable search roots for undeclared catalog tools. */
  discovery?: {
    /** Absolute Host directories searched when a catalog tool has no declaration. */
    searchDirs: string[]
  } | undefined
  /** Runtime-only immutable image identity measured by the environment manager. */
  resolvedImageId?: string
  /** Runtime-only container identity owned by the environment manager. */
  containerId?: string
  /** Runtime-only Host directory mounted for immutable inputs and analysis output. */
  exchangeRoot?: string
  /** Runtime target measured from a project-owned laboratory. */
  webTarget?: {
    /** Origin sent as the HTTP Host header. */
    origin: string
    /** Target generation renewed after every start. */
    instanceId: string
    /** Exclusive internal Docker network name. */
    networkId: string
    /** Measured target IPv4 address. */
    address: string
    /** Durable owner label of this laboratory. */
    laboratoryId: string
    /** Target container name owned by the manager. */
    target: string
    /** Immutable target image identity. */
    targetImageId: string
  }
  /** Immutable build capability manifest, populated by managed provisioning. */
  manifest?: {
    /** Versioned build recipe identity. */
    recipe: string
    /** Immutable tool image identity. */
    imageId: string
    /** Measured package versions and capability results. */
    tools: Record<string, string>
    /** Template or module versions when an execution provider is available. */
    templates: Record<string, string>
  }
}
/** Environment readiness is distinct from tool installation. */
export interface EnvironmentStatus {
  id: string
  ready: boolean
  diagnostics: string[]
  tools: { id: string; available: boolean; version: string; source: string }[]
}
/** Complete bounded provider result before evidence ingestion. */
export interface AnalysisResult {
  /** Sanitized HTTP step metadata; complete observations remain in bytes. */
  http?: HttpSummary
  bytes: Uint8Array
  mediaType: string
  summary: string
  incomplete: boolean
  toolVersion: string
  /** Failure still carries all collected observations. */
  failure?: string
  /** Settled cleanup facts, independent of the command exit status. */
  cleanup?: string
  /** Distinguishes static observations, offline simulations and physical devices. */
  method?: 'static' | 'simulation' | 'device'
  /** Whether this observation contains implementation material or only discovery clues. */
  observationKind?: 'inventory' | 'implementation'
}
/** One admitted operation's resources and cancellation lifetime. */
export interface AnalysisContext {
  /** Scoped, same-asset evidence requested by the provider; never arbitrary artifact paths. */
  inputEvidence?: readonly Evidence[]
  environment: SecurityEnvironment
  asset: Asset
  artifacts: ArtifactStore
  signal: AbortSignal
  durationMs: number
  maxOutputBytes: number
}
/** Replaceable analysis implementation; resolve cannot execute external actions. */
export interface AnalysisProvider {
  id: string
  operations: readonly string[]
  /** Release resident programs after operations in an environment have settled; absent providers own no resident programs.
   * @param environmentId - environment being stopped or released.
   * @returns completion after owned processes release their leases.
   */
  closeEnvironment?(environmentId: string): Promise<void>
  /** Release resident programs after a project has stopped; absent providers own no resident programs.
   * @param projectId - stopped project whose admitted operations have settled.
   * @returns completion after owned processes release their leases.
   */
  closeProject?(projectId: string): Promise<void>
  /** Declare retained inputs before execution; the controller validates visibility and asset identity.
   * @param request - proposed semantic operation.
   * @returns evidence identities required by this operation.
   */
  inputEvidenceIds?(request: AnalysisOperation): readonly string[]
  /** Identify the analysis tools, excluding launchers and health probes.
   * @param request - resolved operation.
   * @returns catalog tool identities attributed to this request.
   */
  activityTools?(request: AnalysisOperation): string[]
  /** Model-visible parameter and prerequisite guidance; omitted providers require separate documentation. */
  inputGuide?: string
  /**
   * Identify the actual shared analysis resource.
   * @param request - admitted operation.
   * @param asset - measured input.
   * @returns exclusive instance key, or null for immutable reads and disposable per-run resources.
   */
  resourceKey?(request: AnalysisOperation, asset: Asset): string | null
  /**
   * Validate and resolve provider-specific inputs before approval.
   * @param request - caller proposal.
   * @param context - fixed asset, environment and limits.
   * @returns exact operation whose complete content will be approved.
   */
  resolve(request: AnalysisOperation, context: AnalysisContext): AnalysisOperation
  /**
   * Save provider-owned script dependencies before the plan is shown for approval.
   * @param request - proposed immutable artifacts.
   * @param context - admitted preparation resources; no target execution is allowed.
   * @returns artifacts and dependency versions that the operator will approve.
   */
  prepare?(request: AnalysisOperation, context: AnalysisContext): Promise<AnalysisOperation>
  /**
   * Execute one admitted request and settle its operation resources.
   * Resident programs remain owned until the provider's close hooks or disposal.
   * @param request - resolved request.
   * @param context - owning execution resources.
   * @returns raw provider observations and completeness metadata.
   */
  run(request: AnalysisOperation, context: AnalysisContext): Promise<AnalysisResult>
}
/** Replaceable environment execution and health implementation. */
export interface EnvironmentProvider {
  kind: SecurityEnvironment['kind']
  /**
   * Inspect configured capabilities without provisioning missing tools.
   * @param environment - explicit environment.
   * @param signal - cancellation lifetime.
   * @returns availability and failure reasons.
   */
  inspect(environment: SecurityEnvironment, signal: AbortSignal): Promise<EnvironmentStatus>
}
/** Reversible registrations reject ambiguous provider ownership. */
export class ProviderRegistry<T extends { id: string }> {
  private readonly values = new Map<string, T>()
  /**
   * Register a provider for this activation.
   * @param provider - unique named implementation.
   * @returns disposer removing exactly this contribution.
   */
  register(provider: T): () => void {
    if (this.values.has(provider.id)) throw new Error('Duplicate security provider: ' + provider.id)
    this.values.set(provider.id, provider)
    return () => {
      if (this.values.get(provider.id) === provider) this.values.delete(provider.id)
    }
  }
  /**
   * Require a configured provider.
   * @param id - exact provider name.
   * @returns the registered provider; missing capabilities fail explicitly.
   */
  get(id: string): T {
    const value = this.values.get(id)
    if (value === undefined) throw new Error('Unavailable security provider: ' + id)
    return value
  }
  /** Discover registered implementations.
   * @returns registered provider identities. */
  list(): string[] {
    return [...this.values.keys()]
  }
}

/** Operator-facing environment lifecycle implemented outside the domain owner. */
export interface EnvironmentManager {
  /** Inspect Windows interfaces without opening devices.
   * @param environment - selected deployment. @param signal - cancellation.
   * @returns separate prerequisite observations, never capture readiness.
   */
  devices(environment: SecurityEnvironment, signal: AbortSignal): Promise<import('../device-types.ts').DeviceInventory>
  /**
   * @param environment - configured world.
   * @param signal - cancellation.
   * @param toolIds - optional tool selection.
   * @returns optional tool inventory and runtime health.
   */
  inventory(environment: SecurityEnvironment, signal: AbortSignal, toolIds?: readonly string[]): Promise<ToolboxInventory>
  /** @param environment - configured world. @param signal - cancellation. @returns health details. */
  inspect(environment: SecurityEnvironment, signal: AbortSignal): Promise<EnvironmentStatus>
  /** @param environment - configured world. @param signal - cancellation. @returns owned runtime identity. */
  start(environment: SecurityEnvironment, signal: AbortSignal): Promise<string>
  /** Admit one execution: adopt this deployment's leftover container, restart a stopped one, or start fresh.
   * @param environment - configured world. @param signal - cancellation.
   * @returns owned runtime identity, running for the caller. */
  ensureRunning(environment: SecurityEnvironment, signal: AbortSignal): Promise<string>
  /** @param environment - configured world. @param signal - cancellation. @returns completion after release. */
  stop(environment: SecurityEnvironment, signal: AbortSignal): Promise<void>
}
