/** Registry-owned analysis capability selection shared by discovery and execution. @module */
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'
import { isSecurityBrowserTool, securityBrowserTools } from './browser-tools.ts'

/** Stable analysis module identity persisted in workbench records. */
export type AnalysisModuleId = Branded<'AnalysisModule'>

/** Persisted module IDs remain open so historical and plugin-owned values can be decoded. */
export const analysisModuleIdSchema = z.string().trim().min(1).max(128)
  .regex(/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/u, 'Invalid analysis module ID')
  .transform(brandString<AnalysisModuleId>)

/** Historical Workbench mining identity; new module discovery excludes it. */
export const LEGACY_MINING_MODULE_ID = analysisModuleIdSchema.parse('mining')

/** Persisted selection; automatic decisions require an explanation, not additional authority. */
export const moduleSelectionSchema = z.object({
  mode: z.enum(['auto', 'manual']),
  modules: z.array(analysisModuleIdSchema).max(4).refine(ids => new Set(ids).size === ids.length, 'Repeated analysis module'),
  reason: z.string().trim().max(500),
}).strict()

/** Saved module preferences and the most recent routing decision. */
export type ModuleSelection = z.infer<typeof moduleSelectionSchema>

/** Provider operations owned by one module. */
export interface AnalysisOperationOwnership {
  /** Registered provider identity. */
  provider: string
  /** Exact operation names owned by the module. */
  operations?: readonly string[] | undefined
  /** Operation prefixes owned by the module. */
  prefixes?: readonly string[] | undefined
  /** Whether every operation of this provider belongs to the module. */
  all?: boolean | undefined
}

/** JSON-safe module metadata returned to model and Web clients. */
export interface AnalysisModuleDescriptor {
  /** Stable persisted identity. */
  id: AnalysisModuleId
  /** Descriptor revision locked by the contributing plugin. */
  version: string
  /** Cold-readable model description. */
  description: string
  /** Entry method supplied when this module is selected. */
  entrySkill: string
  /** Methods associated with this module. */
  skills: readonly string[]
  /** Catalog tool identities associated with this module. */
  tools: readonly string[]
  /** Exact model tool names owned by this module. */
  modelTools: readonly string[]
  /** Packaged analysis scripts associated with this module. */
  scripts: readonly string[]
  /** Provider operation ownership used for execution admission. */
  providerOperations: readonly AnalysisOperationOwnership[]
  /** Modules that must already be registered and active. */
  dependencies: readonly AnalysisModuleId[]
  /** UI fallback copy supplied by the module owner. */
  ui: { label: string; description: string }
  /** Historical descriptors remain readable but are excluded from active discovery and new selection. */
  status: 'active' | 'historical'
}

/** Browser-safe active module fields returned by configuration and discovery. */
export type AnalysisModule = AnalysisModuleDescriptor

const descriptorSchema = z.object({
  id: analysisModuleIdSchema,
  version: z.string().trim().min(1).max(64),
  description: z.string().trim().min(1).max(1000),
  entrySkill: z.string().trim().min(1).max(128),
  skills: z.array(z.string().trim().min(1).max(128)),
  tools: z.array(z.string().trim().min(1).max(128)),
  modelTools: z.array(z.string().trim().min(1).max(256)),
  scripts: z.array(z.string().trim().min(1).max(128)),
  providerOperations: z.array(z.object({
    provider: z.string().trim().min(1).max(128),
    operations: z.array(z.string().trim().min(1).max(128)).optional(),
    prefixes: z.array(z.string().trim().min(1).max(128)).optional(),
    all: z.boolean().optional(),
  }).strict().superRefine((owner, issue) => {
    if (!owner.all && !owner.operations?.length && !owner.prefixes?.length)
      issue.addIssue({ code: 'custom', message: 'Provider ownership must name operations, prefixes, or all operations' })
  })),
  dependencies: z.array(analysisModuleIdSchema),
  ui: z.object({ label: z.string().trim().min(1).max(200), description: z.string().trim().min(1).max(1000) }).strict(),
  status: z.enum(['active', 'historical']),
}).strict()

