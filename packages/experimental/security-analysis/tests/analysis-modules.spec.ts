/** Module selection controls both discovery and generic provider execution. @module */
import { expect, it } from 'vitest'
import { AnalysisModuleRegistry, analysisModuleIdSchema, analysisModules, createBuiltinAnalysisModuleRegistry,
  legacyMiningAnalysisModule, moduleAllowsDefinition, moduleAllowsOperation, moduleAllowsTool, moduleSelectionSchema,
  moduleSkills, resolveModuleSelection } from '../src/analysis-modules.ts'
import { manifestItems } from '../src/android-manifest.ts'
import { securityBrowserTools } from '../src/browser-tools.ts'
import { toolsForRole } from '../src/workbench/roles.ts'

it('admits only the browser catalog for coordinator and web analyst with the web module selected', () => {
  for (const name of securityBrowserTools) {
    expect(moduleAllowsTool(name)).toBe(false)
    expect(moduleAllowsTool(name, { mode: 'manual', modules: ['web'], reason: '' })).toBe(true)
    for (const role of ['coordinator', 'web-analyst'] as const) expect(toolsForRole(role)).toContain(name)
    for (const role of ['researcher', 'reviewer', 'reconnaissance', 'reverse-analyst'] as const) expect(toolsForRole(role)).not.toContain(name)
  }
  for (const name of ['browser_run_code', 'browser_evaluate', 'browser_file_upload', 'browser_install', 'browser_future_tool'])
    expect(toolsForRole('coordinator')).not.toContain('mcp__playwright-mcp__' + name)
})

it('keeps historical tasks automatic and exposes only common capabilities before selection', () => {
  expect(resolveModuleSelection()).toEqual({ mode: 'auto', modules: [], reason: '' })
  expect(moduleSkills()).toEqual([])
  expect(moduleAllowsTool('security_file')).toBe(true)
  expect(moduleAllowsTool('pwsh')).toBe(true)
  for (const name of ['security_jadx', 'security_ghidra_headless', 'security_tshark', 'security_packet_capture'])
    expect(moduleAllowsTool(name)).toBe(false)
})

it('combines Android and native skills without enabling unrelated provider paths', () => {
  const selection = moduleSelectionSchema.parse({ mode: 'manual', modules: ['reverse.android', 'reverse.native'], reason: 'JNI' })
  expect(moduleSkills(selection)).toContain('security-native')
  for (const [provider, operation] of [['android', 'decompile'], ['tool-adapter', 'analysis.android-api'], ['tool-adapter', 'analysis.native-triage'], ['tool-adapter', 'ghidra-headless.decompile'], ['debugger', 'run']])
    expect(moduleAllowsOperation(provider!, operation!, selection)).toBe(true)
  for (const [provider, operation] of [['packet-capture', 'summary'], ['tool-adapter', 'tshark.summary'], ['web', 'request']])
    expect(moduleAllowsOperation(provider!, operation!, selection)).toBe(false)
  const copy = resolveModuleSelection(selection)
  copy.modules.length = 0
  expect(selection.modules).toHaveLength(2)
  expect(moduleSelectionSchema.safeParse({ ...selection, modules: ['web', 'web'] }).success).toBe(false)
})

it('routes the mining module to the mining method and leaves execution tools available', () => {
  const selection = moduleSelectionSchema.parse({ mode: 'manual', modules: ['mining'], reason: 'vulnerability rediscovery' })
  expect(moduleSkills(selection)).toEqual(['security-cve-mining'])
  expect(analysisModules.some(module => module.id === 'mining')).toBe(false)
  expect(legacyMiningAnalysisModule.entrySkill).toBe('security-cve-mining')
  // Plans, execution and approvals are common to every task; the mining module must not lock them out.
  for (const tool of ['security_execute', 'security_command', 'security_complete', 'security_delegate'])
    expect(moduleAllowsTool(tool, selection)).toBe(true)
  expect(moduleAllowsTool('security_plan_mining', selection)).toBe(true)
  expect(moduleAllowsTool('security_mining_process', selection)).toBe(true)
  expect(moduleAllowsOperation('mining', 'build', selection)).toBe(true)
  expect(moduleAllowsOperation('mining', 'run', selection)).toBe(true)
})
it('gates the mining provider and plan tool on the mining module like other specialist capabilities', () => {
  const unselected = moduleSelectionSchema.parse({ mode: 'auto', modules: [], reason: '' })
  expect(moduleAllowsOperation('mining', 'build', unselected)).toBe(false)
  expect(moduleAllowsOperation('mining', 'run', unselected)).toBe(false)
  expect(moduleAllowsTool('security_plan_mining', unselected)).toBe(false)
  expect(moduleAllowsTool('security_mining_process', unselected)).toBe(false)
  expect(moduleAllowsTool('security_execute', unselected)).toBe(true)
})
it('keeps blind mining grounded in the registered source by gating external research', () => {
  const mining = moduleSelectionSchema.parse({ mode: 'manual', modules: ['mining'], reason: 'blind rediscovery' })
  expect(moduleAllowsTool('web_search', mining)).toBe(false)
  expect(moduleAllowsTool('web_fetch', mining)).toBe(false)
  const withResearch = moduleSelectionSchema.parse({ mode: 'manual', modules: ['mining', 'web'], reason: 'advisory lookup' })
  expect(moduleAllowsTool('web_search', withResearch)).toBe(true)
  const pentestResearch = moduleSelectionSchema.parse({ mode: 'manual', modules: ['mining', 'pentest'], reason: 'lab mining' })
  expect(moduleAllowsTool('web_fetch', pentestResearch)).toBe(true)
  expect(moduleAllowsTool('web_search')).toBe(true)
})
it('routes the pentest module to Kali and Web skills without enabling reverse capabilities', () => {
  const selection = moduleSelectionSchema.parse({ mode: 'manual', modules: ['pentest'], reason: 'authorized lab exercise' })
  expect(moduleSkills(selection)).toEqual(['security-kali', 'security-web'])
  for (const name of ['security_jadx', 'security_ghidra_headless', 'security_radare2', 'security_analysis'])
    expect(moduleAllowsTool(name, selection)).toBe(false)
  for (const [provider, operation] of [['android', 'decompile'], ['tool-adapter', 'analysis.native-triage'], ['tool-adapter', 'ghidra-headless.decompile'], ['packet-capture', 'summary'], ['frida', 'script'], ['debugger', 'run']])
    expect(moduleAllowsOperation(provider!, operation!, selection)).toBe(false)
  expect(moduleAllowsTool('security_file', selection)).toBe(true)
})

