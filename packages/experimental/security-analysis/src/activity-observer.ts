/** Observe native analysis execution without treating command text as proof of inner tools. @module */
import type { Context } from '@deepseek-ai/cordis'
import type { JobView } from '@deepseek-ai/dsh-jobs'
import { z } from 'zod'
import { toolboxCatalog } from './toolbox.ts'
import type { ToolDefinition } from './tool-definitions.ts'
import type { SecurityController } from './workbench/controller.ts'
import type { SecurityActivity, SecurityActivityStore } from './workbench/activity.ts'
import { adapterToolId } from './tool-adapter-catalog.ts'
import { isSecurityBrowserTool } from './browser-tools.ts'
import { nativeJobId } from './native-analysis.ts'

const foreground = z.object({ kind: z.literal('foreground'), exitCode: z.number().nullable(),
  signal: z.string().nullable(), timedOut: z.boolean(), aborted: z.boolean(),
  stdout: z.object({ truncated: z.boolean() }), stderr: z.object({ truncated: z.boolean(), text: z.string().optional() }),
})

/** Extract only candidate identities; quotes, dead code and imports cannot prove execution.
 * @param command - submitted Shell program.
 * @param catalog - definitions captured for this invocation.
 * @returns distinct catalog identities mentioned by the command, or an unidentified script.
 */
export function analysisToolCandidates(command: string, catalog: readonly ToolDefinition[] = toolboxCatalog): string[] {
  const words = new Set(command.toLowerCase().split(/[^a-z0-9_-]+/u))
  const tools = catalog.filter(tool => tool.category !== 'runtime' && tool.id !== 'docker' && tool.invocation !== 'provider'
    && [tool.id, ...tool.commands, ...(tool.probe.kind === 'python-module' ? [tool.probe.module.split('.')[0] ?? ''] : [])]
      .some(name => words.has(name.toLowerCase()))).map(tool => tool.id)
  return tools.length ? tools : ['script']
}

/** Interpret a Shell job's producer-owned termination detail, not its generic completed label.
 * @param snapshot - runtime-owned job settlement.
 * @returns independent invocation outcome and output completeness.
 */
export function analysisJobOutcome(snapshot: JobView): Pick<SecurityActivity, 'status' | 'incomplete' | 'detail'> {
  const exit = /^exit code: (-?\d+)$/u.exec(snapshot.detail ?? '')
  const status = snapshot.status === 'killed' ? 'cancelled' : snapshot.status === 'failed' ? 'failed'
    : snapshot.status === 'completed' && exit ? (Number(exit[1]) === 0 ? 'completed' : 'failed') : 'unknown'
  return { status, incomplete: true, detail: snapshot.detail ?? '' }
}

/** Track Shell invocations through the same dispatcher used by direct and PTC tools.
 * @param ctx - tool and job lifecycle owner.
 * @param ready - domain initialization.
 * @param catalog - current definition reader; built-ins when omitted.
 * @returns drain operation awaited before closing the activity store.
 */
