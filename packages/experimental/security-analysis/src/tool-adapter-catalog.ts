/** Fixed model-facing operations and role admission for external analysis tools. @module */
import type { ToolDefinition } from './tool-definitions.ts'
import type { ToolboxInventory } from './toolbox-types.ts'
import type { SecurityEnvironment } from './workbench/providers.ts'

/** Read-only file metadata adapters eligible for task placement and exact historical reuse. */
export const offlineMetadataTools: ReadonlySet<string> = new Set(['file', 'strings', 'readelf', 'nm', 'apk', 'wasm'])

/** Bundled readers operate on immutable artifacts without starting an environment or probing a launcher. */
export const artifactReaders: ReadonlySet<string> = new Set(['apk', 'wasm'])

/** Each adapter accepts task parameters, never an executable or command program. */
export const staticToolAdapters = [
  { id: 'apk', operations: ['inventory'], description: 'List bounded APK members without extracting them.', parameters: {} },
  { id: 'wasm', operations: ['overview', 'functions', 'calls', 'instructions'],
    description: 'Inspect WebAssembly without execution. Overview lists imports and exports. Functions maps module indices to bodies. Inspect call sites or instruction offsets in one function. Indirect targets remain unresolved.',
    parameters: {
      functionIndex: { type: 'integer', description: 'Module function index, including imported functions. Required for calls and instructions.' },
      offset: { type: 'integer', description: 'Zero-based row in this query. Continue with nextQueryOffset.' },
      limit: { type: 'integer', description: 'Maximum rows to collect.' },
    } },
  { id: 'analysis', operations: ['android-fingerprint', 'android-api', 'kotlin-names', 'native-triage', 'native-xref-paths', 'android-callchain'],
    description: 'Derive located candidates from saved same-asset adapter evidence using bundled scripts.',
    parameters: { evidenceIds: { type: 'array', items: { type: 'string' }, required: true },
      seed: { type: 'string', description: 'Exact method descriptor or hexadecimal virtual address for graph operations.' },
      direction: { type: 'string', enum: ['callers', 'callees'], description: 'Graph traversal direction.' },
      maxDepth: { type: 'integer', description: 'Maximum graph edges per path, required for graph operations.' } } },
  { id: 'radare2', operations: ['identity', 'functions', 'imports', 'exports', 'symbols', 'strings', 'xrefs-to', 'xrefs-from', 'disassemble', 'batch'],
    description: 'Inspect binary metadata, functions, references or local disassembly. Batch related queries in one process.',
    parameters: { address: { type: 'string', description: 'Hexadecimal virtual address, for example 0x401000.' },
      count: { type: 'integer', description: 'Maximum instructions for disassembly.' },
      queries: { type: 'array', description: 'For batch only: fixed operations in one r2 process with analysis once. Each query supports operation, address, count, offset, limit, and a literal JSON substring filter. Pages retain total and nextOffset; reuse saved raw results where available. Collection truncation requires narrower queries.',
        items: { type: 'object', properties: { operation: { type: 'string', required: true, enum: ['identity', 'functions', 'imports', 'exports', 'symbols', 'strings', 'xrefs-to', 'xrefs-from', 'disassemble'] },
          address: { type: 'string' }, count: { type: 'integer' }, offset: { type: 'integer' }, limit: { type: 'integer' }, filter: { type: 'string' } }, additionalProperties: false } } } },
  { id: 'r2ghidra', operations: ['decompile'], description: 'Get single-function pseudocode at a known virtual address through radare2. No reusable Ghidra project.',
    parameters: { address: { type: 'string', required: true } } },
  { id: 'ghidra-headless', operations: ['identity', 'functions', 'imports', 'exports', 'strings', 'decompile', 'disassemble', 'xrefs-to', 'xrefs-from'],
    description: 'Use a reusable Ghidra project for related functions, references, disassembly and pseudocode. Initial import and analysis cost more than a lookup. Keep analysis parameters identical to reuse the project. Changes select a separate project. Corrections affect only its private database.',
    parameters: { address: { type: 'string', description: 'Exact Ghidra address, such as 0x401000 or EXTERNAL:1. Preserve any address-space prefix.' },
      offset: { type: 'integer', description: 'First matching observation; defaults to zero.' },
      limit: { type: 'integer', description: 'Maximum observations to collect.' },
      filter: { type: 'string', description: 'Literal substring of a structured observation.' },
      count: { type: 'integer', description: 'Maximum instructions for disassembly.' },
      analysis: { type: 'object', description: 'Optional import and analysis settings. Omit for ordinary executable auto-detection. Reuse identical settings for subsequent queries of this analysis.', additionalProperties: false,
        properties: {
          import: { type: 'object', description: 'Loader selection. Raw requires explicit languageId, compilerSpecId, baseAddress and entryAddress; COM and DOL use their fixed layouts.', additionalProperties: false,
            properties: { format: { type: 'string', required: true, enum: ['auto', 'raw', 'dos-com', 'gamecube-dol'] },
              languageId: { type: 'string', description: 'Installed Ghidra language ID; for example x86:LE:64:default.' },
              compilerSpecId: { type: 'string', description: 'Compiler specification ID; requires languageId.' },
              baseAddress: { type: 'string', description: 'Raw file load address in hexadecimal.' },
              entryAddress: { type: 'string', description: 'Raw code entry address in hexadecimal within the loaded bytes.' } } },
          disabledAnalyzers: { type: 'array', items: { type: 'string' }, description: 'Exact auto-analyzer names to disable before analysis; unknown names fail.' },
          seeds: { type: 'array', description: 'Known code, function entries or labels applied before analysis.',
            items: { type: 'object', additionalProperties: false, properties: {
              kind: { type: 'string', required: true, enum: ['function', 'code', 'label'] },
              address: { type: 'string', required: true, description: 'Exact 0x-prefixed hexadecimal address.' },
              name: { type: 'string', description: 'Required for labels, optional for functions, absent for code.' } } } },
          corrections: { type: 'object', additionalProperties: false, description: 'Explicit analysis repairs; omitted switches are disabled.',
            properties: { noReturn: { type: 'boolean', description: 'Repair contradicted no-return flags and affected callers.' },
              mipsSoftFloat: { type: 'boolean', description: 'Apply the MIPS O32 soft-float calling convention to an eligible ELF.' },
              riscvAbi: { type: 'string', enum: ['ilp32'], description: 'Apply the RV32 ILP32 calling convention to an eligible ELF.' } } },
        } },
    } },
  { id: 'tshark', operations: ['summary', 'packets'], description: 'Query an imported PCAP/PCAPNG file. Never opens a live capture interface.',
    parameters: { filter: { type: 'string', description: 'Wireshark display filter.' },
      fields: { type: 'array', items: { type: 'string' }, description: 'Packet fields, such as frame.number, ip.src and tcp.port.' },
      count: { type: 'integer', description: 'Maximum input packets decoded.' } } },
  { id: 'jadx', operations: ['decompile', 'manifest', 'callgraph'], description: 'Inspect an imported APK, DEX or JAR; manifest decodes APK resources only. callgraph exports resolved application method relations and JSON method details (requires JADX --call-graph support); external and dynamic calls are not complete.',
    parameters: { className: { type: 'string' } } },
  { id: 'file', operations: ['identity'], description: 'Identify an imported file using its contents.', parameters: {} },
  { id: 'strings', operations: ['strings'], description: 'Read printable strings with byte offsets.',
    parameters: { minLength: { type: 'integer' }, encoding: { type: 'string', enum: ['ascii', 'utf16le'] } } },
  { id: 'readelf', operations: ['headers', 'sections', 'symbols', 'dynamic'], description: 'Inspect ELF headers and named tables.', parameters: {} },
  { id: 'objdump', operations: ['headers', 'disassemble'], description: 'Inspect object headers or disassemble a bounded address range.',
    parameters: { startAddress: { type: 'string' }, endAddress: { type: 'string' } } },
  { id: 'nm', operations: ['symbols'], description: 'List object symbols and their addresses.', parameters: {} },
] as const

