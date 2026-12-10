/** Opt-in decompilation and cold-cache recovery in an installed Kali reverse image. @module */
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { z } from 'zod'
import { LocalEnvironmentManager } from '../src/environment-local.ts'
import { inspectGhidraHeadlessInstallation, listGhidraHeadlessCaches } from '../src/ghidra-headless.ts'
import { readSecurityEnvironments } from '../src/security-environment-config.ts'
import { ToolAdapterProvider } from '../src/tool-adapter-provider.ts'
import { adapterResultPage } from '../src/tool-adapter-results.ts'
import { ArtifactStore } from '../src/workbench/artifacts.ts'
import { fileAssetSchema, operationSchema } from '../src/workbench/model.ts'
import { installation } from '../src/workbench/process.ts'
import type { AnalysisContext, SecurityEnvironment } from '../src/workbench/providers.ts'

function answerElf(): Buffer {
  // ELF64 ET_EXEC with one loadable segment. The entry calls the six-byte answer function and stores EAX.
  const code = Buffer.from([0xb8, 0x2a, 0, 0, 0, 0xc3, 0xe8, 0xf5, 0xff, 0xff, 0xff, 0x89, 0x05, 1, 0, 0, 0, 0xc3, 0, 0, 0, 0])
  const bytes = Buffer.alloc(120 + code.length)
  bytes.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1])
  bytes.writeUInt16LE(2, 16); bytes.writeUInt16LE(62, 18); bytes.writeUInt32LE(1, 20)
  bytes.writeBigUInt64LE(0x40007en, 24); bytes.writeBigUInt64LE(64n, 32)
  bytes.writeUInt16LE(64, 52); bytes.writeUInt16LE(56, 54); bytes.writeUInt16LE(1, 56)
  bytes.writeUInt32LE(1, 64); bytes.writeUInt32LE(7, 68); bytes.writeBigUInt64LE(0x400000n, 80)
  bytes.writeBigUInt64LE(BigInt(bytes.length), 96); bytes.writeBigUInt64LE(BigInt(bytes.length), 104)
  bytes.writeBigUInt64LE(0x1000n, 112)
  bytes.set(code, 120)
  return bytes
}

const receiptSchema = z.object({
  source: z.literal('tool-query'), analysisSource: z.enum(['fresh-import', 'resident-program', 'saved-project']),
  sessionId: z.uuid(), sessionReused: z.boolean(), cacheReused: z.boolean(), inputSha256: z.string(),
  toolVersion: z.string(), incomplete: z.literal(false), items: z.array(z.json()),
})