function unique(values: readonly string[], field: string): void {
  if (new Set(values).size !== values.length) throw new Error(`Analysis module has repeated ${field}`)
}

/** Reversible module metadata registry; it never owns provider implementations or product state. */
export class AnalysisModuleRegistry {
  private readonly values = new Map<AnalysisModuleId, AnalysisModuleDescriptor>()

  /**
   * Register one complete descriptor after its dependencies.
   * @param descriptor - JSON-safe module ownership and discovery metadata.
   * @returns disposer removing exactly this contribution.
   */
  register(descriptor: AnalysisModuleDescriptor): () => void {
    const parsed = descriptorSchema.parse(descriptor)
    if (this.values.has(parsed.id)) throw new Error(`Duplicate analysis module: ${parsed.id}`)
    unique(parsed.skills, 'skills'); unique(parsed.tools, 'tools'); unique(parsed.modelTools, 'model tools')
    unique(parsed.scripts, 'scripts'); unique(parsed.dependencies, 'dependencies')
    for (const dependency of parsed.dependencies) {
      const target = this.values.get(dependency)
      if (target?.status !== 'active') throw new Error(`Analysis module ${parsed.id} requires unavailable module ${dependency}`)
    }
    const stored = structuredClone(parsed)
    this.values.set(stored.id, stored)
    return () => {
      if (this.values.get(stored.id) === stored) this.values.delete(stored.id)
    }
  }

  /** Require a registered active or historical descriptor.
   * @param id - persisted module identity.
   * @returns detached descriptor.
   */
  get(id: AnalysisModuleId): AnalysisModuleDescriptor {
    const descriptor = this.find(id)
    if (!descriptor) throw new Error(`Unavailable analysis module: ${id}`)
    return descriptor
  }

  /** Read a registered active or historical descriptor when it remains available.
   * @param id - persisted module identity.
   * @returns detached descriptor, or undefined after its owner unloads.
   */
  find(id: AnalysisModuleId): AnalysisModuleDescriptor | undefined {
    const descriptor = this.values.get(id)
    return descriptor === undefined ? undefined : structuredClone(descriptor)
  }

  /** Discover active descriptors in registration order.
   * @returns detached module metadata for new tasks.
   */
  list(): AnalysisModuleDescriptor[] {
    return [...this.values.values()].filter(module => this.hasActive(module.id)).map(module => structuredClone(module))
  }

  /** Check whether a persisted identity is available for new selection.
   * @param id - module identity.
   * @returns true only for an active descriptor whose dependencies remain active.
   */
  hasActive(id: AnalysisModuleId): boolean {
    const descriptor = this.values.get(id)
    return descriptor?.status === 'active' && descriptor.dependencies.every(dependency => this.values.get(dependency)?.status === 'active')
  }

  /** Validate a new selection while historical rows remain independently decodable.
   * @param selection - selection entering a mutation path.
   * @param allowHistorical - whether a compatibility-only caller may retain historical IDs.
   */
  validateSelection(selection: ModuleSelection, allowHistorical: boolean = false): void {
    for (const id of selection.modules) {
      const descriptor = this.values.get(id)
      if (descriptor === undefined || (descriptor.status !== 'active' && !allowHistorical))
        throw new Error(`Analysis module is unavailable for new tasks: ${id}`)
      for (const dependency of descriptor.dependencies)
        if (!selection.modules.includes(dependency)) throw new Error(`Analysis module ${id} requires selected module ${dependency}`)
    }
  }

  /** Resolve operation owners across active and historical descriptors.
   * @param provider - concrete provider identity.
   * @param operation - semantic operation identity.
   * @returns descriptors declaring the operation.
   */
  ownersOfOperation(provider: string, operation: string): AnalysisModuleDescriptor[] {
    return [...this.values.values()].filter((module) => {
      if (provider === 'tool-adapter') {
        const tool = operation.split('.', 1)[0] ?? ''
        if ((tool !== 'analysis' && module.tools.includes(tool)) || module.scripts.includes(operation)) return true
      }
      return module.providerOperations.some(owner => owner.provider === provider && (owner.all === true
        || owner.operations?.includes(operation) === true
        || owner.prefixes?.some(prefix => operation.startsWith(prefix)) === true))
    }).map(module => structuredClone(module))
  }

