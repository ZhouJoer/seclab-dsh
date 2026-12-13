/** Restore the requested scope and prior-work notices from already recorded, project-local reads. @module */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { resolve } from 'node:path'
import { z } from 'zod'
import { analysisDirectory } from './analysis-workspace.ts'
import { objectiveSource, objectiveSourceSchema } from './objective-source.ts'
import type { Engagement, WorkbenchView } from './workbench/model.ts'

const read = z.object({ path: z.string(), lines: z.array(z.object({ text: z.string() })), truncatedLines: z.array(z.number()).optional() })
const write = z.object({ path: z.string(), operation: z.enum(['write', 'create', 'overwrite']) })
const schema = z.object({
  inherited: z.number(), projectId: z.string().nullable(), request: z.string(), latest: z.string(),
  reads: z.array(z.string()), written: z.array(z.string()),
  objectiveSource: objectiveSourceSchema.optional(),
  priorWork: z.array(z.object({ callId: z.string(), path: z.string() })),
})
type State = z.infer<typeof schema>
function normalized(path: string) { return path.replaceAll('\\', '/').toLowerCase() }

function named(request: string, path: string) {
  const target = normalized(path)
  const name = target.split('/').at(-1)
  const text = normalized(request)
  return text.includes(target) || !!name && text.split(/[\s@"'<>()]/u).some(part => part === name || target.endsWith('/' + part) && part.includes('/'))
}

/** Identify likely earlier generated work before an independent analysis reads it.
 * @param request - original task text.
 * @param path - requested document.
 * @returns whether the operator explicitly asked for independent work and did not name this output.
 */
function independentReadConflict(request: string, path: string): boolean {
  return /(?:独立完成|独立分析|禁止参考|不要参考|不参考|不(?:要|得|能)?作弊|盲测|independent(?:ly)?|blind test|no cheating|without (?:prior|previous))/iu.test(request)
    && priorOutput(path) && !named(request, path)
}

function priorOutput(path: string): boolean {
  return /(?:^|\/)[^/]*(?:解题记录|解题报告|分析报告|题解|write[-_ ]?up|solution|answer[-_ ]?key)[^/]*\.(?:md|txt|pdf|html?)$/iu.test(normalized(path))
    || /(?:^|\/)(?:\.dsh\/analysis|[^/]+[_-]analysis|[^/]+[_-]reports?)\//iu.test(normalized(path))
}

const projection: ProjectionDefinition<'securityTaskSources', State> = {
  key: 'securityTaskSources', stateSchema: schema, stateVersion: 0,
  init: (_header, inherited) => ({ inherited, projectId: null, request: '', latest: '', reads: [], written: [], priorWork: [] }),
  apply(state, event) {
    if (event.seq < state.inherited) return state
    if (event.type === 'user/message' && event.surfaceOp === 'append') {
      const { source, content } = event.data
      if (source.kind === 'user') {
        const latest = content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
        return { ...state, latest, request: state.request || latest }
      }
      if (source.kind === 'security-task-context' && source.projectId !== state.projectId)
        return { inherited: state.inherited, projectId: source.projectId, request: state.latest,
          latest: state.latest, reads: [], written: [], priorWork: [] }
    }
    if (event.type === 'tool/call' && event.data.name === 'read')
      return { ...state, reads: [...state.reads, event.data.callId] }
    if (event.type === 'step/end' && state.reads.length) return { ...state, reads: [] }
    if (event.type !== 'tool/result' || event.surfaceOp !== 'append' || event.data.message.isError) return state
    const callId = event.data.message.toolCallId
    if (!state.reads.includes(callId)) {
      const saved = write.safeParse(event.data.meta)
      if (!saved.success) return state
      return { ...state, written: [...new Set([...state.written, normalized(saved.data.path)])].slice(-30) }
    }
    const input = read.safeParse(event.data.meta)
    if (!input.success) return state
    const { path, lines, truncatedLines } = input.data
    if (named(state.request, path)) {
      if (truncatedLines?.length || state.objectiveSource) return state
      const source = objectiveSource(state.request, { callId, lines: lines.map(row => row.text) })
      return source ? { ...state, objectiveSource: source } : state
    }
    if (!priorOutput(path) || state.written.includes(normalized(path)) || state.priorWork.some(row => row.path === path)) return state
    return { ...state, priorWork: [...state.priorWork, { callId, path }].slice(-30) }
  },
}

type TaskSources = (agent: Agent, project: Engagement, readPath?: string) =>
  Pick<WorkbenchView, 'objectiveSource' | 'priorWork'> & { exclude?: boolean }

/** Register one host-only projection. Only the current project's coordinator consumes the result.
 * @param ctx - owning security service.
 * @returns a synchronous reader of recorded selection and history, scoped to the supplied project.
 */
export async function installTaskSources(ctx: Context): Promise<TaskSources> {
  const handle = await ctx.sessionProjections.register(projection)
  return (agent: Agent, project: Engagement, readPath?: string) => {
    const state = handle.stateOf(agent.session)
    const local = state.projectId === project.id
    const request = project.objective || (local ? state.request : '')
    const source = objectiveSource(request) ?? (local ? state.objectiveSource : undefined)
    const cwd = agent.session.header.cwd
    const own = analysisDirectory(cwd, { engagementId: project.id, sessionId: agent.id })
    const current = (path: string) => !!cwd && !!own && normalized(resolve(cwd, path)).startsWith(normalized(own) + '/')
    const priorWork = local ? state.priorWork.filter(row => !current(row.path)) : []
    return {
      ...(readPath && !current(readPath) && !(local && state.written.includes(normalized(readPath)))
        && independentReadConflict(request, readPath) && { exclude: true }),
      ...(source && { objectiveSource: source }),
      ...(priorWork.length && { priorWork }),
    }
  }
}
