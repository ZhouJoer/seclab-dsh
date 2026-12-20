/** Inventory separates measured installations from compatibility and target prerequisites. @module */
import { expect, it } from 'vitest'
import { parseToolDefinition } from '../src/tool-definitions.ts'
import { toolHealth, toolboxEnvironment, toolboxRuntimeAction } from '../src/tool-health.ts'
import { toolLocation } from '../src/workbench/process.ts'
import type { ToolboxEnvironment, ToolboxInventory, ToolboxTool } from '../src/toolbox-types.ts'
const row: ToolboxTool = { id: 'java', category: 'runtime', status: 'available', command: 'java', location: 'java',
  version: 'openjdk version "21.0.4"', source: 'operator', detail: '', installUrl: '', invocation: 'shell' }

it('keeps installation discovery distinct from unsupported Java and unchecked target access', () => {
  const tool = parseToolDefinition({ id: 'java', label: 'Java', commands: ['java'], compatibility: { minimumMajor: 25 } })
  const result = toolHealth(row, tool)
  expect(result).toMatchObject({ status: 'error', reason: 'incompatible-version' })
  expect(result.checks).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'installation', status: 'passed' }),
    expect.objectContaining({ kind: 'compatibility', status: 'failed' }),
    expect.objectContaining({ kind: 'target', status: 'unknown' }),
  ]))
})

it('reports the debugger machine without granting target compatibility', () => {
  const tool = parseToolDefinition({ id: 'cdb', label: 'Debugger', commands: ['cdb'] })
  const result = toolHealth({ ...row, id: 'cdb', architecture: 'x86' }, tool)
  const check = result.checks?.find(entry => entry.code === 'target-architecture-unchecked')
  expect(check).toMatchObject({ kind: 'compatibility', status: 'unknown' })
  expect(check?.detail).toContain('x86')
})

it('does not infer compatibility from unrecognized output', () => {
  const tool = parseToolDefinition({ id: 'java', label: 'Java', commands: ['java'], compatibility: { minimumMajor: 17 } })
  const result = toolHealth({ ...row, version: 'launcher ready' }, tool)
  expect(result.status).toBe('error')
  expect(result.checks).toContainEqual(expect.objectContaining({ kind: 'compatibility', status: 'unknown' }))
})

it('rejects an inverted compatibility range in an imported definition', () => {
  expect(() => parseToolDefinition({ id: 'java', label: 'Java', commands: ['java'],
    compatibility: { minimumMajor: 25, maximumMajor: 17 } })).toThrow('Minimum compatible version')
})

it('offers external container inspection and installation without lifecycle ownership', () => {
  const environment = { id: 'external', label: 'External Kali', kind: 'docker' as const, cwd: '/workspace', tools: [],
    externalContainer: { name: 'kali', workdir: '/analysis' } }
  expect(toolboxEnvironment(environment)).toMatchObject({ management: 'external-container', platform: 'linux', actions: ['inspect', 'install'] })
  expect(toolLocation(environment)).toEqual({ containerId: 'kali', workdir: '/analysis' })
})

it('keeps Host paths out of managed container locations before startup', () => {
  const host = { id: 'host', label: 'Host', kind: 'local' as const, cwd: 'C:\\work', tools: [] }
  expect(toolboxEnvironment(host).platform).toBe(process.platform)
  expect(toolLocation(host)).toEqual({ workdir: host.cwd })
  const container = { ...host, kind: 'docker' as const }
  expect(toolLocation(container)).toEqual({ workdir: '/workspace' })
  expect(toolLocation({ ...container, containerId: 'owned' })).toEqual({ workdir: '/workspace', containerId: 'owned' })
})

it.each([
  ['ready', 'managed-container', 'No runtime lifecycle action'],
  ['stopped', 'managed-container', 'starts this managed container automatically'],
  ['stopped', 'external-container', 'external container owner to start it'],
  ['unavailable', 'managed-container', 'failure described in detail'],
  ['unchecked', 'managed-container', 'Health checks do not start containers'],
] as const)('projects the %s runtime action for %s ownership', (runtime, management, expected) => {
  const environment: ToolboxEnvironment = { id: 'fixture', label: 'Fixture', kind: 'docker', management }
  const inventory: ToolboxInventory = { environmentId: 'fixture', kind: 'docker', runtime, detail: 'fixture',
    checkedAt: 1, workdir: '/workspace', tools: [] }
  expect(toolboxRuntimeAction(environment, inventory)).toContain(expected)
})
