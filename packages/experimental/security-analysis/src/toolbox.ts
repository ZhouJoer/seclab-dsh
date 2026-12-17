/** Bounded, read-only discovery in the selected execution environment. @module */
import type { Context } from '@deepseek-ai/cordis'
import { SubprocessExecutableNotFoundError } from '@deepseek-ai/dsh-subprocess'
import type { SecurityEnvironment, ToolInstallation } from './workbench/providers.ts'
import { runProcess, requireProcessSuccess, toolInvocation, toolLocation, installation } from './workbench/process.ts'
import type { ToolboxInventory, ToolboxTool } from './toolbox-types.ts'

import { peMachine } from './pe-machine.ts'
import { builtinToolPack } from './builtin-tools.ts'
import { orderTools, type ToolDefinition } from './tool-definitions.ts'
import { resolveCatalog } from './tool-catalog.ts'
import { toolCandidates } from './tool-candidates.ts'
import { probeArguments, probeIdentity } from './tool-probes.ts'
import { inventoryTools, toolHealth, toolboxPlatform } from './tool-health.ts'
export { pythonModuleProbe } from './tool-probes.ts'
/** Built-in definitions; runtime consumers resolve the operator catalog for each request. */
export const toolboxCatalog = builtinToolPack.tools
class MissingContainerTool extends Error {}

/** Configured per-process bounds shared with environment health checks. */
export interface InventoryLimits { durationMs: number; maxOutputBytes: number; graceMs: number }

/** Inspect tools without installing software or starting containers. A failed selected executable is never replaced.
 * @param ctx - Host subprocess service.
 * @param environment - explicit execution world and installation overrides.
 * @param limits - process deadline and output bounds.
 * @param signal - caller cancellation.
 * @param toolIds - optional tool selection; required runtime dependencies are also inspected.
 * @param catalog - captured current definitions; built-ins when omitted.
 * @param searchDirectories - operator-selected local recursive search roots.
 * @returns separate runtime and optional-tool observations.
 */