  /** Resolve exact model-tool owners across active and historical descriptors.
   * @param name - registered model tool name.
   * @returns descriptors declaring that tool.
   */
  ownersOfTool(name: string): AnalysisModuleDescriptor[] {
    const normalized = name.replaceAll('-', '_')
    return [...this.values.values()].filter(module => module.modelTools.includes(name)
      || module.tools.some(id => normalized === 'security_' + id.replaceAll('-', '_')))
      .map(module => structuredClone(module))
  }
}

const moduleId = (value: string): AnalysisModuleId => analysisModuleIdSchema.parse(value)

/** Built-in ordinary module descriptors installed by the Host through effects. */
export const analysisModules: readonly AnalysisModuleDescriptor[] = [
  { id: moduleId('reverse.android'), version: '1', description: 'APK, DEX and JAR: manifest, Java/Kotlin, API and JNI entry points.',
    entrySkill: 'security-android', skills: ['security-android'], tools: ['jadx', 'adb', 'apk', 'analysis'], modelTools: [],
    scripts: ['analysis.android-fingerprint', 'analysis.android-api', 'analysis.kotlin-names', 'analysis.android-callchain'],
    providerOperations: [{ provider: 'android', all: true }], dependencies: [], status: 'active',
    ui: { label: 'Android / JVM reverse analysis', description: 'Inspect Android packages, JVM code, manifests and JNI entry points.' } },
  { id: moduleId('reverse.native'), version: '1', description: 'PE, ELF, WebAssembly, shared libraries and firmware. Static analysis and bounded process observations.',
    entrySkill: 'security-native', skills: ['security-native', 'security-firmware', 'security-dynamic'],
    tools: ['radare2', 'r2ghidra', 'ghidra-headless', 'readelf', 'objdump', 'nm', 'wasm', 'analysis'], modelTools: [],
    scripts: ['analysis.native-triage', 'analysis.native-xref-paths', 'dynamic.module-watch', 'dynamic.function-trace'],
    providerOperations: [{ provider: 'frida', all: true }, { provider: 'debugger', all: true }], dependencies: [], status: 'active',
    ui: { label: 'Native binary / firmware analysis', description: 'Inspect native binaries, firmware, WebAssembly and bounded runtime behavior.' } },
  { id: moduleId('web'), version: '1', description: 'Web source, HTTP APIs and authorized application behavior.',
    entrySkill: 'security-web', skills: ['security-web', 'security-kali'], tools: [], modelTools: [...securityBrowserTools], scripts: [],
    providerOperations: [{ provider: 'web', all: true }, { provider: 'external-web', all: true }], dependencies: [], status: 'active',
    ui: { label: 'Web analysis', description: 'Inspect Web source, HTTP APIs and authorized application behavior.' } },
  { id: moduleId('iot'), version: '1', description: 'Offline captures, MQTT, wireless protocols and device logs.',
    entrySkill: 'security-iot-offline', skills: ['security-iot-offline', 'security-packet-analysis', 'security-mqtt'],
    tools: ['tshark', 'packet-capture'], modelTools: [],
    scripts: ['tshark.wireless', 'tshark.capture-summary', 'tshark.extract-packets', 'mqtt.sessions', 'mqtt.topics'],
    providerOperations: [{ provider: 'packet-capture', all: true }, { provider: 'offline', all: true }], dependencies: [], status: 'active',
    ui: { label: 'IoT / capture analysis', description: 'Inspect packet captures, MQTT, wireless protocols and device logs.' } },
  { id: moduleId('pentest'), version: '1', description: 'Authorized penetration testing through operator-managed Kali environments: network, Web/API, password and wireless scenarios.',
    entrySkill: 'security-kali', skills: ['security-kali', 'security-web'], tools: [], modelTools: [], scripts: [],
    providerOperations: [], dependencies: [], status: 'active',
    ui: { label: 'Penetration testing (Kali)', description: 'Use operator-managed Kali environments for authorized assessment.' } },
]

