/** Model tool registration for environment-independent analysis queries. @module */
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ParameterSchemaSpec } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { z } from 'zod'
import type { LocalToolConfiguration } from './tool-configuration.ts'
import type { ToolboxAdapter } from './toolbox-types.ts'
import { moduleAllowsOperation, type AnalysisModuleRegistry, type ModuleSelection } from './analysis-modules.ts'
import { canObserve, type SecurityRole } from './workbench/roles.ts'
import type { SecurityController } from './workbench/controller.ts'
import { operationSchema } from './workbench/model.ts'
import { artifactReaders, offlineMetadataTools, toolAdapters } from './tool-adapter-catalog.ts'
import { adapterResultPage } from './tool-adapter-results.ts'
import { parseAdapterParameters } from './tool-adapter-provider.ts'
import { analysisFailure } from './analysis-failure.ts'

type AdapterHealth = (adapter: ToolboxAdapter) => ToolboxAdapter['status']

/** The same operation name may refer to unrelated inputs in different modules. */
function otherMethods(adapters: ToolboxAdapter[], health: AdapterHealth, selection: ModuleSelection | undefined,
  role: SecurityRole, tool: string, operation: string, environmentId: string, modules: AnalysisModuleRegistry) {
  // Each bundled reader accepts a specific file format, even when the operation name also exists for native binaries.
  if (artifactReaders.has(tool)) return []
  const peers = modules.list().filter(module => selection?.modules.includes(module.id) && module.tools.includes(tool))
  return adapters.flatMap((candidate) => {
    if (candidate.id === tool || artifactReaders.has(candidate.id) || candidate.provider !== 'tool-adapter' || candidate.environmentId !== environmentId
      || !candidate.operations.includes(operation) || !peers.some(module => module.tools.includes(candidate.id))) return []
    const action = candidate.id + '.' + operation
    if (!moduleAllowsOperation(candidate.provider, action, selection, modules) || !canObserve(role, candidate.provider, action)) return []
    const status = health(candidate)
    return status === 'ready' || status === 'unchecked' ? [{ toolName: candidate.toolName, status }] : []
  })
}

/** Register dedicated tools while keeping execution inside the existing observation owner.
 * @param ctx - scoped registry owner.
 * @param options - settings, project initialization, response limits and shutdown ownership.
 */
