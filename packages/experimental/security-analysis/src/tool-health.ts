/** Structured installation diagnostics shared by the toolbox and CLI. @module */
import type { ToolDefinition } from './tool-definitions.ts'
import type { ToolboxEnvironment, ToolboxInventory, ToolboxTool } from './toolbox-types.ts'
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

/** Explain the lifecycle action that follows one runtime observation to the model.
 * @param environment - environment ownership and lifecycle support.
 * @param inventory - current measured runtime state.
 * @returns task-facing action without changing the runtime or installation state.
 */
export function toolboxRuntimeAction(environment: ToolboxEnvironment, inventory: ToolboxInventory): string {
  if (inventory.runtime === 'ready') return 'No runtime lifecycle action is required.'
  if (inventory.runtime === 'unavailable')
    return 'Resolve the Docker or transport failure described in detail before runtime execution.'
  if (inventory.runtime === 'unchecked')
    return 'Run a fresh health check before relying on this runtime. Health checks do not start containers.'
  if (environment.management === 'managed-container')
    return 'Submit the required plan and call security_execute. After approval, supported mining and adapter execution starts this managed container automatically; do not ask the operator to start it.'
  if (environment.management === 'external-container')
    return 'Ask the external container owner to start it, then run a fresh health check.'
  return 'Ask the runtime owner to start it, then run a fresh health check.'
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
