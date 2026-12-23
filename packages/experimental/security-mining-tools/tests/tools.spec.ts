/** Model tools remain scoped to the caller's dedicated mining Session. */

import { describe, expect, it, vi } from 'vitest'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { apply } from '../src/index.ts'

const signal = new AbortController().signal

function setup(maxResultBytes = 262_144) {
  const definitions = new Map<string, ToolDefinition>()
  const controller = {
    viewForSession: vi.fn(() => ({ project: { id: 'project-1' } })),
    run: vi.fn(() => Promise.resolve({ project: { id: 'project-1' } })),
  }
  apply({
    securityMiningController: controller,
    tools: {
      register(definition: ToolDefinition) {
        definitions.set(definition.name, definition)
        return () => { definitions.delete(definition.name) }
      },
    },
  } as never, { maxResultBytes })
  return { controller, definitions }
}

function execution(sessionId: string, callId: string) {
  return {
    agent: { id: sessionId },
    callId,
    signal,
  } as never
}

describe('security mining model tools', () => {
  it('reads and changes only the project bound to the calling Session', async () => {
    const { controller, definitions } = setup()
    expect([...definitions.keys()]).toEqual(['security_mining_scope', 'security_mining_run'])
    const sessionId = 'mining-session'
    const callId = 'tool-call'

    await expect(definitions.get('security_mining_scope')!.execute({}, execution(sessionId, callId)))
      .resolves.toEqual({ project: { id: 'project-1' } })
    expect(controller.viewForSession).toHaveBeenCalledWith(sessionId)

    await definitions.get('security_mining_run')!.execute(
      { action: { kind: 'acquire' } },
      execution(sessionId, callId),
    )
    expect(controller.run).toHaveBeenCalledWith({
      sessionId,
      operationId: JSON.stringify(['security-mining-tool', sessionId, callId]),
      action: { kind: 'acquire' },
    }, signal)
  })

  it('does not expose project selection or human signoff to the model', async () => {
    const { definitions } = setup()
    const definition = definitions.get('security_mining_run')!
    expect(JSON.stringify(definition.parameters)).not.toContain('projectId')
    expect(JSON.stringify(definition.parameters)).not.toContain('signoff')
    await expect(definition.execute(
      { action: { kind: 'signoff' } },
      execution('mining-session', 'tool-call'),
    )).rejects.toThrow()
  })

  it('rejects results beyond the configured byte limit', async () => {
    const { definitions } = setup(1)
    await expect(definitions.get('security_mining_scope')!.execute(
      {},
      execution('mining-session', 'tool-call'),
    )).rejects.toThrow('maxResultBytes')
  })
})