export function registerToolAdapters(ctx: Context, options: {
  ready: Promise<SecurityController>
  settings: LocalToolConfiguration
  health: AdapterHealth
  signal: AbortSignal
  maxItems: number
  modelResultBytes: number
  pending: Set<Promise<unknown>>
}): void {
  for (const adapter of toolAdapters) {
    const offline = offlineMetadataTools.has(adapter.id)
    const parameters: ParameterSchemaSpec = { assetId: { type: 'string', required: true, description: 'Imported file asset ID.' },
      operation: { type: 'string', required: true, enum: [...adapter.operations] },
      ...(offline ? { fresh: { type: 'boolean' as const, description: 'Repeat measurement after a tool change or for explicit verification. Otherwise an identical request can return saved evidence.' } } : {}),
      environmentId: { type: 'string', description: 'Task-authorized environment for this call; cannot override a fixed binding.' }, ...adapter.parameters }
    ctx.effect(() => ctx.tools.register(defineTool({ name: adapter.toolName,
      description: adapter.description + ' Uses operator configuration and saves evidence. '
        + (adapter.provider === 'tool-adapter'
          ? 'Returns a bounded item page; read further items with security_evidence itemOffset/itemLimit.'
          : 'Returns a bounded receipt; read original retained output with security_evidence offset/length.')
        + (adapter.id === 'ghidra-headless'
          ? ' Use nextItemOffset to read saved evidence. Use nextQueryOffset as offset on the same Ghidra query to collect more results.'
          : ''),
      parameters,
      output: { schema: { type: 'json' }, render: (_args, value: JsonValue) => [{ type: 'text', text: JSON.stringify(value) }] },
      async execute(args, exec) {
        if (!exec.agent) throw new Error('Security tools require a session')
        const sessionId = exec.agent.id
        const run = async () => {
          const controller = await options.ready
          const { assetId, operation, environmentId, fresh, ...parameters } = z.looseObject({
            assetId: z.string().min(1), operation: z.string(), environmentId: z.string().min(1).optional(),
            fresh: offline ? z.boolean().optional() : z.never().optional(),
          }).parse(args)
          if (!adapter.operations.some(candidate => candidate === operation)) throw new Error('Unsupported operation for ' + adapter.toolName)
          if (adapter.provider === 'tool-adapter') parseAdapterParameters(adapter.id + '.' + operation, parameters)
          const settings = options.settings
          const previous = controller.activity?.invocation(sessionId, exec.callId)
          const admitted = previous?.verified ? operationSchema.safeParse(JSON.parse(previous.parameters)) : undefined
          const project = controller.view(sessionId).records.find(record => record.kind === 'engagement'
            && record.value.id === controller.binding(sessionId)?.engagementId)
          if (project?.kind !== 'engagement') throw new Error('Select a security task before using an adapter')
          const request = operationSchema.parse({ provider: adapter.provider,
            operation: adapter.provider === 'tool-adapter' ? adapter.id + '.' + operation : operation,
            assetId, environmentId: admitted?.success ? admitted.data.environmentId
              : settings.route(adapter.id, project.value.environmentIds, environmentId), parameters, impact: 'observe' })
          const { record: evidence, collected } = await controller.observeWithSource(sessionId, request, exec.callId,
            AbortSignal.any([exec.signal, options.signal]), offline && !fresh)
            .catch((error: unknown) => {
              const saved = controller.view(sessionId).records.find(record => record.kind === 'evidence'
              && record.value.source.sessionId === sessionId && record.value.source.callId === exec.callId)
              if (saved?.kind === 'evidence') throw new Error(JSON.stringify({ evidenceId: saved.value.id,
                failure: error instanceof Error ? error.message : String(error), incomplete: true }))
              throw error
            })
          if (evidence.kind !== 'evidence') throw new Error('Adapter observation did not publish evidence')
          if (adapter.provider !== 'tool-adapter') {
            const receipt = { evidenceId: evidence.value.id,
              revision: controller.view(sessionId).revision, tool: adapter.id, operation,
              incomplete: evidence.value.incomplete, summary: evidence.value.summary,
              detail: 'Read original retained observations with security_evidence offset/length.' }
            while (receipt.summary && Buffer.byteLength(JSON.stringify(receipt)) > options.modelResultBytes)
              receipt.summary = receipt.summary.slice(0, Math.floor(receipt.summary.length / 2))
            if (Buffer.byteLength(JSON.stringify(receipt)) > options.modelResultBytes) throw new Error('Receipt metadata exceeds response budget')
            return receipt
          }
          const page = adapterResultPage(await controller.artifacts.read(evidence.value.artifact), evidence.value.id,
            0, options.maxItems, options.modelResultBytes - 128, collected ? 'tool-query' : 'saved-evidence')
          if (!page || typeof page !== 'object' || Array.isArray(page)) throw new Error('Expected an adapter result page')
          const receipt = { ...page, revision: controller.view(sessionId).revision }
          const binding = controller.binding(sessionId)
          if (binding && page.total === 0 && !page.incomplete && !page.nextQueryOffset
            && !parameters.filter && !parameters.offset) {
            const alternatives = otherMethods(settings.taskAdapters(project.value.environmentIds), options.health,
              controller.moduleSelection(sessionId), binding.role, adapter.id, operation, request.environmentId,
              controller.analysisModules)
            if (alternatives.length) {
              const advisory = { ...receipt, alternatives,
                coverage: 'No observations for this query. If completeness matters, check scope and consider another listed method.' }
              if (Buffer.byteLength(JSON.stringify(advisory)) <= options.modelResultBytes) return advisory
            }
          }
          return receipt
        }
        const pending = run()
        options.pending.add(pending)
        try { return await pending }
        catch (error) { throw analysisFailure(error) }
        finally { options.pending.delete(pending) }
      },
    })))
  }
}
