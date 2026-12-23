/** Compatibility plugin for historical Workbench mining profile rows. @module */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from './workbench/index.ts'

/** Compatibility plugin configuration; executable mining settings have retired. */
export interface Config {}

/** Historical plugin identity retained for one compatibility cycle. */
export const name = 'experimental-security-mining'

/** Workbench startup order required by the central historical-project guard. */
export const inject = ['securityWorkbench']

/** Empty compatibility configuration accepted from existing profiles. */
export const Config: Schema<Config> = Schema.object({})

/**
 * Keep the historical Loader row diagnosable without registering an executable provider.
 * @param ctx - Loader context carrying the guarded Workbench service.
 */
export async function apply(ctx: Context): Promise<void> {
  await ctx.securityWorkbench.ready
  ctx.logger.info('Historical Workbench mining is read-only; new work uses Mining v2')
}
