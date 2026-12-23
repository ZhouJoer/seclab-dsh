/** Plugin task definitions remain reversible and can only adapt provider output into evidence. @module */
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { AnalysisModuleRegistry, analysisModuleIdSchema, moduleSelectionSchema } from '../src/analysis-modules.ts'
import { TaskDefinitionRegistry, analysisStepIdSchema, analysisTaskIdSchema,
  type AnalysisStepDefinition } from '../src/task-definitions.ts'

const moduleId = analysisModuleIdSchema.parse('fixture.archive')
const taskId = analysisTaskIdSchema.parse('fixture.audit')

function step(id: string, title: string, operation: string): AnalysisStepDefinition {
  return {
    id: analysisStepIdSchema.parse(id), title, description: `${title} fixture step.`,
    roles: ['coordinator', 'reverse-analyst'], moduleIds: [moduleId], tools: ['fixture_unpack'],
    execution: {
      inputSchema: z.object({ path: z.string() }).strict(),
      outputSchema: z.object({ summary: z.string() }).strict(),
      operation(input, target) {
        return { provider: 'fixture-archive', operation, assetId: target.assetId,
          environmentId: target.environmentId,
          parameters: z.object({ path: z.string() }).strict().parse(input), impact: 'observe' }
      },
      evidenceAdapter(output, result) {
        if (typeof output !== 'object' || output === null || Array.isArray(output)
          || typeof output.summary !== 'string') throw new Error('Fixture output is unavailable')
        return { ...result, summary: output.summary, observationKind: 'implementation' }
      },
    },
  }
}

it('registers a tool and ordered unpack, architecture and attack-surface steps through effects', async () => {
  const ctx = new Context()
  const modules = new AnalysisModuleRegistry()
  const tasks = new TaskDefinitionRegistry(modules)
  await mountAgentLoopTestDependencies(ctx)
  const extension = ctx.plugin({ name: 'fixture-archive-analysis', inject: ['tools'], apply(owner) {
    owner.effect(() => {
      const disposeTool = owner.tools.register(defineContentToolFixture({
        name: 'fixture_unpack', description: 'Unpack the fixture archive.', parameters: {},
        async execute() { return [{ type: 'text', text: 'fixture archive unpacked' }] },
      }))
      const disposeModule = modules.register({
        id: moduleId, version: '1', description: 'Fixture archive analysis.', entrySkill: 'fixture-archive',
        skills: ['fixture-archive'], tools: [], modelTools: ['fixture_unpack'], scripts: [],
        providerOperations: [{ provider: 'fixture-archive', operations: ['unpack', 'architecture', 'surface'] }],
        dependencies: [], status: 'active', ui: { label: 'Fixture archive', description: 'Inspect fixture archives.' },
      })
      const disposeTask = tasks.register({
        id: taskId, version: '1', description: 'Fixture archive audit.', prompt: 'Run the registered archive audit steps.',
        roles: ['coordinator', 'reverse-analyst'], defaultFor: [], moduleIds: [moduleId], tools: ['fixture_unpack'],
        inputSchema: z.json(), outputSchema: z.json(), completion: { kind: 'all-evidence-steps' }, status: 'active',
        steps: [step('unpack', 'Unpack', 'unpack'), step('identify-architecture', 'Identify architecture', 'architecture'),
          step('locate-attack-surface', 'Locate attack surface', 'surface')],
      })
      return () => { disposeTask(); disposeModule(); disposeTool() }
    })
  } })
  await extension
  const selection = moduleSelectionSchema.parse({ mode: 'manual', modules: [moduleId], reason: 'fixture' })
  expect(tasks.list()[0]?.steps.map(item => item.title)).toEqual(['Unpack', 'Identify architecture', 'Locate attack surface'])
  expect(tasks.toolsForRole('reverse-analyst', selection)).toEqual(['fixture_unpack'])
  expect(tasks.executableStep(taskId, analysisStepIdSchema.parse('unpack'), 'reverse-analyst', selection).execution
    .inputSchema.parse({ path: 'sample.zip' })).toEqual({ path: 'sample.zip' })
  expect(ctx.tools.get('fixture_unpack')).toBeDefined()
  expect(() => tasks.register(tasks.get(taskId))).toThrow('Duplicate analysis task')
  await extension.dispose()
  expect(ctx.tools.get('fixture_unpack')).toBeUndefined()
  expect(tasks.list()).toEqual([])
  expect(modules.list()).toEqual([])
  await ctx.fiber.dispose()
})

it('rejects task modules and step roles that are not available at registration', () => {
  const modules = new AnalysisModuleRegistry()
  const tasks = new TaskDefinitionRegistry(modules)
  expect(() => tasks.register({
    id: taskId, version: '1', description: 'Fixture archive audit.', prompt: 'Inspect fixture.',
    roles: ['reverse-analyst'], defaultFor: [], moduleIds: [moduleId], tools: [],
    inputSchema: z.json(), outputSchema: z.json(), completion: { kind: 'all-evidence-steps' }, status: 'active',
    steps: [step('unpack', 'Unpack', 'unpack')],
  })).toThrow('requires unavailable module')
  expect(tasks.list()).toEqual([])
})