/** Model capability, operator route and prerequisites for one read-only interface. */
export interface ToolAdapterDefinition {
  id: string
  toolName: string
  provider: 'tool-adapter' | 'android' | 'packet-capture'
  operations: readonly string[]
  description: string
  parameters: Readonly<Record<string, unknown>>
  bindingId: string
  installationIds: readonly string[]
  probeIds: readonly string[]
  environmentKinds: readonly SecurityEnvironment['kind'][]
  requiresDevice: boolean
}

/** Existing providers retain their own output formats, role checks and execution lifetime. */
export const toolAdapters = [
  ...staticToolAdapters.map(adapter => ({ ...adapter, toolName: 'security_' + adapter.id.replaceAll('-', '_'), provider: 'tool-adapter' as const,
    bindingId: adapter.id === 'r2ghidra' ? 'radare2' : adapter.id === 'analysis' ? 'python' : adapter.id,
    installationIds: artifactReaders.has(adapter.id) ? [] : [adapter.id === 'r2ghidra' ? 'radare2' : adapter.id === 'analysis' ? 'python' : adapter.id],
    probeIds: artifactReaders.has(adapter.id) ? [] : adapter.id === 'analysis' ? ['python'] : adapter.id === 'r2ghidra' ? ['radare2', 'r2ghidra'] : [adapter.id],
    environmentKinds: ['local', 'docker'] as const, requiresDevice: false })),
  { id: 'adb', toolName: 'security_adb', provider: 'android', bindingId: 'adb',
    operations: ['device', 'packages', 'package-info'],
    description: 'Inspect the operator-selected Android device and installed packages. Does not accept shell commands or change the device.',
    parameters: { packageName: { type: 'string', description: 'Package identity required for package-info.' } },
    installationIds: ['adb'], probeIds: ['adb'], environmentKinds: ['local', 'android'], requiresDevice: true },
  { id: 'packet-capture', toolName: 'security_packet_capture', provider: 'packet-capture', bindingId: 'packet-capture',
    operations: ['summary', 'packets'], description: 'Decode Wi-Fi or BLE records from an imported PCAP/PCAPNG. Never opens a live interface.',
    parameters: { protocol: { type: 'string', required: true, enum: ['wifi', 'ble'] },
      filter: { type: 'string', description: 'TShark display filter.' }, maxPackets: { type: 'integer' },
      maxDecodeBytes: { type: 'integer' } },
    installationIds: ['python', 'tshark'], probeIds: ['python', 'tshark'], environmentKinds: ['local'], requiresDevice: false },
] as const satisfies readonly ToolAdapterDefinition[]

