/** Persisted binary observation diagnostics and partial adapter results visible to the model. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { peImageBytes } from '../../../packages/experimental/security-analysis/tests/pe-fixture.ts'

export function apply(ctx) {
  ctx.inject(['securityWorkbench'], (securityCtx) => {
    const service = securityCtx.securityWorkbench
    let batchEvidenceId
    securityCtx.on('tools/execute', async (exec, next) => {
      if (exec.callId === 'prepare-observation') {
        assert(exec.agent)
        const before = await service.view(exec.agent)
        const created = await service.command(exec.agent, JSON.stringify({ operationId: 'fixture-observation-project',
          expectedRevision: before.revision, action: { kind: 'create', title: '失败的二进制观察',
            moduleSelection: { mode: 'manual', modules: ['reverse.android', 'reverse.native'], reason: 'Adapter observation fixture' },
            objective: '检查静态读取错误是否明确报告并保留原始诊断。', environmentIds: ['fixture-local'], maxAttempts: 1 } }))
        await service.importMaterials(exec.agent, JSON.stringify({ operationId: 'fixture-observation-material',
          expectedRevision: created.revision, title: '失败的二进制观察', objective: '读取已导入样本。',
          material: { kind: 'files', directory: false, files: [{ name: 'sample.bin', base64: peImageBytes().toString('base64') }] } }))
        await service.toolPreferences(exec.agent, JSON.stringify({ toolIds: ['radare2'], collectionIds: [], tags: [] }))
      }
      if (exec.callId === 'export-observation-items') assert.equal(exec.arguments.evidenceId, batchEvidenceId)
      const result = await next()
      if (exec.callId === 'identity-invalid-path') {
        assert.equal(result.isError, true)
        assert.match(result.content[0].text, /binary identity accepts no parameter keys/)
        const view = await service.view(exec.agent)
        assert.equal(view.records.filter(record => record.kind === 'evidence').length, 1)
      }
      if (exec.callId === 'identity-corrected') {
        assert.notEqual(result.isError, true)
        const view = await service.view(exec.agent)
        const evidence = view.records.filter(record => record.kind === 'evidence')
        assert.equal(evidence.length, 2)
        const identity = evidence.find(record => record.value.operation === 'identity')
        assert(identity)
        const controller = await service.ready
        const value = JSON.parse((await controller.artifacts.read(identity.value.artifact)).toString())
        assert.equal(value.size, 1024)
        assert.match(value.sha256, /^[a-f0-9]{64}$/)
      }
      if (exec.callId === 'observe-outside-sample') {
        assert.equal(result.isError, true)
        assert.equal(result.content[0].text, 'Error: Offset exceeds sample size')
        assert(exec.agent)
        const view = await service.view(exec.agent)
        const evidence = view.records.find(record => record.kind === 'evidence')
        assert(evidence)
        assert.equal(evidence.value.incomplete, true)
        assert.equal(evidence.value.failure, 'Offset exceeds sample size')
        assert.equal(evidence.value.provider, 'binary')
        const controller = await service.ready
        assert.equal((await controller.artifacts.read(evidence.value.artifact)).toString(), 'Offset exceeds sample size')
        assert.equal(controller.activity.invocation(exec.agent.id, exec.callId).outputIssue, undefined)
      }
      if (exec.callId === 'adapter-pe-batch') {
        assert.notEqual(result.isError, true)
        assert.equal(result.value.tool, 'radare2')
        assert.equal(result.value.incomplete, true)
        batchEvidenceId = result.value.evidenceId
        const [imports, rejected, disassembly] = result.value.items
        assert.deepEqual(result.value.items.map(item => item.queryIndex), [0, 1, 2])
        assert.deepEqual(imports.items, [{ name: 'ReadFile' }])
        assert.match(rejected.failure, /Virtual address 0x18001000 is outside the PE image range/)
        assert.deepEqual(disassembly.items, [{ offset: 6442455040, opcode: 'ret' }])
        const controller = await service.ready
        const projectId = controller.binding(exec.agent.id).engagementId
        const activity = controller.activity.invocation(exec.agent.id, exec.callId)
        assert.equal(activity.verified, true)
        assert.deepEqual(activity.tools, ['radare2'])
        assert.deepEqual(activity.evidenceIds, [result.value.evidenceId])
        assert.equal(controller.activity.usage(projectId).find(row => row.tool === 'radare2').total, 2)
        const rejectedAttempt = controller.activity.invocation(exec.agent.id, 'adapter-invalid-queries')
        assert.equal(rejectedAttempt.status, 'failed')
        assert.equal(rejectedAttempt.outputIssue, 'request-error')
        assert.equal(controller.activity.usage(projectId).find(row => row.tool === 'radare2').requestErrors, 1)
        assert.deepEqual(rejectedAttempt.evidenceIds, [])
      }
      if (exec.callId === 'adapter-invalid-queries') {
        assert.equal(result.isError, true)
        assert.match(result.content[0].text, /Unsupported parameters for radare2.functions: queries/)
        assert.match(result.content[0].text, /Allowed parameters: none \(pass \{\}\)/)
        assert.match(result.content[0].text, /queries -> radare2.batch/)
        assert.match(result.content[0].text, /This request was not executed/)
        const view = await service.view(exec.agent)
        assert.equal(view.records.filter(record => record.kind === 'evidence').length, 2)
        const controller = await service.ready
        const projectId = controller.binding(exec.agent.id).engagementId
        assert.equal(controller.activity.usage(projectId).some(row => row.tool === 'radare2'), false)
      }
      if (exec.callId === 'adapter-device-packages') {
        assert.notEqual(result.isError, true)
        assert.equal(result.value.tool, 'adb')
        const view = await service.view(exec.agent)
        const evidence = view.records.find(record => record.kind === 'evidence' && record.value.id === result.value.evidenceId)
        assert.equal(evidence.value.provider, 'android')
        assert.equal(evidence.value.incomplete, false)
      }
      if (exec.callId === 'export-observation-items') {
        assert.notEqual(result.isError, true)
        const receipt = result.value
        const bytes = await readFile(receipt.path)
        assert.equal(createHash('sha256').update(bytes).digest('hex'), receipt.sha256)
        assert.equal(bytes.length, receipt.bytes)
        const saved = JSON.parse(bytes.toString('utf8'))
        assert.deepEqual(saved.items, [{ queryIndex: 2, operation: 'disassemble', offset: 0, total: 1, nextOffset: null,
          items: [{ offset: 6442455040, opcode: 'ret' }], incomplete: false, filter: null }])
        assert.deepEqual(saved.range, { itemOffset: 2, itemCount: 1, totalRetainedItems: 3, nextItemOffset: null, allRetainedItems: false })
        assert.equal(saved.source.incomplete, true)
        assert.deepEqual(saved.source, receipt.source)
      }
      if (exec.callId === 'read-failure-evidence') {
        assert.notEqual(result.isError, true)
        assert.equal(result.value.incomplete, true)
        assert.equal(result.value.text, 'Offset exceeds sample size')
      }
      if (exec.callId === 'save-research-progress') {
        assert.notEqual(result.isError, true)
        const controller = await service.ready
        const view = await service.view(exec.agent)
        const checkpoint = view.records.find(record => record.kind === 'checkpoint')
        assert(checkpoint)
        assert.equal(controller.activity.has(exec.agent.id, 'continue-without-checkpoint'), true)
        assert.equal(controller.activity.progress(checkpoint.value.engagementId, exec.agent.id, checkpoint.value).pending, 0)
        const assigned = controller.activity.page(checkpoint.value.engagementId, checkpoint.value.id, 0, 10).items
        const unassigned = controller.activity.page(checkpoint.value.engagementId, '', 0, 10).items
        assert.equal(assigned.length, 2)
        assert.equal(unassigned.length, 5)
        assert.equal(new Set([...assigned, ...unassigned].map(row => row.callId)).size, 7)
        const usage = controller.activity.usage(checkpoint.value.engagementId)
        for (const [direction, rows] of [[checkpoint.value.id, assigned], ['', unassigned]]) {
          const groups = usage.filter(group => group.checkpointId === direction)
          assert.equal(groups.reduce((total, group) => total + group.total, 0), rows.length)
          assert.equal(groups.reduce((total, group) => total + group.failed, 0), rows.filter(row => row.status === 'failed').length)
          assert.deepEqual(groups.filter(group => !group.verified).map(group => group.tool), rows.some(row => !row.verified) ? [''] : [])
        }
      }
      if (exec.callId === 'continue-without-checkpoint') assert.notEqual(result.isError, true)
      if (exec.callId === 'resume-after-progress') {
        assert.notEqual(result.isError, true)
        const controller = await service.ready
        assert(controller.activity.invocation(exec.agent.id, exec.callId).checkpointId)
      }
      return result
    })
  })
}
