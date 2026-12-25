/** Reviewed guidance for interpreting evidence. Project notes and tool text never supply instructions. @module */
import { readFileSync, readdirSync } from 'node:fs'
import { HarnessError, type ToolCallId } from '@deepseek-ai/dsh-llm'
import { z } from 'zod'
import { analysisModuleIdSchema, type AnalysisModuleId } from './analysis-modules.ts'
import { knowledgeEntrySchema } from './workbench/model.ts'

const signal = z.enum(['sampled', 'incomplete'])
const literals = z.array(z.string().regex(/\S/u)).min(1)
const identifiers = z.array(z.string().regex(/^[$_\p{ID_Start}][$\u200C\u200D_\p{ID_Continue}]*$/u)).min(1)
const modules = z.array(analysisModuleIdSchema).min(1)
  .refine(ids => new Set(ids).size === ids.length, 'Repeated analysis module')
const lesson = knowledgeEntrySchema.pick({ summary: true, conditions: true, actions: true, pitfalls: true }).extend({
  deliveryGroup: z.string().regex(/^[a-z][a-z0-9-]*$/u).optional(),
  topics: literals.optional(),
  when: z.object({
    /** Every listed analysis module must be active before any trigger can match. */
    modules: modules.optional(),
    signals: z.array(signal).min(1).optional(),
    operations: literals.optional(),
    /** Mining-process actions whose completion should surface the lesson; the triage decision follows them. */
    miningActions: literals.optional(),
    linePrefixes: literals.optional(),
    lineContains: literals.optional(),
    /** All fragments must occur in a single observed output, possibly on separate lines. */
    textContainsAll: literals.min(2).optional(),
    lineIdentifiers: identifiers.optional(),
    lineIdentifierSuffixes: identifiers.optional(),
  }).strict().refine(value => value.signals || value.operations || value.miningActions || value.linePrefixes
    || value.lineContains || value.textContainsAll || value.lineIdentifiers || value.lineIdentifierSuffixes, 'Specify at least one trigger.'),
})
type Lesson = z.infer<typeof lesson>
type LessonDetail = Omit<Lesson, 'deliveryGroup' | 'topics' | 'when'>
type Observation = { signal: z.infer<typeof signal> } | { operation: string }
  | { miningAction: string } | { text: string }

interface ExperienceSelection {
  observe(observation: Observation, activeModules: readonly AnalysisModuleId[], callId?: ToolCallId): void
  take(closing: boolean, activeModules: readonly AnalysisModuleId[], delivery?: {
    slots: number
    result: (call: ToolCallId) => number | undefined
    delivered: readonly string[]
  }): string | undefined
}

const identifierPattern = /[$_\p{ID_Start}][$\u200C\u200D_\p{ID_Continue}]*/gu

function containsAny(text: string, fragments: readonly string[] | undefined): boolean {
  if (!fragments) return false
  const folded = text.toLowerCase()
  return fragments.some(fragment => folded.includes(fragment.toLowerCase()))
}

function modulesMatch(when: Lesson['when'], activeModules: readonly AnalysisModuleId[]): boolean {
  return when.modules?.every(id => activeModules.includes(id)) ?? true
}

function codeWithoutLiterals(text: string): string {
  let code = ''
  let quote: '"' | "'" | '`' | undefined
  let escaped = false
  for (let index = 0; index < text.length; index++) {
    const character = text.charAt(index)
    if (quote) {
      code += ' '
      if (escaped) escaped = false
      else if (character === '\\') escaped = true
      else if (character === quote) quote = undefined
    } else if (character === '/' && (text[index + 1] === '/' || text[index + 1] === '*')) {
      break
    } else if (character === '"' || character === "'" || character === '`') {
      quote = character
      code += ' '
    } else code += character
  }
  return code
}