/** Check execution support without treating detection results as permission.
 * @param adapter - Implemented capability.
 * @param environment - Operator-owned execution world.
 * @returns whether this adapter supports the environment's transport.
 */
export function supportsAdapterEnvironment(adapter: ToolAdapterDefinition, environment: Pick<SecurityEnvironment, 'kind' | 'externalContainer'>): boolean {
  return !environment.externalContainer && adapter.environmentKinds.includes(environment.kind)
}

/** Resolve the shared installation of a dedicated adapter.
 * @param id - Adapter identity.
 * @returns installation identity; unknown adapters are rejected.
 */
export function adapterInstallation(id: string): string {
  if (!staticToolAdapters.some(tool => tool.id === id)) throw new Error('Unknown static tool adapter: ' + id)
  return id === 'r2ghidra' ? 'radare2' : id === 'analysis' ? 'python' : id
}

/** Project task-facing capabilities without executable discovery or launcher configuration.
 * @param tool - Operator catalog definition.
 * @param details - Whether to include the invocation guide.
 * @param native - Include the existing advanced workflow instead of the dedicated interface.
 * @returns model-facing definition, retaining legacy workflows for tools without an adapter.
 */
export function modelToolDefinition(tool: ToolDefinition, details: boolean, native = false): object {
  const adapter = toolAdapters.find(item => item.id === tool.id)
  const brief = { id: tool.id, label: tool.label, description: adapter?.description ?? tool.description,
    tags: tool.tags, dependency: tool.dependency, provider: tool.provider, skills: tool.skills }
  if (!adapter) return details ? tool : { ...brief, invocation: tool.invocation }
  if (native) return { ...(details ? tool : { ...brief, invocation: tool.invocation }),
    adapter: { toolName: adapter.toolName, operations: [...adapter.operations] } }
  return { ...brief, invocation: 'adapter', toolName: adapter.toolName, operations: [...adapter.operations],
    supportedEnvironments: [...adapter.environmentKinds], externalContainer: false,
    ...(details ? { guide: adapter.description + ' Call ' + adapter.toolName
      + ' with an imported asset and semantic parameters. Installation and execution environment are managed by the operator. Use this interface for the listed operations in supported environments.'
      + ' For other operations or an external container, request security_capabilities details with native: true and security_environment with native: true; existing native workflows remain available. Report adapter failures or coverage limits before choosing another method; retain failed evidence and preserve the selected executable and environment.' } : {}) }
}

