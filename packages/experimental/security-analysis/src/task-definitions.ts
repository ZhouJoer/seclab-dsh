/** Registry-owned analysis task and evidence-step definitions. @module */
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { z } from 'zod'
import { analysisModuleIdSchema, type AnalysisModuleId, type AnalysisModuleRegistry,
  type ModuleSelection } from './analysis-modules.ts'
import type { AnalysisOperation } from './workbench/model.ts'
import type { AnalysisResult } from './workbench/providers.ts'
import type { DelegatedRole, SecurityRole } from './workbench/roles.ts'

/** Stable task-definition identity persisted in delegation rows. */
export type AnalysisTaskId = Branded<'AnalysisTask'>
/** Stable named step within one task definition. */
export type AnalysisStepId = Branded<'AnalysisStep'>

/** Persisted task IDs remain open so plugin-owned and historical values can be decoded. */
export const analysisTaskIdSchema = z.string().trim().min(1).max(128)
  .regex(/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/u, 'Invalid analysis task ID')
  .transform(brandString<AnalysisTaskId>)

/** Named task-step IDs are stable within one descriptor version. */
export const analysisStepIdSchema = z.string().trim().min(1).max(128)
  .regex(/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/u, 'Invalid analysis step ID')
  .transform(brandString<AnalysisStepId>)

/** Fixed roles remain owned by the Workbench authority model. */
const delegatedRoles = ['reconnaissance', 'reverse-analyst', 'web-analyst', 'researcher', 'reviewer'] as const
const delegatedRoleSchema = z.enum(delegatedRoles)
const securityRoleSchema = z.enum(['coordinator', ...delegatedRoles])

/** Target identities fixed by the Workbench before a step adapter is called. */
export interface AnalysisStepTarget {
  assetId: string
  environmentId: string
}

/** Executable step adapter whose result can enter Workbench only as evidence. */
export interface AnalysisStepExecution {
  /** Validate JSON supplied to this named step. */
  inputSchema: z.ZodType<JsonValue>
  /** Validate the provider's JSON bytes before evidence adaptation. */
  outputSchema: z.ZodType<JsonValue>
  /** Resolve a static provider request for the fixed target. */
  operation(input: JsonValue, target: AnalysisStepTarget): AnalysisOperation
  /** Adapt validated provider output without committing project state. */
  evidenceAdapter(output: JsonValue, result: AnalysisResult): AnalysisResult
}

/** One ordered task step; steps without execution describe existing model-led work. */
export interface AnalysisStepDefinition {
  id: AnalysisStepId
  title: string
  description: string
  roles: readonly SecurityRole[]
  moduleIds: readonly AnalysisModuleId[]
  tools: readonly string[]
  execution?: AnalysisStepExecution | undefined
}

/** Completion rules remain declarative; evidence, review and report are still Workbench-owned. */
export type AnalysisTaskCompletion =
  | { kind: 'delegation-report' }
  | { kind: 'all-evidence-steps' }

/** Complete plugin contribution for one task type. */
export interface AnalysisTaskDefinition {
  id: AnalysisTaskId
  version: string
  description: string
  prompt: string
  roles: readonly SecurityRole[]
  defaultFor: readonly DelegatedRole[]
  moduleIds: readonly AnalysisModuleId[]
  tools: readonly string[]
  inputSchema: z.ZodType<JsonValue>
  outputSchema: z.ZodType<JsonValue>
  completion: AnalysisTaskCompletion
  steps: readonly AnalysisStepDefinition[]
  status: 'active' | 'historical'
}

/** JSON-safe task metadata returned to discovery clients. */
export interface AnalysisTaskDescriptor {
  id: AnalysisTaskId
  version: string
  description: string
  roles: readonly SecurityRole[]
  moduleIds: readonly AnalysisModuleId[]
  tools: readonly string[]
  completion: AnalysisTaskCompletion
  steps: readonly {
    id: AnalysisStepId
    title: string
    description: string
    roles: readonly SecurityRole[]
    moduleIds: readonly AnalysisModuleId[]
    tools: readonly string[]
    executable: boolean
  }[]
}

