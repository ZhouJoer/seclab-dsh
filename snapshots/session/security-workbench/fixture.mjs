/** Real security workbench with operator-owned scope and logged model tool results. */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { syncBuiltinESMExports } from 'node:module'
import { cp, unlink } from 'node:fs/promises'
import { join, sep } from 'node:path'
export const name = 'security-workbench-snapshot-fixture'
export const inject = ['tools', 'agents', 'systemPrompt', 'storageDomain', 'subagents', 'jobs', 'subprocess', 'sessionProjectionCache', 'fs']
export async function apply(ctx) {
  const miningManagedIdle = process.env.DSH_SECURITY_MINING_MANAGED_IDLE === '1'
  const miningRunGate = miningManagedIdle ? Promise.withResolvers() : undefined
  if (miningRunGate !== undefined) {
    const jobs = ctx.jobs
    const wait = jobs.wait
    jobs.wait = function(id, ...args) {
      const result = wait.call(this, id, ...args)
      if (String(id).startsWith('security-check-')) miningRunGate.resolve()
      return result
    }
    ctx.effect(() => () => { jobs.wait = wait })
  }
  const waitForMiningRead = async (signal) => {
    if (miningRunGate === undefined) return
    if (signal.aborted) throw signal.reason ?? new Error('mining fixture run cancelled')
    const aborted = Promise.withResolvers()
    const onAbort = () => aborted.reject(signal.reason ?? new Error('mining fixture run cancelled'))
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      await Promise.race([miningRunGate.promise, aborted.promise])
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }
  ctx.inject(['skills'], (skillCtx) => {
    const skills = skillCtx.skills
    const original = skills.get
    const resources = join(process.cwd(), '.dsh', 'security-resources')
    let copied
    skills.get = async function(...args) {
      const skill = await original.apply(this, args)
      if (skill?.provider !== 'security-analysis'
        || !['security-native', 'security-android', 'security-kali', 'security-cve-mining'].includes(skill.name)) return skill
      copied ??= cp(new URL('../../../packages/experimental/security-analysis/resources/', import.meta.url), resources, { recursive: true })
      await copied
      return { ...skill, resourceBase: { kind: 'directory', path: join(resources, 'skills').split(sep).join('/') } }
    }
    skillCtx.effect(() => () => { skills.get = original })
  })
  if (process.env.DSH_SECURITY_NATIVE_CITATIONS === '1' || process.env.DSH_SECURITY_OBSERVATION_FAILURE === '1') {
    const fs = ctx.fs
    const processPath = fs.processPath
    fs.processPath = function(target) { return processPath.call(this, target).split(sep).join('/') }
    ctx.effect(() => () => { fs.processPath = processPath })
  }
  const originalNow = Date.now
  const originalUUID = crypto.randomUUID
  let identifier = 0
  let clock = 1800000000000
  Date.now = () => clock
  // Projection cache writes use temporary UUIDs independently of recorded domain identifiers.
  const cacheIO = new AsyncLocalStorage()
  const commandIO = new AsyncLocalStorage()
  crypto.randomUUID = () => {
    if (cacheIO.getStore()) return originalUUID()
    const command = commandIO.getStore()
    if (command) return '00000000-0000-4000-9000-' + String(++command.identifier).padStart(12, '0')
    return '00000000-0000-4000-8000-' + String(++identifier).padStart(12, '0')
  }
  const cache = ctx.sessionProjectionCache
  const originalWrite = cache.write
  const originalColdSnapshot = cache.coldSnapshot
  cache.write = function(...args) { return cacheIO.run(true, () => originalWrite.apply(this, args)) }
  cache.coldSnapshot = function(...args) { return cacheIO.run(true, () => originalColdSnapshot.apply(this, args)) }
  ctx.effect(() => () => { cache.write = originalWrite; cache.coldSnapshot = originalColdSnapshot })
  syncBuiltinESMExports()
  ctx.effect(() => () => {
    Date.now = originalNow
    crypto.randomUUID = originalUUID
    syncBuiltinESMExports()
  })
  const subprocess = ctx.subprocess
  const originalResolve = subprocess.resolveExecutable
  const originalSpawn = subprocess.spawn
  const radareCommand = join(process.cwd(), 'fixture-radare2')
  const adbCommand = join(process.cwd(), 'fixture-adb')
  const dockerCommand = 'fixture-docker'
  const dockerPrefix = ['--context', 'fixture-remote']
  subprocess.resolveExecutable = async function(command, ...args) {
    return [dockerCommand, radareCommand, adbCommand].includes(command) ? command : originalResolve.call(this, command, ...args)
  }
  subprocess.spawn = function(spec) {
    if (spec.argv[0] === adbCommand) {
      const version = spec.argv[1] === 'version'
      assert.deepEqual(spec.argv.slice(1), version ? ['version'] : ['-s', 'fixture-device', 'shell', 'pm', 'list', 'packages', '-f'])
      return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: {
        stdout: { readFrom: () => ({ text: version ? 'Android Debug Bridge fixture\n' : 'package:/data/app/fixture.apk=org.example.fixture\n', lossy: false }) },
        stderr: { readFrom: () => ({ text: '', lossy: false }) },
      }, terminate() {}, waitForExit: async () => true }
    }
    if (spec.argv[0] === radareCommand) {
      let output = '[{"offset":4096,"name":"main"}]'
      if (spec.argv.includes('-v')) output = 'radare2 fixture 1\n'
      else if (spec.argv.includes('?e [;iij;?e ,;pdj 1 @ 0x180001000;?e ]'))
        output = '[[{"name":"ReadFile"}],[{"offset":6442455040,"opcode":"ret"}]]'
      return { done: Promise.resolve({ exitCode: 0, signal: null }), collected: {
        stdout: { readFrom: () => ({ text: output, lossy: false }) },
        stderr: { readFrom: () => ({ text: '', lossy: false }) },
      }, terminate() {}, waitForExit: async () => true }
    }
    if (spec.argv[0] !== dockerCommand) return originalSpawn.call(this, spec)
    spec.signal.throwIfAborted()
    assert.deepEqual(spec.argv.slice(1, 3), dockerPrefix)
    const args = spec.argv.slice(3)
    let stdout
    if (miningManagedIdle) {
      const imageId = 'sha256:' + 'a'.repeat(64)
      if (args[0] === 'image') {
        assert.deepEqual(args, ['image', 'inspect', '--format', '{{.Id}}', imageId])
        stdout = imageId + '\n'
      } else if (args[0] === 'ps') {
        assert.equal(args[1], '-a')
        stdout = ''
      } else if (args[0] === 'run') {
        assert(args.includes('dsh.security.environment=mining'))
        stdout = 'fixture-mining-container\n'
      } else if (args[0] === 'inspect' && args.at(-1)?.startsWith('dsh-security-')) {
        assert.equal(args[2], '{{.State.Running}}')
        stdout = 'true\n'
      } else if (args[0] === 'rm') {
        assert.deepEqual(args.slice(0, 2), ['rm', '--force'])
        stdout = ''
      }
      if (stdout !== undefined) return {
        done: Promise.resolve({ exitCode: 0, signal: null }),
        collected: {
          stdout: { readFrom: () => ({ text: stdout, lossy: false }) },
          stderr: { readFrom: () => ({ text: '', lossy: false }) },
        },
        terminate() {},
        waitForExit: async () => true,
      }
    }
    switch (args[0]) {
      case 'info':
        assert.deepEqual(args, ['info', '--format', '{{.ServerVersion}}'])
        stdout = '27.0\n'
        break
      case 'inspect':
        assert.deepEqual(args, ['inspect', '--format', '{{.State.Running}}', 'fixture-container'])
        stdout = 'true\n'
        break
      default:
        assert.deepEqual(args, ['exec', '-i', '--workdir', '/analysis', 'fixture-container', 'fixture-console', '--version'])
        stdout = 'Fixture Console 1.0\n'
    }
    return {
      done: Promise.resolve({ exitCode: 0, signal: null }),
      collected: {
        stdout: { readFrom: () => ({ text: stdout, lossy: false }) },
        stderr: { readFrom: () => ({ text: '', lossy: false }) },
      },
      terminate() {},
      waitForExit: async () => true,
    }
  }
  ctx.effect(() => () => {
    subprocess.resolveExecutable = originalResolve
    subprocess.spawn = originalSpawn
  })
  let modelRequests = 0
  ctx.on('agent/request', async (_request, next) => { modelRequests += 1; return { ...await next(), maxTokens: 4096 } })
  const observationFailure = process.env.DSH_SECURITY_OBSERVATION_FAILURE === '1'
  const miningImage = 'sha256:' + 'a'.repeat(64)
  const entry = process.env.DSH_EXAMPLE_MODE === 'lib' ? 'lib/index.js' : 'src/index.ts'
  const plugin = await import(new URL(`../../../packages/experimental/security-analysis/${entry}`, import.meta.url))
  await ctx.plugin(plugin.default, {
    root: join(process.env.DSH_HOME, 'security'),
    importRoots: [process.cwd()],
    toolCatalogPath: join(process.env.DSH_HOME, 'security-tool-catalog.json'),
    ...miningManagedIdle ? { approval: { sessionSelfApprove: true } } : {},
    ...observationFailure ? { toolConfiguration: { path: join(process.env.DSH_HOME, 'tools.json'), environmentId: 'fixture-local' },
      toolAdapters: { bindings: { radare2: 'fixture-local' } } } : {},
    environments: [{ id: 'fixture-remote', label: 'Remote toolbox', kind: 'docker', cwd: process.cwd(),
      externalContainer: { name: 'fixture-container', workdir: '/analysis' },
      tools: [{ id: 'docker', command: dockerCommand, prefixArgs: dockerPrefix, versionArgs: ['--version'], source: 'Fixture endpoint' }] },
      ...observationFailure ? [{ id: 'fixture-local', label: 'Local binary observations', kind: 'local', cwd: process.cwd(),
        deviceId: 'fixture-device', tools: [
          { id: 'radare2', command: radareCommand, prefixArgs: [], versionArgs: ['-v'], source: 'Fixture tool' },
          { id: 'adb', command: adbCommand, prefixArgs: [], versionArgs: ['version'], source: 'Fixture device' },
        ] }] : [],
      ...miningManagedIdle ? [{ id: 'mining', label: 'Managed mining fixture', kind: 'docker', cwd: process.cwd(),
        image: miningImage, tools: [
          { id: 'docker', command: dockerCommand, prefixArgs: dockerPrefix, versionArgs: ['--version'], source: 'Fixture endpoint' },
          { id: 'cppcheck', command: 'cppcheck', prefixArgs: [], versionArgs: ['--version'], source: 'Fixture image' },
        ] }] : []],
    knowledgeIntervalMs: 0,
    analysisTurnTokens: 1000,
    analysisReviewSteps: process.env.DSH_SECURITY_DIRECTION_REMINDERS === '1' ? 1 : 12,
    evolution: { provider: 'deepseek-official', model: 'deepseek-v4-flash-vision-exp' },
  })
  const environmentEntry = process.env.DSH_EXAMPLE_MODE === 'lib' ? 'lib/environment.js' : 'src/environment-local.ts'
  const environments = await import(new URL(`../../../packages/experimental/security-analysis/${environmentEntry}`, import.meta.url))
  await ctx.plugin(environments, {})
  const nativeEntry = process.env.DSH_EXAMPLE_MODE === 'lib' ? 'lib/native.js' : 'src/native-provider.ts'
  const native = await import(new URL(`../../../packages/experimental/security-analysis/${nativeEntry}`, import.meta.url))
  await ctx.plugin(native, {})
  if (observationFailure) {
    const androidEntry = process.env.DSH_EXAMPLE_MODE === 'lib' ? 'lib/android.js' : 'src/android-provider.ts'
    const android = await import(new URL(`../../../packages/experimental/security-analysis/${androidEntry}`, import.meta.url))
    await ctx.plugin(android, {})
    const failure = await import('../security-observation-failure/fixture.mjs')
    failure.apply(ctx)
  }
  ctx.inject(['securityWorkbench'], (securityCtx) => {
    if (miningManagedIdle) {
      securityCtx.effect(async () => {
        const controller = await securityCtx.securityWorkbench.ready
        return controller.providers.register({
          id: 'mining',
          operations: ['build', 'run'],
          inputGuide: 'Fixture mining provider.',
          activityTools: () => ['cppcheck'],
          resolve: request => ({ ...request, impact: 'analysis-write' }),
          prepare: async request => ({ ...request, impact: 'analysis-write' }),
          run: async (_request, context) => {
            assert(context.environment.containerId?.startsWith('dsh-security-'), 'approved execution must start the managed container')
            await waitForMiningRead(context.signal)
            return {
              bytes: Buffer.from('<results version="2"><errors><error id="uninitvar" msg="Uninitialized variable: value"><location file="src/fixture.c" line="3"/></error></errors></results>\n'),
              mediaType: 'application/xml', summary: 'Cppcheck reported one uninitialized variable', incomplete: false,
              toolVersion: 'Cppcheck fixture 2.17.1', observationKind: 'implementation',
            }
          },
        })
      })
      securityCtx.on('agent/pre-step', async ({ agent }, next) => {
        const controller = await securityCtx.securityWorkbench.ready
        if (!controller.binding(agent.id)) {
          await commandIO.run({ identifier: 1000 }, async () => {
            const view = await controller.createWorkspaceTask(agent.id, 'fixture-mining-workspace',
              process.cwd().split(sep).join('/'), { title: 'Managed mining replay', environmentIds: ['mining'] }, async () => ({
                maxAttempts: 1, moduleSelection: { mode: 'manual', modules: ['mining'], reason: 'Recorded mining replay' },
              }))
            const asset = view.records.find(record => record.kind === 'asset' && record.value.kind === 'workspace')
            assert(asset)
            await controller.command(agent.id, { operationId: 'fixture-mining-template', expectedRevision: view.revision,
              action: { kind: 'template', assetId: asset.value.id } }, true)
          })
        }
        return next()
      })
    }
    if (process.env.DSH_SECURITY_NATIVE_CITATIONS === '1') {
      securityCtx.on('agent/pre-step', async ({ agent }, next) => {
        const controller = await securityCtx.securityWorkbench.ready
        if (!controller.binding(agent.id)) await controller.createWorkspaceTask(agent.id, 'fixture-native-workspace',
          process.cwd().split(sep).join('/'), { title: '原生源码引用', environmentIds: ['fixture-remote'] }, async () => ({
            maxAttempts: 1, moduleSelection: { mode: 'manual', modules: ['web'], reason: 'Inspect the supplied request handler' },
          }))
        return next()
      })
    }
    const pack = JSON.stringify({ version: 1, id: 'fixture-pack', label: 'Fixture tools', tools: [
      { id: 'fixture-console', label: 'Fixture Console', commands: ['fixture-console'], platforms: ['linux'],
        tags: ['security'], description: 'A separately registered container console.', args: ['--version'] },
    ] })
    const preview = securityCtx.securityWorkbench.previewToolPack(pack)
    assert.deepEqual(preview.conflicts, [])
    securityCtx.securityWorkbench.importToolPack(pack, preview.revision, false)
    securityCtx.on('tools/execute', async (exec, next) => {
      // Later replay calls cite these observations regardless of unrelated Session UUID allocations.
      if (exec.callId === 'register-cppcheck') return commandIO.run({ identifier: 4000 }, next)
      if (exec.callId === 'plan-cppcheck') return commandIO.run({ identifier: 5000 }, next)
      if (exec.callId === 'execute-cppcheck') return commandIO.run({ identifier: 6000 }, next)
      if (exec.callId === 'observe-outside-sample') return commandIO.run({ identifier: 1000 }, next)
      if (exec.callId === 'identity-corrected') return commandIO.run({ identifier: 2000 }, next)
      if (exec.callId === 'adapter-pe-batch') return commandIO.run({ identifier: 4000 }, next)
      if (exec.callId === 'save-research-progress') return commandIO.run({ identifier: 0 }, next)
      if (exec.callId === 'save-native-progress') return commandIO.run({ identifier: 100 }, next)
      if (exec.callId === 'compare-native-result') return commandIO.run({ identifier: 150 }, next)
      if (exec.callId === 'save-budget-checkpoint') return commandIO.run({ identifier: 3000 }, next)
      if (process.env.DSH_SECURITY_NATIVE_CITATIONS === '1') {
        const service = securityCtx.securityWorkbench
        if (exec.callId === 'native-source-read') {
          const result = await next()
          assert.notEqual(result.isError, true)
          await unlink(join(process.cwd(), 'handler.js'))
          return result
        }
        if (exec.callId === 'complete-native-investigation') {
          const requests = modelRequests
          const controller = await service.ready
          const previous = await commandIO.run({ identifier: 400 }, async () => {
            const saved = await controller.command(exec.agent.id, { operationId: 'operator-save-first',
              expectedRevision: controller.view(exec.agent.id).revision, action: { kind: 'complete-task',
                results: [{ title: '文件', result: '已读取 handler.js', citations: [{ kind: 'tool', callId: 'native-source-read' }] }],
                limitations: '未检查调用方。' } }, true)
            return controller.command(exec.agent.id, { operationId: 'operator-publish-first',
              expectedRevision: saved.revision, action: { kind: 'report' } }, true)
          })
          const previousReport = previous.records.find(record => record.kind === 'report')
          assert(previousReport)
          const result = await commandIO.run({ identifier: 0 }, next)
          assert.notEqual(result.isError, true, JSON.stringify(result))
          assert.equal(JSON.parse(result.content[0].text).report, undefined)
          assert.equal(modelRequests, requests, 'report publication requests no model')
          const submitted = await service.view(exec.agent)
          const notes = submitted.records.find(record => record.kind === 'checkpoint').value.observations
          assert.equal(notes.length, 1)
          assert.equal(notes[0].quote, '1: export const read = request => request.query;')
          assert.equal(notes[0].callId, 'native-source-read')
          assert.equal(notes[0].sessionId, exec.agent.id)
          assert(Number.isInteger(notes[0].resultSeq))
          assert.equal(submitted.records.find(record => record.kind === 'engagement').value.completion.status, 'saved')
          assert.deepEqual(submitted.records.filter(record => record.kind === 'report'), [previousReport])
          await commandIO.run({ identifier: 200 }, () => controller.command(exec.agent.id, {
            operationId: 'operator-report', expectedRevision: submitted.revision, action: { kind: 'report' },
          }, true))
          const view = await service.view(exec.agent)
          const evidence = view.records.filter(record => record.kind === 'evidence')
          assert.equal(evidence.length, 1)
          assert.equal(evidence[0].value.provider, 'session-tool')
          assert.equal(evidence[0].value.source.callId, 'native-source-read')
          assert((await controller.artifacts.read(evidence[0].value.artifact)).toString().includes('export const read = request => request.query;'))
          assert.equal(evidence[0].value.incomplete, true)
          const reportId = view.records.find(record => record.kind === 'engagement').value.completion.reportId
          assert.notEqual(reportId, previousReport.value.id)
          const report = view.records.find(record => record.kind === 'report' && record.value.id === reportId)
          assert(report)
          assert.equal(report.value.checkpointId, view.records.find(record => record.kind === 'checkpoint').value.id)
          assert.deepEqual(report.value.evidenceIds, [evidence[0].value.id])
          const markdown = await service.report(report.value.engagementId, report.value.id, 'markdown')
          assert(markdown.includes('函数直接返回请求的 query 字段。'))
          const response = await controller.exportReport(report.value.engagementId, report.value.id, 1024 * 1024,
            new Request('http://localhost/report.zip'))
          assert.equal(response.status, 200)
          const zip = Buffer.from(await response.arrayBuffer())
          assert.equal(zip.readUInt32LE(0), 0x04034b50)
          return result
        }
        return next()
      }
      if (exec.name !== 'security_command' || exec.arguments.action.kind !== 'report') return next()
      assert(exec.agent)
      clock = 1800000001000
      const before = await securityCtx.securityWorkbench.view(exec.agent)
      assert.equal(before.revision, 0)
      await securityCtx.securityWorkbench.command(exec.agent, JSON.stringify({ operationId: 'fixture-create-report-project',
        expectedRevision: before.revision, action: { kind: 'create', title: '静态安全简报',
          objective: '仅静态检查提供的源码。没有独立复核时保持待复核状态。', environmentIds: [], maxAttempts: 1,
          moduleSelection: { mode: 'manual', modules: [], reason: 'The operator limited this task to reporting.' },
          taskContext: { background: '仅整理本任务提供的材料，不运行样本。授权声明未填写。' } } }))
      return next()
    })
  })
}