/** Remove launch configuration from model inventory rows backed by dedicated adapters.
 * @param inventory - Operator installation observations.
 * @param options - Native workflow selection and external-container ownership.
 * @returns task-facing health without launch arguments for adapted tools.
 */
export function modelToolInventory(inventory: ToolboxInventory,
  options: { native?: boolean; externalContainer?: boolean } = {}): object {
  return { ...inventory, tools: inventory.tools.map((tool) => {
    const adapter = toolAdapters.find(adapter => adapter.id === tool.id
      && adapter.environmentKinds.some(kind => kind === inventory.kind))
    return !options.native && !options.externalContainer && adapter
      ? { id: tool.id, status: tool.status, version: tool.version, dependency: tool.dependency,
        toolName: adapter.toolName,
        detail: tool.status === 'available'
          ? 'Installation check passed. See security_capabilities for adapter configuration. For native launch details, request native: true.'
          : [tool.detail, 'Check this tool and its dependencies in operator tool settings.'].filter(Boolean).join('\n') }
      : tool
  }) }
}

/** Reduce one measured text field to its first line within a fixed width.
 * @param text - complete measured field.
 * @returns first line, trimmed to 160 characters.
 */
function firstLine(text: string): string {
  return text.split(/\r?\n/u, 1).join('').slice(0, 160)
}

/**
 * Compact a measured inventory to environment health and per-tool identity when
 * the complete projection exceeds the model output budget. Launch
 * configuration, locations and sources stay reachable through narrowed
 * toolId or toolIds queries, which return one tool's full row.
 * @param inventory - Operator installation observations.
 * @returns budget-stable projection keeping kind, runtime, workdir and each
 *   tool's id, status, dependency, version line and failure detail.
 */
export function compactToolInventory(inventory: ToolboxInventory): object {
  return {
    environmentId: inventory.environmentId, kind: inventory.kind, runtime: inventory.runtime,
    detail: firstLine(inventory.detail), checkedAt: inventory.checkedAt, workdir: inventory.workdir,
    ...(inventory.containerId === undefined ? {} : { containerId: inventory.containerId }),
    compact: 'The complete inventory exceeded the output budget; query toolId or toolIds for each tool\'s full entry and launch configuration',
    tools: inventory.tools.map(tool => ({
      id: tool.id, status: tool.status, ...(tool.dependency === undefined ? {} : { dependency: tool.dependency }),
      version: firstLine(tool.version),
      ...tool.architecture ? { architecture: tool.architecture } : {},
      ...(tool.status === 'available' ? {} : { detail: firstLine(tool.detail) }),
    })),
  }
}

/** Match a registered adapter tool without interpreting model command text.
 * @param name - DSH tool name.
 * @returns catalog identity, or undefined for other tools.
 */
export function adapterToolId(name: string): string | undefined {
  return toolAdapters.find(tool => name === tool.toolName)?.id
}

/** Admit only declared read-only operations for the caller's analysis role.
 * @param role - durable role.
 * @param operation - resolved adapter operation.
 * @returns whether the role may collect this observation.
 */
export function canUseAdapter(role: string, operation: string): boolean {
  const [id, action] = operation.split('.')
  const tool = toolAdapters.find(item => item.id === id)
  if (!tool || !tool.operations.some(item => item === action) || ['researcher', 'reviewer'].includes(role)) return false
  if (id === 'packet-capture' || id === 'apk' || id === 'analysis') return role !== 'web-analyst' || id === 'packet-capture'
  if (role === 'web-analyst') return id === 'tshark'
  if (role === 'reconnaissance' && id === 'wasm') return action === 'overview' || action === 'functions'
  if (id === 'adb') return true
  if (role !== 'reconnaissance') return true
  return id === 'tshark' || ['identity', 'headers', 'sections', 'symbols', 'dynamic', 'functions', 'imports', 'exports', 'strings'].includes(action ?? '')
}