const descriptorDataSchema = z.object({
  id: analysisTaskIdSchema,
  version: z.string().trim().min(1).max(64),
  description: z.string().trim().min(1).max(1000),
  prompt: z.string().trim().min(1).max(8000),
  roles: z.array(securityRoleSchema).min(1),
  defaultFor: z.array(delegatedRoleSchema),
  moduleIds: z.array(analysisModuleIdSchema),
  tools: z.array(z.string().trim().min(1).max(256)),
  completion: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('delegation-report') }).strict(),
    z.object({ kind: z.literal('all-evidence-steps') }).strict(),
  ]),
  steps: z.array(z.object({
    id: analysisStepIdSchema,
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(1000),
    roles: z.array(securityRoleSchema).min(1),
    moduleIds: z.array(analysisModuleIdSchema),
    tools: z.array(z.string().trim().min(1).max(256)),
  }).strict()),
  status: z.enum(['active', 'historical']),
}).strict()

function repeated(values: readonly string[]): boolean { return new Set(values).size !== values.length }

/** Reversible task registry layered over the closed Workbench authority and evidence model. */
export class TaskDefinitionRegistry {
  private readonly values = new Map<AnalysisTaskId, AnalysisTaskDefinition>()
  private readonly defaults = new Map<DelegatedRole, AnalysisTaskId>()

  constructor(private readonly modules: AnalysisModuleRegistry) {}

  /**
   * Register one task after all referenced modules are active.
   * @param definition - task metadata, schemas, ordered steps and evidence adapters.
   * @returns disposer removing the task and its default-role bindings.
   */
  register(definition: AnalysisTaskDefinition): () => void {
    const data = descriptorDataSchema.parse({
      id: definition.id, version: definition.version, description: definition.description, prompt: definition.prompt,
      roles: definition.roles, defaultFor: definition.defaultFor, moduleIds: definition.moduleIds,
      tools: definition.tools, completion: definition.completion, status: definition.status,
      steps: definition.steps.map(step => ({ id: step.id, title: step.title, description: step.description,
        roles: step.roles, moduleIds: step.moduleIds, tools: step.tools })),
    })
    if (this.values.has(data.id)) throw new Error(`Duplicate analysis task: ${data.id}`)
    if (repeated(data.roles) || repeated(data.defaultFor) || repeated(data.moduleIds) || repeated(data.tools)
      || repeated(data.steps.map(step => step.id))) throw new Error(`Analysis task ${data.id} has repeated descriptor entries`)
    for (const role of data.defaultFor) {
      if (!data.roles.includes(role)) throw new Error(`Analysis task ${data.id} cannot default an unsupported role ${role}`)
      if (this.defaults.has(role)) throw new Error(`Analysis role ${role} already has a default task`)
    }
    for (const moduleId of data.moduleIds)
      if (!this.modules.hasActive(moduleId)) throw new Error(`Analysis task ${data.id} requires unavailable module ${moduleId}`)
    for (const step of data.steps) {
      if (repeated(step.roles) || repeated(step.moduleIds) || repeated(step.tools))
        throw new Error(`Analysis step ${data.id}/${step.id} has repeated descriptor entries`)
      if (step.roles.some(role => !data.roles.includes(role)))
        throw new Error(`Analysis step ${data.id}/${step.id} uses a role outside its task`)
      if (step.moduleIds.some(moduleId => !data.moduleIds.includes(moduleId)))
        throw new Error(`Analysis step ${data.id}/${step.id} uses a module outside its task`)
      if (definition.steps.find(candidate => candidate.id === step.id)?.execution && !step.moduleIds.length)
        throw new Error(`Executable analysis step ${data.id}/${step.id} must name an owning module`)
    }
    const steps = definition.steps.map((step, index) => {
      const parsed = data.steps[index]
      if (!parsed) throw new Error(`Analysis task ${data.id} lost step ${step.id} during validation`)
      return { ...step, ...parsed, roles: [...parsed.roles], moduleIds: [...parsed.moduleIds], tools: [...parsed.tools] }
    })
    const stored: AnalysisTaskDefinition = { ...definition, ...data, roles: [...data.roles], defaultFor: [...data.defaultFor],
      moduleIds: [...data.moduleIds], tools: [...data.tools], completion: { ...data.completion }, steps }
    this.values.set(stored.id, stored)
    for (const role of stored.defaultFor) this.defaults.set(role, stored.id)
    return () => {
      if (this.values.get(stored.id) !== stored) return
      this.values.delete(stored.id)
      for (const role of stored.defaultFor) if (this.defaults.get(role) === stored.id) this.defaults.delete(role)
    }
  }

  /** Require a registered task, including a historical definition for persisted rows.
   * @param id - task identity.
   * @returns the registered definition.
   */
  get(id: AnalysisTaskId): AnalysisTaskDefinition {
    const definition = this.values.get(id)
    if (!definition) throw new Error(`Unavailable analysis task: ${id}`)
    return definition
  }

