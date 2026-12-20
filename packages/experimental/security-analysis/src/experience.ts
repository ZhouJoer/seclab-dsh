/** Reviewed guidance for interpreting evidence. Project notes and tool text never supply instructions. @module */
import { readFileSync, readdirSync } from 'node:fs'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { z } from 'zod'
import { knowledgeEntrySchema } from './workbench/model.ts'

const signal = z.enum(['sampled', 'incomplete'])
const literals = z.array(z.string().regex(/\S/u)).min(1)
const lesson = knowledgeEntrySchema.pick({ summary: true, conditions: true, actions: true, pitfalls: true }).extend({
  when: z.object({
    signals: z.array(signal).min(1).optional(),
    operations: literals.optional(),
    /** Mining-process actions whose completion should surface the lesson; the triage decision follows them. */
    miningActions: literals.optional(),
    linePrefixes: literals.optional(),
    lineContains: literals.optional(),
  }).strict().refine(value => Object.keys(value).length > 0, 'Specify at least one trigger.'),
})
type Lesson = z.infer<typeof lesson>
type Observation = { signal: z.infer<typeof signal> } | { operation: string }
  | { miningAction: string } | { text: string }

interface ExperienceSelection {
  observe(observation: Observation): void
  take(closing: boolean): string | undefined
}

function containsAny(text: string, fragments: readonly string[] | undefined): boolean {
  const folded = text.toLowerCase()
  return fragments?.some(fragment => folded.includes(fragment.toLowerCase())) ?? false
}

function matches(when: Lesson['when'], observation: Observation) {
  if ('signal' in observation) return when.signals?.includes(observation.signal)
  if ('operation' in observation) return when.operations?.includes(observation.operation)
  if ('miningAction' in observation) return when.miningActions?.includes(observation.miningAction)
  const prefixes = when.linePrefixes
  const fragments = when.lineContains
  if (!prefixes?.some(prefix => observation.text.includes(prefix))
    && !containsAny(observation.text, fragments)) return false
  return observation.text.split('\n').some((line) => {
    const content = line.replace(/^(?:\d+: )?\s*/u, '')
    return prefixes?.some(prefix => content.startsWith(prefix))
      || containsAny(content, fragments)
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

  /** Read the reviewed method without exposing the internal matching rules.
   * @param id Key from a reminder.
   * @returns Only the selected lesson, or undefined for an unknown key.
   */
  read(id: string): Omit<Lesson, 'when'> | undefined {
    const entry = this.lessons.get(id)
    if (!entry) return
    const { when: _when, ...detail } = entry
    return detail
  }

  /** Track delivery within a user request. Match synchronously without retaining raw tool output.
   * @returns A fresh selector that prefers coverage limits over optional context in the same batch.
   */
  forRequest(): ExperienceSelection {
    const shown = new Set<string>()
    let pending: { id: string; summary: string; priority: number } | undefined
    const entries = this.lessons
    return {
      observe(observation: Observation) {
        const priority = 'signal' in observation ? 2 : Number('operation' in observation || 'miningAction' in observation)
        if (pending && pending.priority >= priority) return
        for (const [id, item] of entries) {
          if (shown.has(id) || !matches(item.when, observation)) continue
          pending = { id, summary: item.summary, priority }
          return
        }
      },
      take(closing: boolean) {
        if (!pending) return
        const { id, summary } = pending
        pending = undefined
        shown.add(id)
        return closing ? summary : summary + ' Optional details via security_help(experience="' + id + '").'
      },
    }
  }
}
