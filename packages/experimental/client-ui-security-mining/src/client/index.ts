/** Mount the generated mining-v2 Remote, live resource, and workbench contributions. @module */
import miningRemote from '@deepseek-ai/dsh-security-mining-controller/remote'
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-experimental-client-ui-security-analysis/client'
import { MiningCreation, type MiningCreationInjected } from './MiningCreation.tsx'
import { MiningProject, type MiningProjectInjected } from './MiningProject.tsx'
import { miningProjectResource } from './resource.ts'
import { en, NS, zh } from './locales.ts'

/** Client services required by the mining-v2 Remote, resource, and workbench slots. */
export const inject = ['remote', 'slots', 'locale', 'resources', 'workspaces', 'uiWorkspace']

async function unwrap<T>(pending: Promise<RemoteResult<T>>): Promise<T> {
  const result = await pending
  if (!result.ok) throw result.error
  return result.value
}

/**
 * Mount Mining v2 only when the generated Host namespace and workbench slots are both available.
 * @param ctx - browser Cordis context.
 * @returns disposer for UI and generated Remote contributions.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(miningRemote)
  const ui = ctx.inject(['remote.securityMining', 'slots', 'locale', 'resources', 'workspaces', 'uiWorkspace'], (scoped) => {
    scoped.effect(() => scoped.locale.register(NS, { zh, en }))
    const live = miningProjectResource(scoped.remote.securityMining)
    scoped.effect(() => scoped.resources.register(live.provider))
    scoped.on('connection/reset', live.refresh)

    const creation: MiningCreationInjected = {
      preflight: request => unwrap(scoped.remote.securityMining.preflight(request)),
      create: request => unwrap(scoped.remote.securityMining.create(request)),
      run: request => unwrap(scoped.remote.securityMining.run(request)),
      finish: async (sessionId, workspaceId) => {
        await scoped.workspaces.insertSessionBefore(workspaceId, sessionId)
        scoped.uiWorkspace.openSession(sessionId)
      },
    }
    const project: MiningProjectInjected = {
      run: request => unwrap(scoped.remote.securityMining.run(request)),
      cancel: async (request) => { await unwrap(scoped.remote.securityMining.cancel(request)) },
      resume: async (request) => { await unwrap(scoped.remote.securityMining.resume(request)) },
      findings: request => unwrap(scoped.remote.securityMining.findings(request)),
      signoff: request => unwrap(scoped.remote.securityMining.signoff(request)),
      report: request => unwrap(scoped.remote.securityMining.report(request)),
    }
    scoped.slots.inject('security.workbench.mining.creation', () => scoped.slots.register({
      name: 'security.workbench.mining.creation', locale: NS, inject: () => creation,
    }, MiningCreation))
    scoped.slots.inject('security.workbench.mining.project', () => scoped.slots.register({
      name: 'security.workbench.mining.project', locale: NS, inject: () => project,
    }, MiningProject))
  })
  try { await ui }
  catch (error) { await disposeRemote(); throw error }
  return async () => { await ui.dispose(); await disposeRemote() }
}
