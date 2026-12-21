/** Reviewed guidance for interpreting evidence. Project notes and tool text never supply instructions. @module */
import { readFileSync, readdirSync } from 'node:fs'
import { HarnessError } from '@deepseek-ai/dsh-llm'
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
  when: z.object({
    /** Every listed analysis module must be active before any trigger can match. */
    modules: modules.optional(),
    signals: z.array(signal).min(1).optional(),
    operations: literals.optional(),
    /** Mining-process actions whose completion should surface the lesson; the triage decision follows them. */
    miningActions: literals.optional(),
    linePrefixes: literals.optional(),
    lineContains: literals.optional(),
    lineIdentifiers: identifiers.optional(),
    lineIdentifierSuffixes: identifiers.optional(),
  }).strict().refine(value => value.signals || value.operations || value.miningActions || value.linePrefixes
    || value.lineContains || value.lineIdentifiers || value.lineIdentifierSuffixes, 'Specify at least one trigger.'),
})
type Lesson = z.infer<typeof lesson>
type LessonDetail = Omit<Lesson, 'deliveryGroup' | 'when'>
type Observation = { signal: z.infer<typeof signal> } | { operation: string }
  | { miningAction: string } | { text: string }

interface ExperienceSelection {
  observe(observation: Observation, activeModules: readonly AnalysisModuleId[]): void
  take(closing: boolean, activeModules: readonly AnalysisModuleId[]): string | undefined
}

const identifierPattern = /[$_\p{ID_Start}][$\u200C\u200D_\p{ID_Continue}]*/gu

function containsAny(text: string, fragments: readonly string[] | undefined): boolean {
  const folded = text.toLowerCase()
  return fragments?.some(fragment => folded.includes(fragment.toLowerCase())) ?? false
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
    const { deliveryGroup: _deliveryGroup, when: _when, ...detail } = entry
    return detail
  }

  /** Track delivery within a user request. Match synchronously without retaining raw tool output.
   * @returns A fresh selector that prefers coverage limits over optional context in the same batch.
   */
  forRequest(): ExperienceSelection {
    const shown = new Set<string>()
    const shownGroups = new Set<string>()
    let pending: { id: string; group: string; summary: string; priority: number } | undefined
    const entries = this.lessons
    return {
      observe(observation: Observation, activeModules: readonly AnalysisModuleId[]) {
        if (pending) {
          const item = entries.get(pending.id)
          if (!item || !modulesMatch(item.when, activeModules)) pending = undefined
        }
        const priority = 'signal' in observation ? 2 : Number('operation' in observation || 'miningAction' in observation)
        if (pending && pending.priority >= priority) return
        for (const [id, item] of entries) {
          const group = item.deliveryGroup ?? id
          if (shown.has(id) || shownGroups.has(group) || !matches(item.when, observation, activeModules)) continue
          pending = { id, group, summary: item.summary, priority }
          return
        }
      },
      take(closing: boolean, activeModules: readonly AnalysisModuleId[]) {
        if (!pending) return
        const { id, group, summary } = pending
        pending = undefined
        const item = entries.get(id)
        if (!item || !modulesMatch(item.when, activeModules)) return
        shown.add(id)
        shownGroups.add(group)
        return closing ? summary : summary + ' Optional details via security_help(experience="' + id + '").'
      },
    }
  }
}
