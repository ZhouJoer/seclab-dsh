/** Durable execution observations, independent of project command revisions. @module */
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'
import { operationSchema, type SecurityCheckpoint, type WorkbenchView } from './model.ts'
import type { ProjectCoverage } from './coverage.ts'
import type { ToolboxEnvironment, ToolboxInventory } from '../toolbox-types.ts'

/** Identifies an observed invocation rather than an analyst claim. */
export type SecurityActivityId = Branded<'SecurityActivity'>
const activitySchema = z.object({
  id: z.string().transform(brandString<SecurityActivityId>),
  projectId: z.string(), sessionId: z.string(), callId: z.string(), checkpointId: z.string(),
  tools: z.array(z.string()).min(1), verified: z.boolean(),
  shell: z.enum(['pwsh', 'bash']).optional(),
  outputIssue: z.enum(['request-error', 'truncated']).optional(),
  hasStderr: z.boolean().optional(),
  status: z.enum(['running', 'completed', 'failed', 'cancelled', 'unknown']),
  incomplete: z.boolean(), parameters: z.string(), detail: z.string(), evidenceIds: z.array(z.string()),
  startedAt: z.number(), finishedAt: z.number().optional(), cursor: z.number().int().nonnegative(),
  startCursor: z.number().int().positive(),
}).strict()
/** One actual provider request or Shell invocation; named Shell tools remain unverified. */
export type SecurityActivity = z.infer<typeof activitySchema>
const briefSchema = z.object({
  projectId: z.string(), checkpointId: z.string(), text: z.string().max(300), next: z.string().max(300).default(''), updatedAt: z.number(),
  budget: z.object({ used: z.number(), limit: z.number().positive(), countCacheReads: z.boolean() }).strict().optional(),
}).strict()
/** Latest visible coordinator response for one direction; it never establishes a finding. */
export type SecurityActivityBrief = z.infer<typeof briefSchema>
/** Mutually exclusive call totals per direction. Candidate names stay in invocation details. */
export interface SecurityToolUsage {
  checkpointId: string
  /** Confirmed tool names for the request, or an empty string when attribution is unverified. */
  tool: string
  /** Requested interpreter, independent of any tool names mentioned in the command. */
  shell?: SecurityActivity['shell']
  /** Recognized command head, separate from the confirmed provider identity. */
  requestedProgram?: 'node' | 'python' | 'wsl'
  verified: boolean
  total: number
  running: number
  completed: number
  failed: number
  cancelled: number
  unknown: number
  incomplete: number
  /** Failed requests with no observed execution result. Included in failed and incomplete. */
  requestErrors?: number
  /** Confirmed stream truncations included in incomplete. */
  truncated?: number
  /** Successful outer calls that wrote to standard error. */
  withStderr?: number
}
/** Distinct invocations in one direction. Settlements and evidence links advance the change cursor only. */
export interface SecurityDirectionUsage {
  checkpointId: string
  total: number
  latestStart: number
  latestChange: number
}
/** Bounded details selected from the activity cursor visible to a client. */
export interface SecurityActivityPage {
  items: (SecurityActivity & { requestEnvironmentId?: string; requestedProgram?: SecurityToolUsage['requestedProgram'] })[]
  next: number | null
  through: number
}
/** Read-only environment preview. Runtime observations are cached and never trigger inspection. */
export interface SecurityPlacement {
  environments: (ToolboxEnvironment & { runtime: ToolboxInventory['runtime'] })[]
  routes: { tool: string; environmentId: string; fixed: boolean }[]
}
/** A subscription starts with a snapshot; subsequent frames replace only the changed projection. */
export type SecurityActivityFrame =
  | { type: 'snapshot'; cursor: number; view: WorkbenchView; coverage?: ProjectCoverage; placement?: SecurityPlacement; calls: SecurityDirectionUsage[]; usage: SecurityToolUsage[]; briefs: SecurityActivityBrief[] }
  | { type: 'activity'; cursor: number; calls: SecurityDirectionUsage[]; usage: SecurityToolUsage[]; briefs: SecurityActivityBrief[] }
  | { type: 'project'; view: WorkbenchView; coverage?: ProjectCoverage; placement?: SecurityPlacement }

