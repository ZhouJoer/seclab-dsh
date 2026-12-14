/** Compatibility entry for profiles that opt into review by absolute workspace. */
import { normalize, resolve } from 'node:path'
import Schema from '@deepseek-ai/schemastery'
import { installReview, reviewOptions } from '../../../packages/experimental/security-profile/src/review/runtime.mjs'

export { inject, REASON, field, reservation, executionFacts, projection, assessSubmission, evidencePacket }
  from '../../../packages/experimental/security-profile/src/review/runtime.mjs'
export const name = 'local-direction-review'
export const Config = Schema.object({
  ...reviewOptions,
  enabled: Schema.boolean().default(false), workspace: Schema.string().default(''),
  provider: Schema.string().default('zai-coding-cn'), model: Schema.string().default('glm-5.3-flash'),
  reasoningEffort: Schema.string().default('high'), recoveryEnabled: Schema.boolean().default(true),
  handoffReasoningEffort: Schema.string().default('low'), automaticExperimentReasoningEffort: Schema.string().default('low'),
})
const pathKey = value => normalize(resolve(value)).replaceAll('\\', '/').toLowerCase()

/** Install the workspace-scoped reviewer with its original deployment defaults. */
export async function apply(ctx, { enabled, workspace, ...config }) {
  if (!enabled) return
  if (!/^(?:[A-Za-z]:[\\/]|\/)/.test(workspace)) throw new Error('premise-check: enabled workspace must be an absolute path')
  if (!config.provider.trim() || !config.model.trim()) throw new Error('premise-check: configure the review provider and model')
  const root = pathKey(workspace)
  await installReview(ctx, config, agent => typeof agent.session.header.cwd === 'string' && pathKey(agent.session.header.cwd) === root)
}
