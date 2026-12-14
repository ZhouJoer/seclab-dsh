/** Scope the real review runtime to the synthetic workspace used by unit tests and replay. */
import { resolve } from 'node:path'
import Schema from '@deepseek-ai/schemastery'
import { installReview, reviewOptions } from '../src/review/runtime.mjs'

export { inject, projection, assessSubmission, reservation } from '../src/review/runtime.mjs'

/** Fixture identifier for the Cordis loader. */
export const name = 'security-review-fixture'
/** Review settings shared by the recorded session and mock model. */
export const Config = Schema.object({
  ...reviewOptions,
  workspace: Schema.string().required(),
  reasoningEffort: Schema.string().default('high'),
  recoveryEnabled: Schema.boolean().default(true),
  handoffReasoningEffort: Schema.string().default('low'),
  automaticExperimentReasoningEffort: Schema.string().default('low'),
})

/**
 * Install review for agents created in the fixture workspace.
 * @param ctx Test host.
 * @param config Workspace and review settings.
 * @returns Completion of review registration.
 */
export function apply(ctx, { workspace, ...config }) {
  return installReview(ctx, config, agent => agent.session.header.cwd === workspace
    || (typeof agent.session.header.cwd === 'string' && resolve(agent.session.header.cwd) === resolve(workspace)))
}