  /** Resolve an explicit or role-default task and enforce the closed role set.
   * @param role - delegated Workbench role.
   * @param requested - optional task identity.
   * @returns compatible registered task identity.
   */
  resolve(role: DelegatedRole, requested?: AnalysisTaskId): AnalysisTaskId {
    const id = requested ?? this.defaults.get(role)
    if (id === undefined) throw new Error(`No default analysis task is registered for role ${role}`)
    const definition = this.get(id)
    if (!definition.roles.includes(role)) throw new Error('Task is incompatible with the delegated role')
    return id
  }

  /** Discover active task descriptors without executable callbacks or schemas.
   * @returns JSON-safe task metadata in registration order.
   */
  list(): AnalysisTaskDescriptor[] {
    return [...this.values.values()].filter(task => task.status === 'active'
      && task.moduleIds.every(moduleId => this.modules.hasActive(moduleId))).map(task => ({
      id: task.id, version: task.version, description: task.description, roles: [...task.roles],
      moduleIds: [...task.moduleIds], tools: [...task.tools], completion: { ...task.completion },
      steps: task.steps.map(step => ({ id: step.id, title: step.title, description: step.description,
        roles: [...step.roles], moduleIds: [...step.moduleIds], tools: [...step.tools], executable: step.execution !== undefined })),
    }))
  }

  /** Resolve one executable step for a bound role and selected modules.
   * @param taskId - active task identity.
   * @param stepId - named step identity.
   * @param role - caller's durable role.
   * @param selection - committed module selection.
   * @returns executable step definition.
   */
  executableStep(taskId: AnalysisTaskId, stepId: AnalysisStepId, role: SecurityRole,
    selection: ModuleSelection | undefined): AnalysisStepDefinition & { execution: AnalysisStepExecution } {
    const task = this.get(taskId)
    if (task.status !== 'active') throw new Error(`Analysis task is unavailable for new execution: ${taskId}`)
    if (!task.roles.includes(role)) throw new Error('Task is incompatible with the delegated role')
    for (const moduleId of task.moduleIds) {
      if (!this.modules.hasActive(moduleId)) throw new Error(`Analysis task requires available module ${moduleId}`)
      if (!selection?.modules.includes(moduleId)) throw new Error(`Analysis task requires selected module ${moduleId}`)
    }
    const step = task.steps.find(candidate => candidate.id === stepId)
    if (!step?.execution) throw new Error(`Unavailable executable analysis step: ${taskId}/${stepId}`)
    if (!step.roles.includes(role)) throw new Error('Analysis step is incompatible with the delegated role')
    for (const moduleId of step.moduleIds)
      if (!selection?.modules.includes(moduleId)) throw new Error(`Analysis step requires selected module ${moduleId}`)
    return { ...step, execution: step.execution }
  }

  /** Resolve plugin tools allowed by active tasks for a closed role.
   * @param role - bound Workbench role.
   * @param selection - committed module selection.
   * @returns contributed tool names.
   */
  toolsForRole(role: SecurityRole, selection: ModuleSelection | undefined): string[] {
    return [...new Set([...this.values.values()].filter(task => task.status === 'active' && task.roles.includes(role)
      && task.moduleIds.every(moduleId => this.modules.hasActive(moduleId) && selection?.modules.includes(moduleId)))
      .flatMap(task => [task.tools, ...task.steps.filter(step => step.roles.includes(role)
        && step.moduleIds.every(moduleId => this.modules.hasActive(moduleId)
          && selection?.modules.includes(moduleId))).map(step => step.tools)]).flat())]
  }
}

const taskId = (value: string): AnalysisTaskId => analysisTaskIdSchema.parse(value)
const stepId = (value: string): AnalysisStepId => analysisStepIdSchema.parse(value)
const jsonSchema: z.ZodType<JsonValue> = z.json()