/** Only literal command heads qualify. Arguments, imports and later statements can name unrelated programs. */
function requestedProgram(row: SecurityActivity): SecurityToolUsage['requestedProgram'] {
  if (row.verified || !row.shell) return
  let command = row.parameters.trimStart()
  if (row.shell === 'pwsh') {
    const setting = /^\$env:\w+[ \t]*=[ \t]*(?:'[^'\r\n]*'|"[^"$\x60\r\n]*"|\$env:\w+)[ \t]*;\s*/iu
    while (setting.test(command)) command = command.replace(setting, '')
    if (/^['"]/u.test(command)) return
    command = command.replace(/^&[ \t]+/u, '')
  }
  const head = /^(?:'([^'\r\n]+)'|"([^"$\x60\r\n]+)"|([^\s;|&'"$\x60#=<>*?()]+))(?=\s|$)/u.exec(command)
  const path = head?.[1] ?? head?.[2] ?? head?.[3]
  if (!path) return
  const name = row.shell === 'pwsh' ? path.split(/[\\/]/u).at(-1)?.toLowerCase() : path.split('/').at(-1)
  if (!name) return
  if (/^node(?:js)?(?:\.exe)?$/u.test(name)) return 'node'
  if (/^(?:py|python(?:\d+(?:\.\d+)?)?)(?:\.exe)?$/u.test(name)) return 'python'
  if (/^wsl(?:\.exe)?$/u.test(name)) return 'wsl'
}

/** Only a complete provider request identifies its environment. Other records may contain clipped command text. */
function invocationDetail(row: SecurityActivity): SecurityActivityPage['items'][number] {
  if (!row.verified) {
    const program = requestedProgram(row)
    return program ? { ...row, requestedProgram: program } : row
  }
  let parameters: unknown
  try { parameters = JSON.parse(row.parameters) }
  catch (error) {
    if (error instanceof SyntaxError) return row
    throw error
  }
  const operation = operationSchema.safeParse(parameters)
  return operation.success ? { ...row, requestEnvironmentId: operation.data.environmentId } : row
}

/** Serialized activity persistence; committed changes wake project-scoped followers. */
export class SecurityActivityStore {
  private readonly records = new Map<string, SecurityActivity>()
  private readonly briefs = new Map<string, SecurityActivityBrief>()
  private readonly listeners = new Set<(project: string) => void>()
  private chain = Promise.resolve()
  private closing = false
  private cursor = 0
  private constructor(
    private readonly save: (id: string, value: SecurityActivity) => Promise<void>,
    private readonly release: () => Promise<void>,
    private readonly saveBrief: (id: string, value: SecurityActivityBrief) => Promise<void>,
    private readonly removeInvocation: (id: string) => Promise<boolean>,
    private readonly removeBrief: (id: string) => Promise<boolean>,
  ) {}

  /** Open persisted observations and mark unfinished work as unknown without replaying it.
   * @param ctx - domain storage owner.
   * @returns recovered activity store.
   */
  static async open(ctx: Context): Promise<SecurityActivityStore> {
    const domain = await ctx.storageDomain.open(defineDomain({ name: 'security_activity', version: 1,
      tables: { invocations: domainTable(activitySchema), briefs: domainTable(briefSchema) } }))
    const table = domain.table('invocations')
    const store = new SecurityActivityStore(async (id, value) => { await table.put(id, value) }, () => domain.close(),
      async (id, value) => { await domain.table('briefs').put(id, value) }, id => table.delete(id), id => domain.table('briefs').delete(id))
    try {
      for (const [id, value] of domain.table('briefs').entries()) store.briefs.set(id, value)
      for (const [id, value] of table.entries()) {
        store.records.set(id, value)
        store.cursor = Math.max(store.cursor, value.cursor)
      }
      for (const value of store.records.values()) {
        if (value.status === 'running') await store.finish(value.id, {
          status: 'unknown', incomplete: true, detail: 'Host restarted before execution settled',
        })
      }
      return store
    } catch (error) { await domain.close(); throw error }
  }

  /** Save a completed turn's visible summary without creating a direction or changing approval revisions.
   * @param input - coordinator output and direction captured at turn completion.
   * @returns completion after persistence and notification.
   */
  updateBrief(input: SecurityActivityBrief): Promise<void> {
    return this.enqueue(async () => {
      const value = briefSchema.parse(input)
      const id = JSON.stringify([value.projectId, value.checkpointId])
      await this.saveBrief(id, value)
      this.briefs.set(id, value)
      for (const listener of this.listeners) listener(value.projectId)
    })
  }

  private projectBriefs(project: string): SecurityActivityBrief[] {
    return structuredClone([...this.briefs.values()].filter(value => value.projectId === project))
  }

  /** Wait for accepted execution settlements before reporting cancellation complete.
   * @returns completion after the current write queue drains.
   */
  async flush(): Promise<void> { await this.chain }
  /** Observe committed invocation and summary changes.
   * @param listener - receives the owning project after persistence.
   * @returns unsubscribe callback. */
  subscribe(listener: (project: string) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  /** Count each running invocation once across all projects.
   * @returns project-local running counts. */
  runningCounts(): Map<string, number> {
    const counts = new Map<string, number>()
    for (const record of this.records.values()) if (record.status === 'running') counts.set(record.projectId, (counts.get(record.projectId) ?? 0) + 1)
    return counts
  }
  /** Permanently remove a deleted task's observations and summaries.
   * @param projectId - project already removed from the authority journal.
   * @returns completion after serialized durable cleanup. */
  removeProject(projectId: string): Promise<void> {
    return this.enqueue(async () => {
      for (const [id, value] of this.records) if (value.projectId === projectId) {
        await this.removeInvocation(id); this.records.delete(id)
      }
      for (const [id, value] of this.briefs) if (value.projectId === projectId) {
        await this.removeBrief(id); this.briefs.delete(id)
      }
      for (const listener of this.listeners) listener(projectId)
    })
  }

  /** Check whether the dispatcher already observed this request.
   * @param sessionId - owning Session.
   * @param callId - stable tool-call identity.
   * @returns whether an invocation is already persisted.
   */
  has(sessionId: string, callId: string): boolean { return this.records.has(JSON.stringify([sessionId, callId])) }

  /** Count coordinator calls not covered by its latest saved progress, including after restart.
   * @param projectId - selected project.
   * @param sessionId - coordinator Session; delegated calls keep their own reporting lifecycle.
   * @param checkpoint - latest direction; legacy checkpoints use their saved update time.
   * @returns Current cursor, uncovered start count and status of the newest such start. Late settlements never reorder starts.
   */
  progress(projectId: string, sessionId: string, checkpoint?: SecurityCheckpoint): {
    cursor: number
    pending: number
    latest: Pick<SecurityActivity, 'callId' | 'status' | 'incomplete'> | undefined
  } {
    let pending = 0
    let latest: SecurityActivity | undefined
    for (const row of this.records.values()) {
      if (row.projectId !== projectId || row.sessionId !== sessionId) continue
      if (!checkpoint || (checkpoint.activityCursor === undefined
        ? row.startedAt > checkpoint.updatedAt : row.startCursor > checkpoint.activityCursor)) {
        pending++
        if (!latest || row.startCursor > latest.startCursor) latest = row
      }
    }
    return { cursor: this.cursor, pending,
      latest: latest && { callId: latest.callId, status: latest.status, incomplete: latest.incomplete } }
  }

  /** Read the original invocation for idempotent result recovery.
   * @param sessionId - originating Session identity.
   * @param callId - stable tool call identity.
   * @returns a detached record, or undefined before the invocation starts.
   */
  invocation(sessionId: string, callId: string): SecurityActivity | undefined {
    const record = this.records.get(JSON.stringify([sessionId, callId]))
    return record && structuredClone(record)
  }

  private enqueue<T>(run: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error('Security activity is closing'))
    const pending = this.chain.then(run)
    this.chain = pending.then(() => {}, () => {})
    return pending
  }
  private async persist(value: SecurityActivity): Promise<void> {
    const saved = activitySchema.parse({ ...value, cursor: this.cursor + 1 })
    await this.save(saved.id, saved)
    this.cursor = saved.cursor
    this.records.set(saved.id, saved)
  }
  private async commit(value: SecurityActivity): Promise<void> {
    await this.persist(value)
    for (const listener of this.listeners) listener(value.projectId)
  }

  /** Record the first start for a stable invocation identity.
   * @param input - Host-observed ownership and requested tool identities.
   * @returns persisted record; retries keep their original stage and count.
   */
  start(input: Pick<SecurityActivity, 'projectId' | 'sessionId' | 'callId' | 'checkpointId' | 'tools' | 'verified' | 'parameters' | 'shell'>): Promise<SecurityActivity> {
    return this.enqueue(async () => {
      const id = brandString<SecurityActivityId>(JSON.stringify([input.sessionId, input.callId]))
      const previous = this.records.get(id)
      if (previous) {
        if (previous.projectId !== input.projectId || previous.parameters !== input.parameters)
          throw new Error('Activity invocation identity was reused for a different request')
        return structuredClone(previous)
      }
      const value: SecurityActivity = { ...input, id, status: 'running', incomplete: false,
        detail: '', evidenceIds: [], startedAt: Date.now(), cursor: 0, startCursor: this.cursor + 1 }
      await this.commit(value)
      return structuredClone({ ...value, cursor: this.cursor })
    })
  }

  /** Settle an invocation once; cancellation and incomplete output stay independent.
   * @param id - recorded invocation.
   * @param result - observed terminal facts and optional saved evidence references.
   * @returns completion after persistence and notification.
   */
  finish(id: SecurityActivityId, result: Pick<SecurityActivity, 'status' | 'incomplete' | 'detail' | 'outputIssue' | 'hasStderr'> & { evidenceIds?: string[] }): Promise<void> {
    return this.enqueue(async () => {
      const previous = this.records.get(id)
      if (!previous) throw new Error('Unknown security activity')
      if (previous.status !== 'running') return
      await this.commit({ ...previous, ...result, finishedAt: Date.now() })
    })
  }

  /** Assign coordinator calls by start cursor or explicit citation. Late settlements keep their original start cursor.
   * Each saved row survives a later write failure. Subscribers receive one update for the committed rows even on failure.
   * @param projectId - project owning the committed checkpoint.
   * @param sessionId - coordinator that saved the checkpoint.
   * @param checkpointId - direction receiving the observations.
   * @param after - exclusive lower bound for calls since the previous checkpoint.
   * @param through - inclusive snapshot cutoff, also applied to explicitly cited calls.
   * @param callIds - when supplied, only these calls qualify, including those at or before the lower bound.
   * @param itemCheckpoints - preserve counts already assigned to these checklist items. Omit to allow reassignment.
   * @returns completion after persistence and notification. Retrying skips calls already assigned to this direction.
   */
  assignProgress(projectId: string, sessionId: string, checkpointId: string, after: number, through: number,
    callIds?: readonly string[], itemCheckpoints?: ReadonlySet<string>): Promise<void> {
    const cited = callIds && new Set(callIds)
    return this.enqueue(async () => {
      const before = this.cursor
      try {
        for (const value of this.records.values()) {
          if (value.projectId !== projectId || value.sessionId !== sessionId || value.checkpointId === checkpointId ||
            itemCheckpoints?.has(value.checkpointId) ||
            value.startCursor > through || (cited ? !cited.has(value.callId) : value.startCursor <= after)) continue
          await this.persist({ ...value, checkpointId })
        }
      } finally {
        if (this.cursor !== before) for (const listener of this.listeners) listener(projectId)
      }
    })
  }

  /** Attach saved auxiliary evidence to every recorded call it contains.
   * @param projectId - evidence project.
   * @param sessionId - Session supplying the recorded calls.
   * @param callIds - calls contained in the saved evidence.
   * @param evidenceId - committed evidence identity.
   * @returns completion after persisted links; retries do not duplicate references.
   */
  attachEvidence(projectId: string, sessionId: string, callIds: readonly string[], evidenceId: string): Promise<void> {
    return this.enqueue(async () => {
      for (const callId of callIds) {
        const value = this.records.get(JSON.stringify([sessionId, callId]))
        if (value?.projectId === projectId && !value.evidenceIds.includes(evidenceId)) {
          await this.commit({ ...value, evidenceIds: [...value.evidenceIds, evidenceId] })
        }
      }
    })
  }

  /** Aggregate only this project's observed invocations.
   * @param project - selected project.
   * @returns each call counted once, independently of the number of tool names in its parameters.
   */
  usage(project: string): SecurityToolUsage[] {
    return this.summarize(project).usage
  }

  private summarize(project: string) {
    const groups = new Map<string, SecurityToolUsage>()
    const directions = new Map<string, SecurityDirectionUsage>()
    for (const row of this.records.values()) {
      if (row.projectId !== project) continue
      const direction = directions.get(row.checkpointId) ?? { checkpointId: row.checkpointId, total: 0, latestStart: 0, latestChange: 0 }
      direction.total++
      direction.latestStart = Math.max(direction.latestStart, row.startCursor)
      direction.latestChange = Math.max(direction.latestChange, row.cursor)
      directions.set(row.checkpointId, direction)
      const tool = row.verified ? row.tools.join(', ') : ''
      const program = requestedProgram(row)
      const key = JSON.stringify([row.checkpointId, tool, row.verified, row.shell, program])
      const group: SecurityToolUsage = groups.get(key) ?? { checkpointId: row.checkpointId, tool, verified: row.verified,
        ...(row.shell && { shell: row.shell }),
        ...(program && { requestedProgram: program }),
        total: 0, running: 0, completed: 0, failed: 0, cancelled: 0, unknown: 0, incomplete: 0 }
      group.total++; group[row.status]++
      if (row.incomplete) group.incomplete++
      if (row.outputIssue === 'request-error') group.requestErrors = (group.requestErrors ?? 0) + 1
      if (row.outputIssue === 'truncated') group.truncated = (group.truncated ?? 0) + 1
      if (row.hasStderr && row.status === 'completed') group.withStderr = (group.withStderr ?? 0) + 1
      groups.set(key, group)
    }
    return { usage: [...groups.values()], calls: [...directions.values()] }
  }

  /** Read bounded details, retaining the client's first-page cutoff across pagination.
   * @param project - authorized project.
   * @param checkpointId - selected research direction, or empty for unclassified work.
   * @param offset - nonnegative page offset.
   * @param limit - validated deployment page size.
   * @param through - first-page cursor; omitted to capture the current cursor.
   * @returns page and next offset, with no records from other projects.
   */
  page(project: string, checkpointId: string, offset: number, limit: number, through = this.cursor): SecurityActivityPage {
    const selected = [...this.records.values()].filter(row => row.projectId === project && row.checkpointId === checkpointId
      && row.startCursor <= through)
    selected.sort((a, b) => b.startCursor - a.startCursor)
    return { items: structuredClone(selected.slice(offset, offset + limit).map(invocationDetail)), through,
      next: offset + limit < selected.length ? offset + limit : null }
  }

  /** Subscribe without losing changes between initial observation and listener registration.
   * @param project - authorized project.
   * @param view - current committed project projection.
   * @param subscribeProject - committed project-change subscription.
   * @param signal - connection lifetime.
   * @returns initial snapshot and coalesced projection updates.
   */
  async *follow(project: string, view: () => WorkbenchView, subscribeProject: (listener: () => void) => () => void,
    signal: AbortSignal): AsyncGenerator<SecurityActivityFrame, void> {
    signal.throwIfAborted()
    const dirty = { activity: false, project: false }
    let wake = () => {}
    const activityChanged = (id: string) => { if (this.closing || id === project) { dirty.activity = true; wake() } }
    this.listeners.add(activityChanged)
    const off = subscribeProject(() => { dirty.project = true; wake() })
    const aborted = () =>{  wake() }
    signal.addEventListener('abort', aborted, { once: true })
    try {
      yield { type: 'snapshot', cursor: this.cursor, view: view(), ...this.summarize(project), briefs: this.projectBriefs(project) }
      while (!signal.aborted && !this.closing) {
        const pending = Promise.withResolvers<void>()
        wake = () =>{  pending.resolve() }
        if (dirty.activity) {
          dirty.activity = false
          yield { type: 'activity', cursor: this.cursor, ...this.summarize(project), briefs: this.projectBriefs(project) }
        }
        else if (dirty.project) { dirty.project = false; yield { type: 'project', view: view() } }
        else await pending.promise
      }
    } finally { this.listeners.delete(activityChanged); off(); signal.removeEventListener('abort', aborted) }
  }

  /** Close followers before waiting for accepted writes and releasing storage.
   * @returns completion after storage closes.
   */
  async close(): Promise<void> {
    this.closing = true
    for (const listener of this.listeners) listener('')
    this.listeners.clear()
    await this.chain
    await this.release()
  }
}
