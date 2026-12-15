/** Semantic adapter requests, process failures and retained evidence pagination. @module */
import { Context } from '@deepseek-ai/cordis'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi, onTestFinished } from 'vitest'
import { ToolAdapterProvider, adapterArguments, decodeAdapterOutput, parseAdapterParameters } from '../src/tool-adapter-provider.ts'
import { adapterResultPage, adapterResultSchema, retainAdapterResult } from '../src/tool-adapter-results.ts'
import { ArtifactStore } from '../src/workbench/artifacts.ts'
import { evidenceSchema, fileAssetSchema, operationSchema } from '../src/workbench/model.ts'
import type { AnalysisContext } from '../src/workbench/providers.ts'
import { canObserve } from '../src/workbench/roles.ts'
import { LocalEnvironmentManager } from '../src/environment-local.ts'
import { inspectToolbox } from '../src/toolbox.ts'
import { runProcess } from '../src/workbench/process.ts'

vi.mock('../src/toolbox.ts', async original => ({ ...await original<typeof import('../src/toolbox.ts')>(), inspectToolbox: vi.fn() }))
vi.mock('../src/workbench/process.ts', async original => ({ ...await original<typeof import('../src/workbench/process.ts')>(), runProcess: vi.fn() }))
afterEach(() => vi.resetAllMocks())
const success = { stdout: '[]', stderr: '', exitCode: 0, signal: null, timedOut: false, cancelled: false, truncated: false }
async function fixture(tool = 'radare2', action = 'functions') {
  const root = await mkdtemp(join(tmpdir(), 'dsh-tool-adapters-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const artifacts = new ArtifactStore(root, 100000)
  const artifact = await artifacts.put(Buffer.from('d4c3b2a1020004000000000000000000ffff000069000000', 'hex'), 'application/octet-stream')
  const context: AnalysisContext = { artifacts, signal: new AbortController().signal, durationMs: 10000, maxOutputBytes: 16000,
    asset: fileAssetSchema.parse({ id: 'file', engagementId: 'project', label: 'Input', artifact, format: 'other', identity: 'measured' }),
    environment: { id: 'host', kind: 'local', cwd: root, label: 'Host', tools: [
      { id: tool === 'r2ghidra' ? 'radare2' : tool, command: join(root, tool), prefixArgs: [], versionArgs: ['--version'], source: 'Fixture' },
    ] } }
  const request = operationSchema.parse({ provider: 'tool-adapter', operation: tool + '.' + action,
    assetId: 'file', environmentId: 'host', impact: 'observe', parameters: {} })
  const provider = new ToolAdapterProvider(new Context(), { maxPackets: 10, maxItems: 5, maxInstructions: 10, graceMs: 100 }, 20)
  vi.mocked(inspectToolbox).mockResolvedValue({ environmentId: 'host', kind: 'local', runtime: 'ready', detail: '', checkedAt: 1, workdir: root,
    tools: [{ id: tool, category: 'utility', status: 'available', command: join(root, tool), version: '1', location: '', source: 'Fixture', detail: '', installUrl: '', invocation: 'shell' }] })
  vi.mocked(runProcess).mockResolvedValue(success)
  return { root, provider, context, request, artifact }
}
async function wasmFixture(hex: string) {
  const { provider, context, request } = await fixture('wasm', 'overview')
  const artifact = await context.artifacts.put(Buffer.from(hex, 'hex'), 'application/wasm')
  context.asset = fileAssetSchema.parse({ ...context.asset, artifact })
  context.environment.tools = []
  return async (operation: string, parameters: Record<string, number> = {}) => {
    const resolved = provider.resolve({ ...request, operation: 'wasm.' + operation, parameters }, context)
    const result = await provider.run(resolved, context)
    return adapterResultPage(result.bytes, 'retained', 0, 20, 4096)
  }
}

it('preserves imported function indices, instruction offsets and separate query and saved page cursors', async () => {
  const read = await wasmFixture('0061736d01000000010401600000020701016d0166000003020100070501016700010a0601040010000b')
  await expect(read('overview')).resolves.toMatchObject({
    coverage: { importedFunctions: 1, definedFunctions: 1, total: 2 },
    items: [{ kind: 'import', module: 'm', name: 'f', functionIndex: 0 }, { kind: 'export', name: 'g', functionIndex: 1 }],
  })
  await expect(read('functions')).resolves.toMatchObject({
    items: [{ functionIndex: 1, bodyIndex: 0, typeIndex: 0, codeOffset: 39, codeBytes: 3 }],
  })
  await expect(read('calls', { functionIndex: 1 })).resolves.toMatchObject({
    items: [{ operator: 'call', functionIndex: 0, offset: 39, size: 2 }], nextQueryOffset: null,
  })
  await expect(read('instructions', { functionIndex: 1, limit: 1 })).resolves.toMatchObject({
    coverage: { total: 2, offset: 0 }, nextQueryOffset: 1, nextItemOffset: null,
  })
  await expect(read('instructions', { functionIndex: 1, offset: 1 })).resolves.toMatchObject({
    items: [{ operator: 'end', offset: 41 }], nextQueryOffset: null,
  })
  await expect(read('instructions', { functionIndex: 0 })).rejects.toThrow('Imports')
  await expect(read('calls')).rejects.toThrow('functionIndex')
  await expect(read('overview', { functionIndex: 0 })).rejects.toThrow('Unsupported parameter')
  await expect(read('functions', { offset: 2 })).rejects.toThrow('offset')
  expect(inspectToolbox).not.toHaveBeenCalled()
  expect(runProcess).not.toHaveBeenCalled()
})

it('leaves indirect call targets unresolved and rejects malformed modules', async () => {
  const read = await wasmFixture('0061736d01000000010401600000030201000404017000010a0901070041001100000b')
  await expect(read('calls', { functionIndex: 0 })).resolves.toMatchObject({
    items: [{ operator: 'call_indirect', typeIndex: 0, target: 'unresolved' }],
  })
  const malformed = await wasmFixture('0061736d')
  await expect(malformed('overview')).rejects.toThrow('valid WebAssembly')
  expect(canObserve('reviewer', 'tool-adapter', 'wasm.functions')).toBe(false)
  expect(canObserve('reconnaissance', 'tool-adapter', 'wasm.overview')).toBe(true)
  expect(canObserve('reconnaissance', 'tool-adapter', 'wasm.instructions')).toBe(false)
})
it('keeps values out of Shell and radare2 command syntax and retains exact input paths', () => {
  expect(adapterArguments('radare2.symbols', {}, 'input.elf'))
    .toEqual(['-N', '-q', '-e', 'scr.color=0', '-c', 'isj', 'input.elf'])
  expect(decodeAdapterOutput('radare2.symbols', '[{"name":"sample_symbol","vaddr":4096}]'))
    .toEqual([{ name: 'sample_symbol', vaddr: 4096 }])
  const path = 'C:\\input dir\\-样本.dll'
  expect(adapterArguments('radare2.disassemble', { address: '0x4010', count: 5 }, path))
    .toEqual(['-N', '-q', '-e', 'scr.color=0', '-c', 'pdj 5 @ 0x4010', path])
  expect(() => adapterArguments('r2ghidra.decompile', { address: '0x1;!whoami' }, path)).toThrow()
  expect(() => adapterArguments('objdump.disassemble', { startAddress: '0x20', endAddress: '0x10' }, path)).toThrow('range')
  expect(adapterArguments('tshark.packets', { filter: 'tcp.port == 443', fields: ['frame.number'], count: 3 }, path))
    .toEqual(['-n', '-r', path, '-c', '3', '-Y', 'tcp.port == 443', '-T', 'json', '-e', 'frame.number'])
})
it('collects related queries in one process and exposes filtered continuations without hiding failed members', async () => {
  const { provider, request, context } = await fixture()
  const resolved = provider.resolve({ ...request, operation: 'radare2.batch', parameters: { queries: [
    { operation: 'functions', filter: 'main', offset: 0, limit: 1 },
    { operation: 'xrefs-to', address: '0x1000' },
  ] } }, context)
  expect(adapterArguments(resolved.operation, resolved.parameters, 'sample')[5])
    .toBe('aa;?e [;aflj;?e ,;axtj @ 0x1000;?e ]')
  vi.mocked(runProcess).mockResolvedValue({ ...success, stdout: '[[{"offset":1,"name":"main"},{"offset":2,"name":"main2"},{"offset":3,"name":"other"}],{"error":"failed"}]' })
  const result = await provider.run(resolved, context)
  const saved = adapterResultSchema.parse(JSON.parse(Buffer.from(result.bytes).toString()))
  expect(saved.items[0]).toMatchObject({ total: 2, nextOffset: 1, incomplete: true, items: [{ offset: 1, name: 'main' }] })
  expect(saved.items[1]).toHaveProperty('incomplete', true)
  expect(saved.items[1]).toHaveProperty('failure')
  expect(result.failure).toContain('Query 1')
  expect(runProcess).toHaveBeenCalledOnce()
  expect(decodeAdapterOutput('radare2.batch', '[[{"offset":1,"name":"main"},{"offset":2,"name":"main2"}]]',
    { queries: [{ operation: 'functions', filter: 'main', offset: 1, limit: 1 }] })[0])
    .toMatchObject({ total: 2, nextOffset: null, items: [{ offset: 2, name: 'main2' }] })
  expect(() => provider.resolve({ ...request, operation: 'radare2.batch', parameters: {
    queries: [{ operation: 'xrefs-to', address: '0x1;!id' }],
  } }, context)).toThrow()
})
it('enforces role and fixed-operation admission, including calls bypassing discovery', async () => {
  const { provider, request, context } = await fixture()
  expect(() => provider.resolve({ ...request, parameters: { command: '!whoami' } }, context)).toThrow()
  expect(() => provider.resolve({ ...request, parameters: { count: 5 } }, context)).toThrow('Unsupported parameter')
  expect(() => provider.resolve({ ...request, operation: 'radare2.run' }, context)).toThrow('Unknown')
  expect(() => provider.resolve(request, { ...context, environment: { ...context.environment, externalContainer: { name: 'other', workdir: '/tmp' } } })).toThrow('managed Docker')
  expect(canObserve('reviewer', 'tool-adapter', 'radare2.functions')).toBe(false)
  expect(canObserve('reconnaissance', 'tool-adapter', 'r2ghidra.decompile')).toBe(false)
  expect(canObserve('web-analyst', 'tool-adapter', 'tshark.packets')).toBe(true)
})

it('reports all unsupported fields and exact same-adapter alternatives before executing', async () => {
  const { provider, request, context } = await fixture()
  const parameters = { queries: [{ operation: 'functions' }], count: 3, unrelated: 'not-an-operation-parameter' }
  expect(() => provider.resolve({ ...request, parameters }, context)).toThrow(expect.objectContaining({
    code: 'UNSUPPORTED_ADAPTER_PARAMETERS', operation: 'radare2.functions',
    unsupportedParameters: ['queries', 'count', 'unrelated'], allowedParameters: [],
    operationsByParameter: { queries: ['radare2.batch'], count: ['radare2.disassemble'], unrelated: [] },
    message: 'Unsupported parameters for radare2.functions: queries, count, unrelated. Allowed parameters: none (pass {}). '
      + 'Same-adapter operations accepting these fields: queries -> radare2.batch; count -> radare2.disassemble; unrelated -> none. '
      + 'Correct the parameters or explicitly select the intended operation. This request was not executed.',
  }))
  expect(parameters).toEqual({ queries: [{ operation: 'functions' }], count: 3, unrelated: 'not-an-operation-parameter' })
  expect(inspectToolbox).not.toHaveBeenCalled()
  expect(runProcess).not.toHaveBeenCalled()
  expect(parseAdapterParameters('radare2.functions', {})).toEqual({})
  expect(parseAdapterParameters('radare2.batch', { queries: parameters.queries })).toEqual({ queries: parameters.queries })
})

it('derives parameter guidance for other adapters while retaining required fields and value validation', () => {
  expect(() => parseAdapterParameters('objdump.headers', { startAddress: '0x1000', endAddress: '0x2000' }))
    .toThrow(expect.objectContaining({ allowedParameters: [], operationsByParameter: {
      startAddress: ['objdump.disassemble'], endAddress: ['objdump.disassemble'],
    } }))
  expect(() => parseAdapterParameters('ghidra-headless.identity', { address: '0x1000', queries: [] }))
    .toThrow(expect.objectContaining({ allowedParameters: ['analysis'], unsupportedParameters: ['address', 'queries'],
      operationsByParameter: { address: ['ghidra-headless.decompile', 'ghidra-headless.disassemble', 'ghidra-headless.xrefs-to', 'ghidra-headless.xrefs-from'], queries: [] } }))
  expect(() => parseAdapterParameters('radare2.disassemble', { address: '0x1000;!cmd', count: 1 })).toThrow()
  expect(() => parseAdapterParameters('radare2.batch', {})).toThrow('Batch requires queries')
  expect(() => parseAdapterParameters('radare2.batch', { queries: [{ operation: 'functions', address: '0x1000' }] }))
    .toThrow(expect.objectContaining({ operation: 'radare2.functions', unsupportedParameters: ['address'] }))
  expect(() => parseAdapterParameters('file.identity', [])).toThrow()
})

it('analyzes the supplied function entry and retains native decompiler failures separately from malformed output', async () => {
  const { provider, request, context } = await fixture('r2ghidra', 'decompile')
  const operation = provider.resolve({ ...request, parameters: { address: '0x4010' } }, context)
  const run = async (stdout: string) => {
    vi.mocked(runProcess).mockResolvedValue({ ...success, stdout })
    return provider.run(operation, context)
  }
  const ok = await run('{"code":"void entry() {}"}')
  expect(vi.mocked(runProcess).mock.calls[0]?.[4].maxOutputBytes).toBe(context.maxOutputBytes)
  expect(vi.mocked(runProcess).mock.calls[0]?.[3]).toContain('aa;s 0x4010;af;pdgj')
  expect(adapterResultSchema.parse(JSON.parse(Buffer.from(ok.bytes).toString())).items).toEqual([{ code: 'void entry() {}' }])
  const failed = await run('{"code":"partial","errors":["No function at this offset"]}')
  expect(failed.failure).toBe('r2ghidra: No function at this offset')
  expect(adapterResultSchema.parse(JSON.parse(Buffer.from(failed.bytes).toString()))).toMatchObject({
    incomplete: true, items: [], diagnostics: failed.failure,
  })
  expect((await run('{"error":"plugin unavailable"}')).failure).toBe('r2ghidra: plugin unavailable')
  expect((await run('{}')).failure).toContain('Cannot decode')
  const verbose = await run(JSON.stringify({ code: 'return 0;', annotations: ['x'.repeat(15500)] }))
  expect(adapterResultPage(verbose.bytes, 'evidence', 0, 1, 1024)).toMatchObject({ items: [{ code: 'return 0;' }] })
  expect(verbose.bytes.byteLength).toBeLessThanOrEqual(context.maxOutputBytes)
  vi.mocked(runProcess).mockResolvedValue({ ...success, stdout: '{"code":"unfinished', truncated: true })
  const overflow = await provider.run(operation, context)
  expect(overflow.failure).toContain('bounded instruction count at "0x4010"')
  expect(overflow.incomplete).toBe(true)
  const annotated = await run(JSON.stringify({ code: 'return 1;', annotations: ['字'.repeat(1500)] }))
  expect(adapterResultPage(annotated.bytes, 'evidence', 0, 1, 1024)).toMatchObject({
    items: [{ code: 'return 1;' }], nextItemOffset: null,
  })
  const largeCode = await run(JSON.stringify({ code: '字'.repeat(480) }))
  expect(adapterResultPage(largeCode.bytes, 'evidence', 0, 1, 1024)).toMatchObject({ items: [], nextItemOffset: 0 })
})
it('requires an explicit installation without discovering another executable on PATH', async () => {
  const { provider, request, context } = await fixture()
  context.environment.tools = []
  await expect(provider.run(provider.resolve(request, context), context)).rejects.toThrow('Configure an installation')
  expect(inspectToolbox).not.toHaveBeenCalled()
  expect(runProcess).not.toHaveBeenCalled()
})
it('saves semantic records, input identity and raw output then reads pages without rerunning', async () => {
  const { provider, request, context, root, artifact } = await fixture()
  vi.mocked(runProcess).mockResolvedValue({ ...success, stdout: '[{"offset":4096,"name":"main"},{"offset":8192,"name":"entry"}]' })
  const result = await provider.run(provider.resolve(request, context), context)
  const saved = adapterResultSchema.parse(JSON.parse(Buffer.from(result.bytes).toString()))
  expect(saved).toMatchObject({ tool: 'radare2', environmentId: 'host', inputSha256: artifact.sha256, incomplete: false })
  expect(adapterResultPage(result.bytes, 'evidence', 0, 1, 1000)).toMatchObject({ items: [{ name: 'main', offset: 4096 }], nextItemOffset: 1 })
  expect(adapterResultPage(result.bytes, 'evidence', 1, 1, 1000)).toMatchObject({ items: [{ name: 'entry', offset: 8192 }], nextItemOffset: null })
  expect(runProcess).toHaveBeenCalledTimes(1)
  expect(await readdir(join(root, 'runs'))).toEqual([])
})
it.each([
  { patch: { stdout: '{broken' }, failure: 'Cannot decode' },
  { patch: { exitCode: 1, stderr: 'unsupported query' }, failure: 'exitCode' },
  { patch: { truncated: true }, failure: 'collection limit before decoding. Batch offset, limit and filter apply after collection.' },
  { patch: { timedOut: true }, failure: 'timedOut' },
  { patch: { cancelled: true }, failure: 'cancelled' },
  { patch: { exitCode: -1073741515, stdout: '', stderr: '' }, failure: 'STATUS_DLL_NOT_FOUND' },
])('retains diagnostics and cleans run directories for $failure', async ({ patch, failure }) => {
  const { provider, request, context, root } = await fixture()
  vi.mocked(runProcess).mockResolvedValue({ ...success, ...patch })
  const result = await provider.run(provider.resolve(request, context), context)
  expect(result.failure).toContain(failure)
  expect(adapterResultSchema.parse(JSON.parse(Buffer.from(result.bytes).toString())).diagnostics).toContain(failure)
  expect(result.incomplete).toBe(true)
  expect(await readdir(join(root, 'runs'))).toEqual([])
})
it('reports unavailable plugins and treats empty native arrays as successful empty queries', async () => {
  const { provider, request, context } = await fixture()
  expect((await provider.run(provider.resolve(request, context), context)).incomplete).toBe(false)
  vi.mocked(inspectToolbox).mockResolvedValue({ environmentId: 'host', kind: 'local', runtime: 'ready', detail: '', checkedAt: 1, workdir: '', tools: [] })
  await expect(provider.run(request, context)).rejects.toThrow('unavailable')
  expect(decodeAdapterOutput('strings.strings', '  0040 hello\n')).toEqual([{ offset: '0x0040', text: 'hello', sourceLine: 1 }])
  expect(decodeAdapterOutput('nm.symbols', 'main T 0040 10\n')).toEqual([{ name: 'main', type: 'T', address: '0x0040', size: '0x10', sourceLine: 1 }])
})
it('bounds complete UTF-8 artifacts and reports oversized evidence items without skipping them', () => {
  const result = { format: 'security-tool-result-v1' as const, tool: 'jadx', operation: 'jadx.decompile', environmentId: 'local',
    toolVersion: '1', inputSha256: 'a'.repeat(64), items: [{ text: '汉字'.repeat(4000) }], raw: '汉字'.repeat(8000), diagnostics: '', incomplete: false }
  const retained = retainAdapterResult(result, 4096)
  expect(retained.bytes.length).toBeLessThanOrEqual(4096)
  expect(retained.incomplete).toBe(true)
  expect(adapterResultPage(Buffer.from(JSON.stringify(result)), 'evidence', 0, 1, 1024))
    .toMatchObject({ items: [], nextItemOffset: 0 })
})

it('marks capped and filtered packet collections incomplete and preserves selected frame identities', async () => {
  const { provider, request, context } = await fixture('tshark', 'packets')
  vi.mocked(runProcess).mockResolvedValue({ ...success, stdout: '[{"_source":{"layers":{"frame.number":["7"],"frame.protocols":["eth:ip:tcp"]}}}]' })
  const result = await provider.run(provider.resolve({ ...request, parameters: { count: 1 } }, context), context)
  expect(result.incomplete).toBe(true)
  expect(adapterResultPage(result.bytes, 'evidence', 0, 1, 2000)).toMatchObject({ items: [{ frameNumber: ['7'] }] })
  const filtered = await provider.run(provider.resolve({ ...request, parameters: { filter: 'tcp' } }, context), context)
  expect(filtered.incomplete).toBe(true)
  expect(decodeAdapterOutput('tshark.summary', '[{"_source":{"layers":{"frame.protocols":["eth:ip:tcp"]}}}]'))
    .toEqual([{ protocols: 'eth:ip:tcp', packets: 1 }])
  expect(() => decodeAdapterOutput('tshark.packets', '[{"error":"unsupported"}]')).toThrow()
  expect(() => decodeAdapterOutput('r2ghidra.decompile', '{"error":"missing plugin"}')).toThrow()
})

it('retains partial JADX sources and failure diagnostics while removing private output files', async () => {
  const { provider, request, context, root } = await fixture('jadx', 'decompile')
  context.asset = fileAssetSchema.parse({ ...context.asset, format: 'apk' })
  vi.mocked(runProcess).mockImplementation(async (_ctx, _env, _tool, args) => {
    if (args[0] !== '--output-dir') return { ...success, stdout: '1.5.6' }
    const directory = args[1]
    if (!directory) throw new Error('Missing output directory')
    await writeFile(join(directory, 'Example.java'), 'class Example { /* incomplete method */ }')
    return { ...success, exitCode: 1, stderr: 'One method could not be decoded' }
  })
  const result = await provider.run(provider.resolve(request, context), context)
  expect(result.incomplete).toBe(true)
  expect(result.failure).toContain('exitCode')
  expect(adapterResultSchema.parse(JSON.parse(Buffer.from(result.bytes).toString())).items)
    .toEqual([{ path: 'Example.java', text: 'class Example { /* incomplete method */ }' }])
  expect(await readdir(join(root, 'runs'))).toEqual([])
})

it('starts one managed container from a local image and mounts the shared run directory', async () => {
  const { context } = await fixture()
  const environment = { ...context.environment, kind: 'docker' as const, image: 'owned-image', exchangeRoot: join(context.environment.cwd, 'runs') }
  const image = Promise.withResolvers<typeof success>()
  const manager = new LocalEnvironmentManager(new Context(), { timeoutMs: 1000, maxOutputBytes: 8192, graceMs: 100,
    memoryMb: 256, cpus: 1, pids: 64, temporaryMb: 32 }, 'e2e-owner')
  vi.mocked(runProcess).mockImplementation(async (_ctx, _env, _tool, args) => args[0] === 'image' ? image.promise
    : { ...success, stdout: args[0] === 'inspect' ? 'true' : '' })
  const starting = manager.start(environment, context.signal)
  try {
    await expect(manager.start(environment, context.signal)).rejects.toThrow('starting')
  } finally { image.resolve({ ...success, stdout: 'sha256:' + 'a'.repeat(64) }) }
  await starting
  try {
    const command = vi.mocked(runProcess).mock.calls.find(call => call[3][0] === 'run')?.[3]
    expect(command).toContain('--pull=never')
    expect(command).toContain('type=bind,source=' + environment.exchangeRoot + ',target=/dsh-inputs')
    await expect(manager.start(environment, context.signal)).rejects.toThrow('already owns')
  } finally { await manager.stop(environment, context.signal) }
})

it('gives JADX a private JAR suffix and rejects APK-only manifest requests for a JAR', async () => {
  const { provider, context, request, root } = await fixture('jadx', 'decompile')
  context.asset = fileAssetSchema.parse({ ...context.asset, format: 'jar' })
  vi.mocked(runProcess).mockImplementation(async (_ctx, _env, _tool, args) => {
    if (args[0] !== '--output-dir') return { ...success, stdout: '1.5.6' }
    expect(args.at(-1)).toMatch(/input\.jar$/u)
    await writeFile(join(args[1]!, 'JarClass.java'), 'class JarClass {}')
    return success
  })
  expect((await provider.run(provider.resolve(request, context), context)).incomplete).toBe(false)
  expect(() => provider.resolve({ ...request, operation: 'jadx.manifest' }, context)).toThrow('APK')
  expect(await readdir(join(root, 'runs'))).toEqual([])
})

it('reads complete structured evidence and propagates its incompleteness into derived candidates', async () => {
  const { provider, context, request, artifact } = await fixture('analysis', 'android-api')
  context.asset = fileAssetSchema.parse({ ...context.asset, format: 'jar' })
  const input = retainAdapterResult({ format: 'security-tool-result-v1', tool: 'jadx', operation: 'jadx.decompile',
    environmentId: 'host', toolVersion: '1', inputSha256: artifact.sha256, items: [{ path: 'A.java', text: 'https://sample.invalid' }],
    raw: null, diagnostics: 'Limited source', incomplete: true }, 16000)
  const evidence = evidenceSchema.parse({ id: 'input', engagementId: 'project', assetId: 'file', title: 'JADX', summary: '',
    artifact: await context.artifacts.put(input.bytes, 'application/json'), provider: 'tool-adapter', operation: 'jadx.decompile',
    toolVersion: '1', request: {}, source: { sessionId: 'session', callId: 'call' }, incomplete: true, createdAt: 0 })
  context.inputEvidence = [evidence]
  const operation = { ...request, parameters: { evidenceIds: ['input'] } }
  vi.mocked(runProcess).mockResolvedValue({ ...success, stdout: JSON.stringify({ items: [], incomplete: false, diagnostics: 'No candidates' }) })
  const result = await provider.run(provider.resolve(operation, context), context)
  expect(result.incomplete).toBe(true)
  const saved = adapterResultSchema.parse(JSON.parse(Buffer.from(result.bytes).toString()))
  expect(saved.raw).toMatchObject({ inputEvidenceIds: ['input'] })
  expect(saved.raw).toHaveProperty('scriptSha256', expect.stringMatching(/^[a-f0-9]{64}$/u))
  expect(inspectToolbox).not.toHaveBeenCalled()
  expect(runProcess).toHaveBeenCalledOnce()
  context.inputEvidence = [{ ...evidence, provider: 'session-tool' }]
  await expect(provider.run(provider.resolve(operation, context), context)).rejects.toThrow('structured adapter')
  context.inputEvidence = [{ ...evidence, operation: 'jadx.manifest' }]
  await expect(provider.run(provider.resolve(operation, context), context)).rejects.toThrow('does not match')
  expect(runProcess).toHaveBeenCalledOnce()
})

it('normalizes radare2 version-specific addresses and retains the query supplying omitted endpoints', async () => {
  const { provider, request, context } = await fixture()
  vi.mocked(runProcess).mockResolvedValue({ ...success, stdout: '[{"addr":8192,"size":30,"name":"entry"}]' })
  const functions = await provider.run(provider.resolve(request, context), context)
  expect(adapterResultSchema.parse(JSON.parse(Buffer.from(functions.bytes).toString())).items[0])
    .toMatchObject({ addr: 8192, offset: 8192 })
  vi.mocked(runProcess).mockResolvedValue({ ...success, stdout: '[{"from":8100,"fcn_addr":8192,"type":"CALL"}]' })
  const references = await provider.run(provider.resolve({ ...request, operation: 'radare2.xrefs-to',
    parameters: { address: '0x1000' } }, context), context)
  const saved = adapterResultSchema.parse(JSON.parse(Buffer.from(references.bytes).toString()))
  expect(saved.items[0]).toEqual({ from: 8100, fcn_addr: 8192, type: 'CALL', to: '0x1000', queryAddress: '0x1000' })
  expect(saved.raw).toMatchObject({ parameters: { address: '0x1000' }, stdout: '[{"from":8100,"fcn_addr":8192,"type":"CALL"}]' })
})
