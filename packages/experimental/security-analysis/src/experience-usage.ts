/** Evidence links for reviewed methods. Only committed notices and host tool receipts affect attribution. @module */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionSeq, type Session } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
import { discoveryHeader } from './experience-discovery.ts'
import type { EngagementId } from './workbench/model.ts'

const sequence = z.number().int().nonnegative().transform(SessionSeq)
const call = z.object({
  id: z.string().transform(ToolCallId), name: z.string(), start: sequence, result: sequence.optional(),
  method: z.string().optional(), assessment: z.string().optional(),
})
const outcome = z.enum(['supported', 'contradicted', 'inconclusive'])
const link = z.object({ assessment: sequence, check: sequence, outcome })
const usage = z.object({
  key: z.string(), suggested: sequence.optional(), delivered: sequence.optional(), source: sequence.optional(), opened: sequence.optional(),
  candidate: link.extend({ source: sequence }).optional(), linked: link.optional(), applied: sequence.optional(),
})
const schema = z.object({
  inherited: z.number().int().nonnegative(), project: z.string().transform(brandString<EngagementId>).nullable(),
  awaitingUser: z.boolean(), capacity: z.number().int().positive(), calls: z.array(call), methods: z.array(usage),
})
type State = z.infer<typeof schema>
type Usage = z.infer<typeof usage>
const help = z.object({ experience: z.string().min(1), assessment: z.string().optional() })
const suggestions = z.array(z.object({ key: z.string().min(1) }))
const assessment = z.object({
  status: z.enum(['supported', 'contradicted', 'inconclusive', 'advice']), scientificallyVerified: z.literal(false),
  assessment: z.object({ scope: z.string().trim().min(1), outcome,
    evidenceRefs: z.array(z.string()).min(1), checkRefs: z.array(z.string()).min(1) }),
})

function parse(text: string): unknown {
  try { return JSON.parse(text) }
  catch (_invalidJson) { return undefined /* Errors and ordinary tool text do not establish an evidence link. */ }
}

function put(state: State, change: Usage): State {
  const prior = state.methods.find(row => row.key === change.key)
  const updated = { ...prior, ...change }
  if (change.applied === undefined && (change.linked || (change.source !== undefined && change.source !== prior?.source)))
    delete updated.applied
  if (change.source !== undefined) delete updated.candidate
  if (change.delivered !== undefined && change.source !== prior?.source) delete updated.linked
  return { ...state, methods: [...state.methods.filter(row => row !== prior), updated].slice(-state.capacity) }
}

function recordAssessment(state: State, text: string, seq: SessionSeq): State {
  const receipt = assessment.safeParse(parse(text)).data
  if (!receipt) return state
  const { evidenceRefs, checkRefs, outcome } = receipt.assessment
  if (receipt.status !== outcome && !(receipt.status === 'advice' && outcome === 'inconclusive')) return state
  const sources = state.calls.filter(row => row.result !== undefined && evidenceRefs.includes(row.id))
  for (const method of state.methods) {
    const start = method.delivered ?? method.opened
    if (start === undefined) continue
    // A lookup alone cannot associate an arbitrary later assessment with the method.
    if (method.source === undefined && evidenceRefs.length !== 1) continue
    const source = sources.find(row => method.source === undefined ? row.start > start : row.result === method.source)
    const observation = source?.result
    if (observation === undefined) continue
    const check = state.calls.find(row => row.start > start && row.start > observation && row.result !== undefined
      && checkRefs.includes(row.id) && !evidenceRefs.includes(row.id))
    const last = method.linked ?? method.candidate
    if (check?.result === undefined || (last && check.result <= last.check)) continue
    const checked = { assessment: seq, check: check.result, outcome }
    state = put(state, method.source === undefined ? { key: method.key, candidate: { ...checked, source: observation } }
      : { key: method.key, source: observation, linked: checked })
  }
  return state
}

function matchesAssessment(method: Usage | undefined, ref: string) {
  const checked = method?.linked ?? method?.candidate
  const source = method?.source ?? method?.candidate?.source
  if (source === undefined || !checked || ref !== 'r' + String(checked.assessment)) return
  const { assessment, check, outcome } = checked
  return { source, linked: { assessment, check, outcome } }
}