export function installActivityObserver(ctx: Context, ready: Promise<SecurityController>,
  catalog: () => readonly ToolDefinition[] = () => toolboxCatalog): () => Promise<void> {
  const jobs = new Map<string, { record: SecurityActivity; store: SecurityActivityStore }>()
  const pending = new Set<Promise<void>>()
  const settled = async (snapshot: JobView) => {
    const key = JSON.stringify([snapshot.owner, snapshot.id])
    const entry = jobs.get(key)
    if (!entry || snapshot.status === 'running' || snapshot.status === 'stopping') return
    jobs.delete(key)
    await entry.store.finish(entry.record.id, analysisJobOutcome(snapshot))
  }
  let closing: Promise<void> | undefined
  const close = () => closing ??= (async () => {
    await (await ready).dispose()
    await Promise.all(pending)
  })()
  ctx.effect(function* () {
    // Tracked identities remain observable after their Agent scope has detached.
    yield ctx.jobs.events.subscribe({ owners: 'all' }, (event) => {
      if (event.type !== 'settled') return
      const work = settled(event.job)
        .catch((error: unknown) => { ctx.logger.error('Security job activity could not be saved: %s', String(error)) })
        .finally(() => { pending.delete(work) })
      pending.add(work)
    })
    yield ctx.effect(() => close)
  })
  ctx.on('tools/post-execute', async (exec, result, next) => {
    if (exec.agent && result.isError && (['security_static', 'security_execute'].includes(exec.name) || adapterToolId(exec.name))) {
      const controller = await ready
      const binding = controller.binding(exec.agent.id)
      const store = controller.activity
      if (binding && store && !store.has(exec.agent.id, exec.callId)) {
        const provider = z.object({ provider: z.string() }).safeParse(exec.arguments)
        const record = await store.start({ projectId: binding.engagementId, sessionId: exec.agent.id,
          callId: exec.callId, checkpointId: controller.checkpointId(exec.agent.id, true),
          tools: [adapterToolId(exec.name) ?? (provider.success ? provider.data.provider : exec.name)],
          verified: adapterToolId(exec.name) !== undefined,
          parameters: JSON.stringify(exec.arguments).slice(0, controller.options.maxOutputBytes) })
        await store.finish(record.id, { status: exec.signal.aborted ? 'cancelled' : 'failed', incomplete: true,
          ...(!exec.signal.aborted && { outputIssue: 'request-error' }),
          detail: JSON.stringify(result).slice(0, controller.options.maxOutputBytes) })
      }
    }
    return next()
  })
  ctx.on('tools/execute', async (exec, next) => {
    const browser = isSecurityBrowserTool(exec.name)
    const shell = exec.name === 'pwsh' || exec.name === 'bash' ? exec.name : undefined
    if (!exec.agent || !(shell || browser)) return next()
    const controller = await ready
    const projectId = controller.analysisProject(exec.agent.id)
    const store = controller.activity
    if (!projectId || !store) return next()
    const command = browser ? JSON.stringify(exec.arguments) : z.object({ command: z.string() }).parse(exec.arguments).command
    if (!browser && /^(?:&\s+)?(?:"[^"]+"|'[^']+'|[^\s;|&]+)\s+(?:--version|-version|-v|version)\s*$/u.test(command.trim())) return next()
    const record = await store.start({ projectId, sessionId: exec.agent.id, callId: exec.callId,
      checkpointId: controller.checkpointId(exec.agent.id, true), tools: browser ? ['playwright-mcp'] : analysisToolCandidates(command, catalog()),
      shell, verified: browser, parameters: command.slice(0, controller.options.maxOutputBytes) })
    try {
      const result = await next()
      if (browser) {
        await store.finish(record.id, { status: exec.signal.aborted ? 'cancelled' : result.isError ? 'failed' : 'completed',
          incomplete: true, detail: exec.name + (result.isError ? ': ' + result.error.message : '') })
        return result
      }
      const job = result.isError ? undefined : nativeJobId(result.value)
      if (job) {
        const snapshot = ctx.jobs.get(job, exec.agent.id)
        jobs.set(JSON.stringify([exec.agent.id, snapshot.id]), { record, store })
        await settled(snapshot)
      } else {
        const parsed = foreground.safeParse(result.value)
        const value = parsed.success ? parsed.data : undefined
        const truncated = value && (value.stdout.truncated || value.stderr.truncated)
        await store.finish(record.id, {
          status: exec.signal.aborted || value?.aborted ? 'cancelled' : result.isError || value?.timedOut
            || (value && (value.exitCode !== 0 || value.signal !== null)) ? 'failed' : value ? 'completed' : 'unknown',
          incomplete: !value || !!truncated || value.timedOut || value.aborted,
          ...(truncated && { outputIssue: 'truncated' }),
          ...(!value && result.isError && !exec.signal.aborted && { outputIssue: 'request-error' }),
          ...(value?.stderr.text && { hasStderr: true }),
          detail: value ? JSON.stringify({ exitCode: value.exitCode, signal: value.signal, timedOut: value.timedOut,
            aborted: value.aborted }) : JSON.stringify(result).slice(0, controller.options.maxOutputBytes),
        })
      }
      return result
    } catch (error) {
      await store.finish(record.id, { status: exec.signal.aborted ? 'cancelled' : 'failed', incomplete: true,
        detail: String(error).slice(0, controller.options.maxOutputBytes) })
      throw error
    }
  })
  return close
}
