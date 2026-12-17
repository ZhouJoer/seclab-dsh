/** Structured installation diagnostics shared by the toolbox and CLI. @module */
import type { ToolDefinition } from './tool-definitions.ts'
import type { ToolboxEnvironment, ToolboxTool } from './toolbox-types.ts'
import type { SecurityEnvironment } from './workbench/providers.ts'

/** Select the operating system used for installation compatibility.
 * @param environment - configured tool environment.
 * @returns Linux for container tools or the Host platform for Host executables.
 */
export function toolboxPlatform(environment: SecurityEnvironment): string {
  return environment.kind === 'docker' ? 'linux' : process.platform
}

/** Exclude the Host Docker launcher from tools that run inside a container.
 * @param environment - selected execution environment.
 * @param tools - catalog entries in display or probe order.
 * @returns tools belonging to the selected runtime.
 */
export function inventoryTools(environment: SecurityEnvironment, tools: ToolDefinition[]): ToolDefinition[] {
  return environment.kind === 'docker' ? tools.filter(tool => tool.id !== 'docker') : tools
}

/** Describe environment actions without acquiring a runtime or changing its state.
 * @param environment - configured execution world.
 * @returns ownership and supported operator actions.
 */
export function toolboxEnvironment(environment: SecurityEnvironment): ToolboxEnvironment {
  const management = environment.externalContainer ? 'external-container'
    : environment.kind === 'docker' ? 'managed-container' : environment.kind === 'android' ? 'device' : 'local'
  return { id: environment.id, label: environment.label, kind: environment.kind, management, platform: toolboxPlatform(environment),
    actions: management === 'managed-container' ? ['inspect', 'start', 'stop', 'install']
      : management === 'device' ? ['inspect'] : ['inspect', 'install'] }
}

/** Attach prerequisite observations while retaining the original probe diagnostics.
 * @param row - measured or unchecked installation.
 * @param definition - version requirements and integration declaration.
 * @returns the row with structured checks; incompatible versions cannot be available.
 */
export function toolHealth(row: ToolboxTool, definition: ToolDefinition): ToolboxTool {
  const checks: NonNullable<ToolboxTool['checks']> = [{ kind: 'installation',
    status: row.status === 'available' ? 'passed' : row.status === 'not-checked' ? 'unknown' : 'failed',
    code: row.reason ?? (row.status === 'available' ? 'detected' : 'unchecked'), detail: row.detail }]
  const requirement = definition.compatibility
  if (row.id === 'cdb') {
    checks.push({ kind: 'compatibility', status: 'unknown', code: row.architecture ? 'target-architecture-unchecked' : 'architecture-unknown',
      detail: row.architecture ? 'CDB: ' + row.architecture + '. Target architecture has not been matched.' : 'CDB architecture was not established.' })
  } else if (row.id === 'ghidra-headless') {
    checks.push({ kind: 'compatibility', status: row.status === 'available' ? 'passed' : 'unknown',
      code: row.status === 'available' ? 'compatible-jdk' : 'jdk-compatibility-unverified', detail: row.version || row.detail })
  } else if (row.status === 'available' && requirement) {
    const match = /(?:^|\s|["v])(\d+)\.(\d+)(?:\.\d+)?/u.exec(row.version)
    const major = match ? Number(match[1]) : undefined
    const compatible = major !== undefined && (requirement.minimumMajor === undefined || major >= requirement.minimumMajor)
      && (requirement.maximumMajor === undefined || major <= requirement.maximumMajor)
    checks.push({ kind: 'compatibility', status: major === undefined ? 'unknown' : compatible ? 'passed' : 'failed',
      code: major === undefined ? 'version-unresolved' : compatible ? 'compatible' : 'incompatible-version',
      detail: row.version })
    if (!compatible) {
      row = { ...row, status: 'error', reason: 'incompatible-version',
        detail: major === undefined ? 'Cannot establish the required tool version; select a supported installation.'
          : 'Tool version is outside the declared supported range; select a compatible installation.' }
    }
  } else checks.push({ kind: 'compatibility', status: requirement ? 'unknown' : 'not-required',
    code: requirement ? 'installation-required' : 'no-version-constraint', detail: '' })
  checks.push({ kind: 'connection', status: definition.provider ? 'unknown' : 'not-required',
    code: definition.provider ? 'connection-not-checked' : 'local-command', detail: '' },
  { kind: 'target', status: 'unknown', code: 'target-not-checked', detail: '' })
  return { ...row, checks }
}
