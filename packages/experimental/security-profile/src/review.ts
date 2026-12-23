/** Task review for the security preset, independent of the workspace and Advisor. */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { inject as services, installReview, reviewOptions } from './review/runtime.mjs'
import { installMiningReview } from './mining-review.ts'

/** Profile plugin identifier. */
export const name = 'security-review'
/** Host services required for security task review. */
export const inject = [...services, 'agentPresets', 'securityMining', 'securityMiningController', 'sessionController']
/** Review budgets, tool scope and optional model route. */
export const Config = Schema.object(reviewOptions)

/** Attach review to the security preset before the first user message.
 * @param ctx Security profile host.
 * @param config Review limits and optional model override.
 * @returns Completion after the review service is ready.
 */
export async function apply(ctx: Context, config: ReturnType<typeof Config>): Promise<void> {
  await installReview(ctx, config, (agent: { ctx: Context }) => ctx.agentPresets.composedPreset(agent.ctx) === 'security')
  installMiningReview(ctx, config, (agent: { ctx: Context }) => ctx.agentPresets.composedPreset(agent.ctx) === 'security-mining')
}
