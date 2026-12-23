/** Security-only preset roster for an explicitly selected Web profile. @module */
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { entryListProblem, type PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'

/** Host dependencies of the ordinary preset registry. */
export const inject = ['agentPresets']

const presets = ['security', 'security-mining'] as const

/**
 * Mount the ordinary security and dedicated mining-v2 presets through the existing preset service.
 * @param ctx - Loader context carrying the application's resolver.
 * @returns completion after the roster activates.
 */
export async function apply(ctx: Context): Promise<void> {
  for (const id of presets) {
    const directory = `../presets/${id}/`
    const metadata = parseEntryYaml(await readFile(fileURLToPath(new URL(`${directory}preset.yml`, import.meta.url)), 'utf8')) as Pick<PresetDefinition, 'name' | 'description' | 'order'>
    const plugins: unknown = parseEntryYaml(await readFile(fileURLToPath(new URL(`${directory}agent.cordis.yml`, import.meta.url)), 'utf8'))
    const problem = entryListProblem(plugins)
    if (problem) throw new Error(`${id}: ${problem}`)
    ctx.effect(() => ctx.agentPresets.register({
      id, ...metadata,
      plugins: plugins as PresetDefinition['plugins'],
    }))
  }
}