/** Built-in task definitions preserving current delegated behavior. */
export const builtinAnalysisTaskDefinitions: readonly AnalysisTaskDefinition[] = [
  { id: taskId('inventory'), version: '1', description: 'Inventory assets and candidate entry points.',
    prompt: 'Deliver an asset inventory and candidate entry points, each linked to observations; list inaccessible environments separately.',
    roles: ['reconnaissance'], defaultFor: ['reconnaissance'], moduleIds: [], tools: [], inputSchema: jsonSchema, outputSchema: jsonSchema,
    completion: { kind: 'delegation-report' }, status: 'active',
    steps: [{ id: stepId('inventory'), title: 'Inventory', description: 'Identify composition, architecture clues and exposed names.',
      roles: ['reconnaissance'], moduleIds: [], tools: [] }] },
  { id: taskId('surface'), version: '1', description: 'Map reachable entry points and operations.',
    prompt: 'Deliver an entry-point map with inputs, trust boundaries, callers and reachable operations. State what has not been examined.',
    roles: ['reverse-analyst', 'web-analyst'], defaultFor: ['reverse-analyst', 'web-analyst'], moduleIds: [], tools: [],
    inputSchema: jsonSchema, outputSchema: jsonSchema, completion: { kind: 'delegation-report' }, status: 'active',
    steps: [{ id: stepId('map-surface'), title: 'Map attack surface', description: 'Connect inputs, callers and reachable operations.',
      roles: ['reverse-analyst', 'web-analyst'], moduleIds: [], tools: [] }] },
  { id: taskId('assessment'), version: '1', description: 'Assess one plausible weakness against evidence.',
    prompt: 'For each plausible weakness, assess applicability, supporting and contrary evidence, impact and uncertainty. Propose a controlled runtime check only when static material does not resolve it; do not execute the proposal.',
    roles: ['reverse-analyst', 'web-analyst', 'researcher'], defaultFor: ['researcher'], moduleIds: [], tools: [],
    inputSchema: jsonSchema, outputSchema: jsonSchema, completion: { kind: 'delegation-report' }, status: 'active',
    steps: [{ id: stepId('assess'), title: 'Assess evidence', description: 'Compare supporting and contrary observations.',
      roles: ['reverse-analyst', 'web-analyst', 'researcher'], moduleIds: [], tools: [] }] },
  { id: taskId('review'), version: '1', description: 'Independently review a recorded finding or evidence question.',
    prompt: 'Judge a recorded finding of the assigned asset. When the task data names the finding with its hash, use that identity and hash directly; otherwise read the finding ID and its current hash with security_scope. Verify the cited functions and lines with the native read tool before judging. When the explanation rests on an existing check or guard, read the reviewed experience guard-coverage with security_help and evaluate that guard at the extreme value of every input it reads before upholding the conclusion. Persist the verdict with the security_review tool, which is a dedicated tool and not a security_command action; pass the bound findingId (and omit findingHash when the task data carries the bound hash), basis, supporting and opposing evidence, explanation and uncertainty, and make the verdict confirmed, refuted or inconclusive. Persist as soon as the verdict is determined, before writing the final explanation. Choose basis runtime only when the task record holds a completed approved validation of the finding; choose static only when complete implementation evidence collected through security_static already exists — native read verification informs the judgement but does not create implementation evidence. If the bound hash no longer matches, the finding changed after dispatch: do not submit a new hash; return the verified analysis through structured_output. Without a recorded finding, return the evidence assessment through structured_output with summary, evidenceIds, uncertainty and nextSteps; state that no finding review was persisted. Never invent finding IDs or hashes.',
    roles: ['reviewer'], defaultFor: ['reviewer'], moduleIds: [], tools: ['security_review'], inputSchema: jsonSchema, outputSchema: jsonSchema,
    completion: { kind: 'delegation-report' }, status: 'active',
    steps: [{ id: stepId('review'), title: 'Review', description: 'Verify cited evidence and persist or return an independent verdict.',
      roles: ['reviewer'], moduleIds: [], tools: ['security_review'] }] },
  { id: taskId('mining'), version: '1', description: 'Dedicated Workbench mining delegation excluded from ordinary discovery.',
    prompt: 'Rediscover one candidate weakness end to end: name the root cause with file and line references and the violated invariant, construct a minimal reproducer, and propose the build and validation plans for the coordinator to approve. Report affected conditions from source evidence, and state exactly what remains unvalidated.',
    roles: ['reverse-analyst'], defaultFor: [], moduleIds: [], tools: [], inputSchema: jsonSchema, outputSchema: jsonSchema,
    completion: { kind: 'delegation-report' }, status: 'historical',
    steps: [{ id: stepId('rediscover'), title: 'Rediscover', description: 'Trace one historical Workbench mining candidate end to end.',
      roles: ['reverse-analyst'], moduleIds: [], tools: [] }] },
]

/** Create a task registry populated with built-in definitions.
 * @param modules - matching module registry.
 * @returns initialized task registry.
 */
export function createBuiltinTaskDefinitionRegistry(modules: AnalysisModuleRegistry): TaskDefinitionRegistry {
  const registry = new TaskDefinitionRegistry(modules)
  for (const definition of builtinAnalysisTaskDefinitions) registry.register(definition)
  return registry
}
