/** Typed UI bridge from historical Workbench mining to Mining v2 creation. @module */
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-experimental-client-ui-security-analysis/client'

/** Locale namespace owned by the bridge. */
export const NS = 'security-mining-legacy-bridge'

const zh = { createSuccessor: '创建 Mining v2 后继任务' }
const en: Record<keyof typeof zh, string> = { createSuccessor: 'Create Mining v2 successor' }

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    [NS]: keyof typeof zh
  }
}

/** Browser services required by the bridge contribution. */
export const inject = ['slots', 'locale']

/**
 * Render the explicit operator gesture that opens a prefilled v2 intake.
 * @param props - typed historical intake and navigation callback.
 * @returns one localized successor action.
 */
export function LegacyMiningSuccessorAction(
  props: PropsRuntime<'security.workbench.legacy-mining.actions'> & PropsLocale<typeof NS>,
) {
  return <button onClick={props.beginSuccessor}>{props.t('createSuccessor')}</button>
}

/**
 * Register the bridge without importing either product's runtime state.
 * @param ctx - browser Cordis context.
 */
export function apply(ctx: Context): void {
  ctx.inject(['slots', 'locale'], (scoped) => {
    scoped.effect(() => scoped.locale.register(NS, { zh, en }))
    scoped.slots.inject('security.workbench.legacy-mining.actions', () => scoped.slots.register({
      name: 'security.workbench.legacy-mining.actions', locale: NS,
    }, LegacyMiningSuccessorAction))
  })
}