function projection(capacity: number): ProjectionDefinition<'securityExperienceUsage', State> {
  const empty = (inherited: number, project: State['project']): State => ({
    inherited, project, awaitingUser: false, capacity, methods: [], calls: [],
  })
  return {
    key: 'securityExperienceUsage', stateVersion: 2,
    stateSchema: schema.refine(s => s.capacity === capacity && s.calls.length <= capacity && s.methods.length <= capacity),
    init: (_header, inherited) => empty(inherited, null),
    apply(state, event) {
      if (event.seq < state.inherited) return state
      // A steering message after the first step continues the same request. Internal turns can have no user.
      if (event.type === 'turn/start') return { ...state, awaitingUser: true }
      if (event.type === 'step/end' && state.awaitingUser) return { ...state, awaitingUser: false }
      if (event.type === 'user/message' && event.surfaceOp === 'append') {
        const source = event.data.source
        if (source.kind === 'user') return state.awaitingUser ? empty(state.inherited, state.project) : state
        if (source.kind === 'security-task-context' && source.projectId !== state.project) return empty(state.inherited, source.projectId)
        if (source.kind !== 'plugin:security-analysis-budget' || !state.project) return state
        for (const part of event.data.content) {
          if (part.type !== 'text') continue
          if (part.text.startsWith(discoveryHeader)) {
            const items = suggestions.safeParse(parse(part.text.slice(discoveryHeader.length))).data
            for (const item of items ?? []) state = put(state, { key: item.key, suggested: event.seq })
            continue
          }
          for (const match of part.text.matchAll(/^Method ([a-z][a-z0-9-]*) for r(\d+)\. /gmu)) {
            const result = state.calls.find(row => row.result === Number(match[2]))?.result
            if (result !== undefined && match[1]) state = put(state, { key: match[1], delivered: event.seq, source: result })
          }
        }
        return state
      }
      if (!state.project) return state
      if (event.type === 'tool/call') {
        const { name, callId: id } = event.data
        const request = name === 'security_help' ? help.safeParse(parse(event.data.arguments)).data : undefined
        const row = { name, id, start: event.seq, ...request && !request.experience.startsWith('?')
          ? { method: request.experience, ...request.assessment ? { assessment: request.assessment } : {} } : {} }
        return { ...state, calls: [...state.calls.filter(item => item.id !== id), row].slice(-capacity) }
      }
      if (event.type !== 'tool/result' || event.surfaceOp !== 'append') return state
      const message = event.data.message
      const row = state.calls.find(item => item.id === message.toolCallId && item.result === undefined)
      if (!row) return state
      if (message.isError) return { ...state, calls: state.calls.filter(item => item !== row) }
      state = { ...state, calls: state.calls.map(item => item === row ? { ...item, result: event.seq } : item) }
      if (row.name === 'premise_check') {
        const text = message.content.filter(block => block.type === 'text').map(block => block.text).join('')
        return recordAssessment(state, text, event.seq)
      }
      if (!row.method) return state
      const prior = state.methods.find(item => item.key === row.method)
      if (row.assessment) {
        const checked = matchesAssessment(prior, row.assessment)
        return checked ? put(state, { key: row.method, ...checked, applied: event.seq }) : state
      }
      return prior?.opened === undefined ? put(state, { key: row.method, opened: event.seq }) : state
    },
  }
}

/** Host-only attribution readers. Result references are local to the selected Session and project. */
export interface ExperienceUsage {
  /** Committed summaries and successful result positions used by the scheduler. */
  delivery(session: Session, project: string): {
    delivered: string[]
    result: (id: ToolCallId) => SessionSeq | undefined
  }
  /** A method may be confirmed even when its check contradicted the premise. */
  status(session: Session, project: string): (Usage & {
    state: 'suggested' | 'delivered' | 'opened' | 'linked' | 'applied'
  })[]
  /** Return only the matching assessment for a currently tracked method. */
  verify(session: Session, project: string, key: string, ref: string): Usage['linked']
}

/** Register per-request attribution. No model assertion or successful lookup alone marks a method applied.
 * @param ctx Host that owns the projection.
 * @param capacity Maximum number of recent calls and methods retained per Session.
 * @returns Readers scoped to the current project and a verifier for the optional adoption receipt.
 */
export async function registerExperienceUsage(ctx: Context, capacity: number): Promise<ExperienceUsage> {
  const handle = await ctx.sessionProjections.register(projection(capacity))
  function read(session: Session, project: string) {
    const state = handle.stateOf(session)
    return state.project === project ? state : undefined
  }
  return {
    delivery(session: Session, project: string) {
      const state = read(session, project)
      return { delivered: state?.methods.filter(row => row.delivered !== undefined).map(row => row.key) ?? [],
        result: (id: ToolCallId) => state?.calls.find(row => row.id === id)?.result }
    },
    status(session: Session, project: string) {
      return read(session, project)?.methods.map(row => ({ ...row, state: row.applied !== undefined ? 'applied'
        : row.linked ? 'linked' : row.opened !== undefined ? 'opened' : row.delivered !== undefined ? 'delivered' : 'suggested' })) ?? []
    },
    verify(session: Session, project: string, key: string, ref: string) {
      const method = read(session, project)?.methods.find(row => row.key === key)
      return matchesAssessment(method, ref)?.linked
    },
  }
}