it.skipIf(!process.env.DSH_KALI_REVERSE_ENV_FILE)(
  'decompiles a harmless ELF and reopens its project in a new container from the installed Kali image',
  { retry: 0, timeout: 600_000 }, async ({ signal }) => {
    const file = process.env.DSH_KALI_REVERSE_ENV_FILE
    if (!file) throw new Error('Select the environment file written by the Kali reverse installer')
    const candidates = readSecurityEnvironments(file).environments.filter(env => env.kind === 'docker' && !env.externalContainer
      && (!process.env.DSH_KALI_REVERSE_ENV_ID || env.id === process.env.DSH_KALI_REVERSE_ENV_ID)
      && env.tools.some(tool => tool.id === 'ghidra-headless' && tool.source === 'kali-reverse'))
    const selected = candidates[0]
    if (candidates.length !== 1 || !selected) throw new Error('Select one managed Kali reverse installation with a Ghidra pin')
    const image = z.string().regex(/^sha256:[a-f0-9]{64}$/u).parse(selected.image)
    const root = await mkdtemp(join(process.env.DSH_GHIDRA_HEADLESS_TEST_ROOT ?? tmpdir(), 'dsh-kali-ghidra-'))
    const ctx = new Context()
    const environment: SecurityEnvironment = { ...selected, id: basename(root), image, cwd: root, exchangeRoot: join(root, 'runs') }
    const manager = new LocalEnvironmentManager(ctx, { timeoutMs: 60_000, maxOutputBytes: 65_536, graceMs: 5000,
      memoryMb: 3072, cpus: 2, pids: 512, temporaryMb: 1024 }, 'e2e-owner')
    const ghidraHeadless = { cacheDirectory: 'dsh-ghidra-cache', maxHeapMb: 1024, maxCpu: 2, analysisTimeoutSeconds: 90,
      decompileTimeoutSeconds: 15, sessionIdleTimeoutMs: 120_000, maxSessions: 1, protocolPollIntervalMs: 50 }
    const provider = () => new ToolAdapterProvider(ctx, {
      maxItems: 40, maxInstructions: 10, maxPackets: 10, graceMs: 15_000, ghidraHeadless,
    }, 40)
    let current = provider()
    const close = async () => {
      try { await current.dispose() } finally {
        if (manager.owns(environment.id)) await manager.stop(environment, new AbortController().signal)
      }
    }
    onTestFinished(async () => {
      try { await close() } finally {
        try { await ctx.fiber.dispose() } finally {
          if (!manager.owns(environment.id)) await rm(root, { recursive: true, force: true })
        }
      }
    })
    await mkdir(join(root, 'runs'))
    await ctx.plugin(LocalSubprocess)
    const container = await manager.start(environment, signal)
    expect(environment.resolvedImageId).toBe(image)
    const installed = await inspectGhidraHeadlessInstallation(ctx, environment, installation(environment, 'ghidra-headless'),
      { durationMs: 60_000, maxOutputBytes: 8192, graceMs: 3000 }, signal)
    const artifacts = new ArtifactStore(root, 1_048_576)
    const artifact = await artifacts.put(answerElf(), 'application/octet-stream')
    const context: AnalysisContext = { environment, artifacts, signal, durationMs: 210_000, maxOutputBytes: 65_536,
      asset: fileAssetSchema.parse({ id: 'answer', engagementId: 'kali-test', label: 'Return 42', format: 'elf', identity: 'measured', artifact }) }
    const query = async (operation: string, parameters: Record<string, string> = {}) => {
      const request = operationSchema.parse({ provider: 'tool-adapter', operation: 'ghidra-headless.' + operation, environmentId: environment.id,
        assetId: context.asset.id, impact: 'observe', parameters })
      const result = await current.run(current.resolve(request, context), context)
      expect(result.failure, result.failure).toBeUndefined()
      expect(result.cleanup).toBeUndefined()
      const receipt = receiptSchema.parse(adapterResultPage(result.bytes, operation, 0, 40, 8192, 'tool-query'))
      expect(receipt).toMatchObject({ inputSha256: artifact.sha256, toolVersion: installed.version })
      return receipt
    }
    const identity = await query('identity')
    expect(identity).toMatchObject({ analysisSource: 'fresh-import', cacheReused: false, sessionReused: false })
    const functions = await query('functions')
    expect(functions).toMatchObject({ analysisSource: 'resident-program', sessionId: identity.sessionId, sessionReused: true })
    const address = '0x400078'
    expect(functions.items).toContainEqual(expect.objectContaining({ address }))
    const decompile = await query('decompile', { address })
    expect(decompile).toMatchObject({ analysisSource: 'resident-program', sessionId: identity.sessionId, sessionReused: true })
    const code = z.object({ address: z.literal(address), code: z.string() }).parse(decompile.items[0]).code
    expect(code).toMatch(/return (?:0x2a|42);/u)
    await close()
    const published = await listGhidraHeadlessCaches(environment, ghidraHeadless)
    expect(published).toEqual([expect.objectContaining({ complete: true, inUse: false })])
    current = provider()
    const nextContainer = await manager.start(environment, signal)
    expect(nextContainer).not.toBe(container)
    expect(environment.resolvedImageId).toBe(image)
    const restored = await query('decompile', { address })
    expect(restored).toMatchObject({ analysisSource: 'saved-project', sessionReused: false, cacheReused: true })
    expect(restored.sessionId).not.toBe(identity.sessionId)
    expect(restored.items).toEqual(decompile.items)
    await close()
    expect(await listGhidraHeadlessCaches(environment, ghidraHeadless)).toEqual(published)
    expect((await readdir(join(root, 'runs'))).filter(name => z.uuid().safeParse(name).success)).toEqual([])
    const reportDirectory = process.env.DSH_GHIDRA_ACCEPTANCE_REPORT_DIRECTORY
    if (reportDirectory) {
      await mkdir(reportDirectory, { recursive: true })
      await writeFile(join(reportDirectory, basename(root) + '.json'), JSON.stringify({ image, installed, inputSha256: artifact.sha256,
        container, nextContainer, identity, functions, decompile, restored, published }, null, 2) + '\n', { flag: 'wx' })
    }
  })