it('keeps Web enabling the Kali method and rejects five-module selections', () => {
  const selection = moduleSelectionSchema.parse({ mode: 'manual', modules: ['web'], reason: 'web app' })
  expect(moduleSkills(selection)).toEqual(['security-web', 'security-kali'])
  expect(moduleSelectionSchema.safeParse({ mode: 'manual', modules: ['reverse.android', 'reverse.native', 'web', 'iot', 'pentest'], reason: '' }).success).toBe(false)
})

it('filters catalog entries by module-owned skill associations', () => {
  const pentest = moduleSelectionSchema.parse({ mode: 'manual', modules: ['pentest'], reason: 'lab' })
  const iot = moduleSelectionSchema.parse({ mode: 'manual', modules: ['iot'], reason: 'capture' })
  expect(moduleAllowsDefinition({ id: 'nmap', skills: ['security-web', 'security-kali'] }, pentest)).toBe(true)
  expect(moduleAllowsDefinition({ id: 'nmap', skills: ['security-web', 'security-kali'] }, iot)).toBe(false)
  expect(moduleAllowsDefinition({ id: 'radare2', skills: ['security-firmware'] }, pentest)).toBe(false)
  expect(moduleAllowsDefinition({ id: 'hashcat', skills: ['security-kali'] }, pentest)).toBe(true)
})

it('registers and disposes plugin module ownership without changing the built-in catalog', () => {
  const registry = createBuiltinAnalysisModuleRegistry()
  const id = analysisModuleIdSchema.parse('fixture.unpack')
  const dispose = registry.register({
    id, version: '1', description: 'Fixture archive inspection.', entrySkill: 'fixture-unpack',
    skills: ['fixture-unpack'], tools: ['fixture-unpack'], modelTools: ['fixture_unpack'], scripts: [],
    providerOperations: [{ provider: 'fixture-unpack', operations: ['inspect'] }], dependencies: [], status: 'active',
    ui: { label: 'Fixture unpack', description: 'Unpack a test archive.' },
  })
  const selected = moduleSelectionSchema.parse({ mode: 'manual', modules: [id], reason: 'fixture' })
  expect(registry.list().map(module => module.id)).toContain(id)
  expect(registry.find(id)?.entrySkill).toBe('fixture-unpack')
  expect(moduleAllowsTool('fixture_unpack', selected, registry)).toBe(true)
  expect(moduleAllowsOperation('fixture-unpack', 'inspect', selected, registry)).toBe(true)
  expect(() => registry.register(registry.get(id))).toThrow('Duplicate analysis module')
  dispose()
  expect(registry.find(id)).toBeUndefined()
  expect(registry.list().map(module => module.id)).not.toContain(id)
  expect(registry.ownersOfOperation('fixture-unpack', 'inspect')).toEqual([])
})

it('rejects missing module dependencies before publishing a contribution', () => {
  const registry = new AnalysisModuleRegistry()
  expect(() => registry.register({
    id: analysisModuleIdSchema.parse('fixture.child'), version: '1', description: 'Fixture child.',
    entrySkill: 'fixture-child', skills: [], tools: [], modelTools: [], scripts: [], providerOperations: [],
    dependencies: [analysisModuleIdSchema.parse('fixture.parent')], status: 'active',
    ui: { label: 'Fixture child', description: 'Fixture child.' },
  })).toThrow('requires unavailable module')
  expect(registry.list()).toEqual([])
})

it('retains manifest aliases, declarations and missing exported attributes without guessing defaults', () => {
  const items = manifestItems([{ path: 'resources/AndroidManifest.xml', text: '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="sample.app"><application><activity android:name=".Main"/><activity-alias android:name=".Launcher" android:targetActivity=".Main" android:exported="false"/></application></manifest>' }])
  expect(items).toContainEqual(expect.objectContaining({ component: 'activity', name: '.Main', declaredExported: null }))
  expect(items).toContainEqual(expect.objectContaining({ component: 'activity-alias', name: '.Launcher', declaredExported: 'false' }))
})

it('rejects absent, malformed and entity-bearing manifest resources', () => {
  expect(() => manifestItems([])).toThrow('did not produce')
  for (const text of ['<manifest>', '<!DOCTYPE manifest [<!ENTITY a "x">]><manifest/>', '<other/>', '<manifest/><manifest/>'])
    expect(() => manifestItems([{ path: 'AndroidManifest.xml', text }])).toThrow()
})