function identifierMatches(text: string, exact: readonly string[] | undefined,
  suffixes: readonly string[] | undefined): boolean {
  if (!exact && !suffixes) return false
  const code = codeWithoutLiterals(text)
  if (!/[()[\]{}=;<>!&|+*/%~#-]/u.test(code)) return false
  const exactFolded = exact?.map(value => value.toLowerCase())
  const suffixesFolded = suffixes?.map(value => value.toLowerCase())
  return (code.match(identifierPattern) ?? []).some((identifier) => {
    const folded = identifier.toLowerCase()
    return exactFolded?.includes(folded) || suffixesFolded?.some(suffix => folded.endsWith(suffix))
  })
}

function matches(when: Lesson['when'], observation: Observation,
  activeModules: readonly AnalysisModuleId[]): boolean {
  if (!modulesMatch(when, activeModules)) return false
  if ('signal' in observation) return when.signals?.includes(observation.signal) ?? false
  if ('operation' in observation) return when.operations?.includes(observation.operation) ?? false
  if ('miningAction' in observation) return when.miningActions?.includes(observation.miningAction) ?? false
  if (when.textContainsAll) {
    const folded = observation.text.toLowerCase()
    if (when.textContainsAll.every(fragment => folded.includes(fragment.toLowerCase()))) return true
  }
  if (!when.linePrefixes && !when.lineContains && !when.lineIdentifiers && !when.lineIdentifierSuffixes) return false
  return observation.text.split(/\r?\n/u).some((line) => {
    const content = line.replace(/^(?:\d+: )?\s*/u, '')
    return when.linePrefixes?.some(prefix => content.startsWith(prefix))
      || containsAny(content, when.lineContains)
      || identifierMatches(content, when.lineIdentifiers, when.lineIdentifierSuffixes)
  })
}

/** Load the package's reviewed files once per plugin. File names are stable help keys. */
export class ExperienceLibrary {
  private readonly lessons = new Map<string, Lesson>()

  constructor(maxBytes: number, directory = new URL('../resources/experience/', import.meta.url)) {
    for (const file of readdirSync(directory).sort()) {
      if (!file.endsWith('.json')) continue
      const id = file.slice(0, -5)
      try {
        z.string().regex(/^[a-z][a-z0-9-]*$/u).parse(id)
        const item = lesson.parse(JSON.parse(readFileSync(new URL(file, directory), 'utf8')))
        if (Buffer.byteLength(JSON.stringify(item)) > maxBytes)
          throw new HarnessError('Experience exceeds modelResultBytes.', 'INVALID_EXPERIENCE')
        this.lessons.set(id, item)
      } catch (cause) {
        throw new HarnessError('Check the bundled experience file ' + file, 'INVALID_EXPERIENCE', { cause })
      }
    }
  }

  /** Read a task-applicable reviewed method without exposing the internal matching rules.
   * @param id Key from a reminder.
   * @param activeModules Modules selected for the requesting task.
   * @returns Only the selected lesson, or undefined for an unknown key.
   */
  read(id: string, activeModules: readonly AnalysisModuleId[]): LessonDetail | undefined {
    const entry = this.lessons.get(id)
    if (!entry || !modulesMatch(entry.when, activeModules)) return
    const { deliveryGroup: _deliveryGroup, topics: _topics, when: _when, ...detail } = entry
    return detail
  }

  /** List applicable methods without exposing matching rules or requesting a tool call.
   * @param activeModules Modules selected for this request.
   * @returns Keys and reviewed conditions for discovery.
   */
  catalog(activeModules: readonly AnalysisModuleId[]): { key: string; conditions: string; tags: string[] }[] {
    return [...this.lessons].flatMap(([key, item]) => modulesMatch(item.when, activeModules)
      ? [{ key, conditions: item.conditions, tags: [...item.topics ?? []] }] : [])
  }

  /** Keep one candidate per delivery group without retaining tool output.
   * @returns A request-local queue with coverage and method slots, then FIFO within priority.
   */
  forRequest(): ExperienceSelection {
    const shownGroups = new Set<string>()
    const pending = new Map<string, { id: string; item: Lesson; priority: number; callId?: ToolCallId }>()
    const entries = this.lessons
    return {
      observe(observation, activeModules, callId) {
        const priority = 'signal' in observation ? 2 : Number('operation' in observation || 'miningAction' in observation)
        for (const [id, item] of entries) {
          const group = item.deliveryGroup ?? id
          if (shownGroups.has(group) || !matches(item.when, observation, activeModules)) continue
          const previous = pending.get(group)
          if (previous && previous.priority >= priority && modulesMatch(previous.item.when, activeModules)) continue
          pending.set(group, { id, item, priority, ...callId ? { callId } : {} })
        }
      },
      take(closing, activeModules, delivery) {
        for (const id of delivery?.delivered ?? []) shownGroups.add(entries.get(id)?.deliveryGroup ?? id)
        for (const [group, row] of pending) {
          if (shownGroups.has(group) || !modulesMatch(row.item.when, activeModules)) pending.delete(group)
        }
        const queue = [...pending].sort((a, b) => b[1].priority - a[1].priority)
        if (!queue.length) return
        const method = queue.findIndex(([, row]) => row.priority < 2)
        if (method > 1) queue.splice(1, 0, ...queue.splice(method, 1))
        const lines = queue.slice(0, delivery?.slots).map(([group, { id, item, callId }]) => {
          pending.delete(group)
          shownGroups.add(group)
          const seq = callId && delivery?.result(callId)
          const origin = seq === undefined ? '' : '\nMethod ' + id + ' for r' + String(seq) + '. '
          return origin + item.summary + (closing ? '' : ' Optional details via security_help(experience="' + id + '").')
        })
        if (pending.size && !closing) lines.push('Pending methods: ' + [...pending.values()].map(row => row.id).join(', ') + '.')
        return lines.join(' ')
      },
    }
  }
}