export async function inspectToolbox(ctx: Context, environment: SecurityEnvironment, limits: InventoryLimits,
  signal: AbortSignal, toolIds?: readonly string[], catalog: readonly ToolDefinition[] = toolboxCatalog,
  searchDirectories: readonly string[] = []): Promise<ToolboxInventory> {
  environment = { ...environment, tools: structuredClone(environment.tools) }
  const resolved = resolveCatalog([{ ...builtinToolPack, tools: [...catalog], collections: [] }], environment.tools)
  const entries = inventoryTools(environment, orderTools(resolved.tools, toolIds))
  const platform = toolboxPlatform(environment)
  const inventory: ToolboxInventory = { environmentId: environment.id, kind: environment.kind,
    runtime: 'ready', detail: '', checkedAt: Date.now(), ...toolLocation(environment), tools: [] }
  const container = inventory.containerId
  const run = async (tool: ToolInstallation, args: string[]) => {
    const selected = environment.tools.find(item => item.id === tool.id)
    const tools = [...environment.tools.filter(item => item.id !== tool.id), { ...selected, ...tool }]
    const result = await runProcess(ctx, { ...environment, tools }, tool.id, args, { ...limits, signal, stopContainerOnAbort: false })
    const missingCommand = [result.stdout, result.stderr].some(output =>
      output.startsWith('OCI runtime exec failed: exec failed: ') &&
      output.includes(`exec: ${JSON.stringify(tool.command)}: executable file not found in $PATH`))
    if (environment.kind === 'docker' && tool.id !== 'docker' && !result.timedOut && !result.cancelled &&
      !result.truncated && result.signal === null && (result.exitCode === 126 || result.exitCode === 127) && missingCommand)
      throw new MissingContainerTool(JSON.stringify(result))
    requireProcessSuccess(result)
    if (result.truncated) throw new Error('Tool inventory output exceeded its limit')
    return (result.stdout || result.stderr).trim()
  }
  if (environment.kind === 'docker') {
    try {
      const docker = environment.tools.find(tool => tool.id === 'docker')
      if (!docker) throw new Error('Docker command is not configured')
      await run(docker, ['info', '--format', '{{.ServerVersion}}'])
      if (!container || await run(docker, ['inspect', '--format', '{{.State.Running}}', container]) !== 'true') inventory.runtime = 'stopped'
    } catch (error) {
      signal.throwIfAborted()
      inventory.runtime = 'unavailable'
      inventory.detail = error instanceof Error ? error.message : String(error)
    }
  }
  for (const entry of entries) {
    signal.throwIfAborted()
    const configured = environment.tools.find(tool => tool.id === entry.id)
    const row: ToolboxTool = { id: entry.id, category: entry.category, status: 'not-checked',
      command: configured?.command ?? '', location: '', version: '', source: configured?.source ?? 'PATH',
      detail: '', reason: 'unchecked', configured: configured !== undefined, installUrl: entry.url, invocation: entry.invocation,
      ...(configured?.prefixArgs?.length ? { prefixArgs: configured.prefixArgs } : {}),
      ...(entry.provider ? { provider: entry.provider } : {}),
      ...(entry.dependency ? { dependency: entry.dependency } : {}) }
    inventory.tools.push(row)
    if (inventory.runtime !== 'ready') { row.reason = 'runtime-unavailable'; continue }
    if (entry.platforms.length && !entry.platforms.some(os => os === platform)) {
      row.reason = 'unsupported-platform'; row.detail = 'unsupported-platform'; continue
    }
    if (entry.dependencies.some(id => inventory.tools.find(tool => tool.id === id)?.status !== 'available')) {
      row.reason = 'dependency-unavailable'; row.detail = 'dependency-unavailable'; continue
    }
    let executableSelected = false
    try {
      if (entry.id === 'ghidra-headless') {
        if (!configured) { row.reason = 'configuration-required'; row.detail = 'configuration-required'; continue }
        executableSelected = true
        const { inspectGhidraHeadlessInstallation } = await import('./ghidra-headless.ts')
        const measured = await inspectGhidraHeadlessInstallation(ctx, environment, configured, limits, signal)
        row.version = measured.version + '\nJava ' + measured.javaVersion
        row.location = measured.location
        row.status = 'available'
        delete row.reason
        continue
      }
      if (entry.dependency) {
        const dependency = inventory.tools.find(tool => tool.id === entry.dependency)
        if (dependency?.status !== 'available') { row.reason = 'dependency-unavailable'; row.detail = 'dependency-unavailable'; continue }
        const selectedCommand = environment.tools.find(tool => tool.id === entry.dependency)?.command
        if (configured && configured.command !== dependency.command && configured.command !== selectedCommand) {
          row.status = 'error'
          row.reason = 'configuration-required'
          row.detail = 'Conflicting executable override; configure the selected ' + entry.dependency + ' installation instead.'
          continue
        }
        row.command = dependency.command
        executableSelected = true
        row.source = dependency.source
        if (dependency.prefixArgs) row.prefixArgs = dependency.prefixArgs
        const prefixArgs = dependency.prefixArgs ?? []
        const tool = { id: entry.id, command: dependency.command, prefixArgs, versionArgs: [], source: row.source }
        const identity = probeIdentity(entry, await run(tool, probeArguments(entry)))
        if (!identity) { row.status = 'missing'; row.reason = 'missing'; continue }
        row.version = identity.version; row.location = identity.location ?? ''
        row.status = 'available'
        delete row.reason
        continue
      }
      const candidates = configured ? [configured.command] : [...entry.commands, ...(environment.kind === 'docker' ? [] : toolCandidates(entry, searchDirectories))]
      if (!candidates.length) { row.reason = 'configuration-required'; row.detail = 'configuration-required'; continue }
      let lastError: unknown
      const verified = new Map<string, ToolboxTool>()
      const seen = new Set<string>()
      for (const candidate of candidates) {
        let resolved = false
        try {
          row.command = environment.kind === 'docker' ? candidate : await ctx.subprocess.resolveExecutable(candidate, {}, signal)
          resolved = true
          const key = process.platform === 'win32' && environment.kind !== 'docker' ? row.command.toLowerCase() : row.command
          if (seen.has(key)) continue
          seen.add(key)
          executableSelected = true
          if (environment.kind !== 'docker' && process.platform === 'win32' && /\.(cmd|bat|ps1)$/i.test(row.command))
            throw new Error('Select the interpreter executable and supply its launcher arguments')
          row.location = row.command
          const tool = { id: entry.id, command: row.command, versionArgs: configured?.versionArgs ?? entry.args, source: row.source }
          if (entry.id === 'chromium' && environment.kind === 'local' && process.platform === 'win32') {
            row.status = 'available'
            delete row.reason
            verified.set(key, { ...row })
            if (configured) break
            continue
          }
          const identity = probeIdentity(entry, await run(tool, probeArguments(entry, tool.versionArgs)))
          if (!identity) { lastError = new Error('Installation identity probe returned no version: ' + row.command); continue }
          row.version = identity.version; row.location = identity.location ?? row.command
          if (identity.python) row.python = identity.python
          row.status = 'available'
          delete row.reason
          verified.set(key, { ...row })
          if (configured || environment.kind === 'docker') break
        } catch (error) {
          signal.throwIfAborted()
          if (configured || environment.kind === 'docker' && !(error instanceof MissingContainerTool)
            || !resolved && !(error instanceof SubprocessExecutableNotFoundError)) throw error
          lastError = error
        }
      }
      if (verified.size === 1) {
        Object.assign(row, [...verified.values()][0])
        if (entry.id === 'cdb' && environment.kind === 'local' && !configured?.prefixArgs?.length) {
          const architecture = await peMachine(row.command)
          if (architecture) row.architecture = architecture
        }
      } else if (verified.size > 1) {
        row.status = 'not-checked'; row.command = ''; row.location = ''; row.version = ''
        row.reason = 'multiple-installations'
        row.candidates = [...verified.values()].map(item => item.command)
        row.detail = 'Multiple verified installations; choose one in Toolbox: ' + row.candidates.join(', ')
      } else {
        throw lastError instanceof Error ? lastError : new Error('No usable installation found', { cause: lastError })
      }
    } catch (error) {
      signal.throwIfAborted()
      row.detail = error instanceof Error ? error.message : String(error)
      const missing = !executableSelected && error instanceof SubprocessExecutableNotFoundError || error instanceof MissingContainerTool
        || !!entry.dependency && /ModuleNotFoundError|PackageNotFoundError/.test(row.detail)
      row.status = !configured && missing ? 'missing' : 'error'
      row.reason = missing ? 'missing' : 'probe-failed'
      if (entry.dependency && missing) row.detail = 'Module unavailable in selected ' + entry.dependency + ' (' + row.command + '): ' + row.detail
    } finally {
      Object.assign(row, toolHealth(row, entry))
    }
  }
  inventory.tools = inventory.tools.map((row) => {
    const definition = resolved.tools.find(tool => tool.id === row.id)
    return definition && !row.checks ? toolHealth(row, definition) : row
  })
  if (environment.kind === 'docker' && inventory.runtime === 'ready') {
    const docker = installation(environment, 'docker')
    const command = await ctx.subprocess.resolveExecutable(docker.command, {}, signal)
    for (const row of inventory.tools) {
      if (row.status !== 'available') continue
      row.installation = { command: row.command, prefixArgs: [...row.prefixArgs ?? []] }
      row.prefixArgs = toolInvocation(environment, row).prefixArgs
      row.command = command
    }
  }
  return inventory
}