/** Mining descriptor excluded from ordinary discovery but retained for the dedicated compatibility intake. */
export const legacyMiningAnalysisModule: AnalysisModuleDescriptor = {
  id: LEGACY_MINING_MODULE_ID, version: '1',
  description: 'Dedicated Workbench vulnerability mining retained outside ordinary analysis discovery.',
  entrySkill: 'security-cve-mining', skills: ['security-cve-mining'], tools: ['plan-mining', 'mining-process'],
  modelTools: [], scripts: [], providerOperations: [{ provider: 'mining', all: true }], dependencies: [], status: 'historical',
  ui: { label: 'Dedicated source vulnerability mining', description: 'Compatibility metadata for dedicated Workbench mining tasks.' },
}

/** Create a detached registry with all built-in ordinary and historical descriptors.
 * @returns initialized registry.
 */
export function createBuiltinAnalysisModuleRegistry(): AnalysisModuleRegistry {
  const registry = new AnalysisModuleRegistry()
  for (const descriptor of [...analysisModules, legacyMiningAnalysisModule]) registry.register(descriptor)
  return registry
}

const defaultRegistry = createBuiltinAnalysisModuleRegistry()

/** Resolve absent historical selections without rewriting their records.
 * @param selection - saved selection, if any.
 * @returns independent automatic or manual state.
 */
export function resolveModuleSelection(selection?: ModuleSelection): ModuleSelection {
  return selection ? structuredClone(selection) : { mode: 'auto', modules: [], reason: '' }
}

/** Resolve specialist methods for one task.
 * @param selection - committed task selection.
 * @param registry - active service registry.
 * @returns names to enable for model invocation.
 */
export function moduleSkills(selection?: ModuleSelection, registry: AnalysisModuleRegistry = defaultRegistry): string[] {
  return [...new Set(selection?.modules.flatMap(id => registry.find(id)?.skills ?? []) ?? [])]
}

/** A historical blind mining task keeps rediscovery grounded in registered source.
 * @param selection - committed task selection.
 * @returns whether historical mining is active without research modules.
 */
export function blindMining(selection?: ModuleSelection): boolean {
  const selected = selection?.modules ?? []
  return selected.includes(LEGACY_MINING_MODULE_ID)
    && !selected.includes(moduleId('web')) && !selected.includes(moduleId('pentest'))
}

/** Restrict dedicated tool discovery; common identity and workspace tools remain available.
 * @param name - registered tool name.
 * @param selection - committed task selection.
 * @param registry - active service registry.
 * @returns whether the module permits this tool independently of role and permissions.
 */
export function moduleAllowsTool(name: string, selection?: ModuleSelection,
  registry: AnalysisModuleRegistry = defaultRegistry): boolean {
  if (isSecurityBrowserTool(name)) return selection?.modules.includes(moduleId('web')) === true
  if (name === 'web_search' || name === 'web_fetch') return !blindMining(selection)
  const owners = registry.ownersOfTool(name)
  return !owners.length || owners.some(module => selection?.modules.includes(module.id))
}

/** Filter catalog methods using their declared skill associations.
 * @param tool - catalog identity and associated methods.
 * @param selection - committed task selection.
 * @param registry - active service registry.
 * @returns whether dedicated and skill-associated capability owners are enabled.
 */
export function moduleAllowsDefinition(tool: { id: string; skills: readonly string[] }, selection?: ModuleSelection,
  registry: AnalysisModuleRegistry = defaultRegistry): boolean {
  if (!moduleAllowsTool('security_' + tool.id, selection, registry)) return false
  const owners = registry.list().filter(module => module.skills.some(skill => tool.skills.includes(skill)))
  return !owners.length || owners.some(module => selection?.modules.includes(module.id))
}

/** Enforce module selection at the operation owner, including generic provider calls.
 * @param provider - provider identity.
 * @param operation - semantic operation.
 * @param selection - committed task selection.
 * @param registry - active service registry.
 * @returns whether this operation belongs to an active or historical selected capability.
 */
export function moduleAllowsOperation(provider: string, operation: string, selection?: ModuleSelection,
  registry: AnalysisModuleRegistry = defaultRegistry): boolean {
  const owners = registry.ownersOfOperation(provider, operation)
  return !owners.length || owners.some(module => selection?.modules.includes(module.id))
}
