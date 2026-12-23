/** Reversible per-Agent module views derived only from committed task state. @module */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { scopeParentOf } from '@deepseek-ai/dsh-scope'
import { moduleAllowsTool, moduleSkills, resolveModuleSelection, type ModuleSelection } from './analysis-modules.ts'
import { installSecurityMethods } from './methods.ts'
import { installMethodContext } from './method-context.ts'
import { toolsForRole } from './workbench/roles.ts'
import type { SecurityController } from './workbench/controller.ts'
import type { SecurityJournal } from './workbench/journal.ts'

/** Automatic selection reasons describe past choices. Only an operator can set a persistent direction. */
function activeSelection(selection?: ModuleSelection) {
  const resolved = resolveModuleSelection(selection)
  return resolved.mode === 'manual' ? resolved : { mode: resolved.mode, modules: resolved.modules }
}

/** Keep skills and tool restrictions synchronized before the next request assembly.
 * @param ctx - plugin lifetime with skills, agents and tools available.
 * @param controller - initialized task owner.
 * @param journal - committed task notifications.
 */
export async function installModuleRuntime(ctx: Context, controller: SecurityController, journal: SecurityJournal): Promise<void> {
  await installMethodContext(ctx, controller)
  const views = new Map<Agent, { key: string; dispose(): void }>()
  let skillsAvailable = false
  let disposed = false
  const refresh = (agent: Agent) => {
    if (disposed) return
    const binding = controller.binding(agent.id)
    const selection = controller.moduleSelection(agent.id)
    const key = JSON.stringify([binding, activeSelection(selection), skillsAvailable])
    if (views.get(agent)?.key === key) return
    views.get(agent)?.dispose()
    views.delete(agent)
    const skills = skillsAvailable ? installSecurityMethods(agent.ctx, moduleSkills(selection, controller.analysisModules)) : () => {}
    try {
      const inherited = new Map([
        ...ctx.tools.getAll().map(tool => [tool.name, tool] as const),
        ...ctx.tools.getAll(scopeParentOf(agent)).map(tool => [tool.name, tool] as const),
      ])
      const allow = [...inherited.values()].filter(tool =>
        toolsForRole(binding?.role, controller.taskDefinitions, selection).includes(tool.name)
          && moduleAllowsTool(tool.name, selection, controller.analysisModules)).map(tool => tool.name)
      const tools = agent.ctx.get('tools')
      if (!tools) throw new Error('Module views require the tools service')
      const restrict = tools.restrict({ allow })
      views.set(agent, { key, dispose() { restrict(); skills() } })
    } catch (error) { skills(); throw error }
  }
  ctx.effect(() => {
    const off = journal.subscribeAll(() => { for (const agent of ctx.agents.list()) refresh(agent) })
    return () => { disposed = true; off(); for (const view of views.values()) view.dispose(); views.clear() }
  })
  ctx.inject(['skills'], (skillCtx) => {
    skillsAvailable = true
    for (const agent of ctx.agents.list()) refresh(agent)
    skillCtx.effect(() => () => {
      skillsAvailable = false
      for (const agent of ctx.agents.list()) refresh(agent)
    })
  })
  ctx.on('agent/created', ({ agent }) => { refresh(agent) })
  ctx.on('agent/disposed', ({ agent }) => { views.get(agent)?.dispose(); views.delete(agent) })
  ctx.systemPrompt.context({ name: 'security:modules', order: ctx.systemPrompt.getContextOrder('SANDBOX_POLICY'),
    text: ({ agent }) => agent ? 'Active analysis modules: ' + JSON.stringify(activeSelection(controller.moduleSelection(agent.id)))
      + '. In auto mode the coordinator selects relevant modules with security_command action modules before specialist analysis. Manual mode requires an operator change. A module grants no additional permission; a mining-only selection also disables external web research, keeping rediscovery grounded in the registered source.'
      + (skillsAvailable ? ' Investigation and selected entry methods are supplied as skill_content instructions before work. Use retained bodies without another skill call; load other applicable methods on demand.' : '') : '' })
  for (const agent of ctx.agents.list()) refresh(agent)
}
