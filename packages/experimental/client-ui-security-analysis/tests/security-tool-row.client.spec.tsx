// @vitest-environment jsdom
/** Security tool cards reveal concise judgments before raw details. */
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { SecurityToolRow, securityToolNames } from '../src/client/SecurityToolRow.tsx'
import { toolAdapters } from '@deepseek-ai/dsh-experimental-security-analysis/src/tool-adapter-catalog.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)
it.each([
  ['security_checkpoint', { committed: true }, 'Compared'],
  ['security_checkpoint', { status: 'saved', checkpoint: { summary: 'Pending comparison' } }, 'Pending comparison'],
  ['security_progress', { committed: true }, 'Compared'],
  ['security_progress', { committed: false }, ''],
] as const)('shows only accepted %s progress for %o', (name, receipt, summary) => {
  const argsRaw = JSON.stringify({ summary: 'Compared' })
  const block: ToolResultNode = { kind: 'tool-result', seq: 1, time: 1, callId: 'progress', name,
    args: PartialArguments.fromText(argsRaw), call: { name, argsRaw }, callTime: 0, isError: !summary, subCalls: [],
    content: [{ type: 'text', text: JSON.stringify(receipt) }] }
  const props = { phase: 'result', block, callId: 'progress', toolName: name, t: makeTranslate(zh) } as Parameters<typeof SecurityToolRow>[0]
  const view = render(<SecurityToolRow {...props} />)
  expect(securityToolNames).toContain(name)
  expect(view.getByText(name === 'security_checkpoint' ? zh.toolCheckpoint : zh.toolProgress)).toBeTruthy()
  if (summary) expect(view.getByText(summary)).toBeTruthy()
  if (summary !== 'Compared') expect(view.queryByText('Compared')).toBeNull()
})
it('registers a tool card for every declared semantic adapter', () => {
  const names: readonly string[] = securityToolNames
  expect(toolAdapters.filter(adapter => !names.includes(adapter.toolName))).toEqual([])
})
it.each(['preparing', 'start'] as const)('shows the running state during %s without reading result content', (phase) => {
  const props = { phase, block: { phase, callId: 'pending', name: 'security_static' },
    callId: 'pending', toolName: 'security_static', t: makeTranslate(zh),
  } as Parameters<typeof SecurityToolRow>[0]
  const view = render(<SecurityToolRow {...props} />)
  expect(view.getByText(zh.toolRunning)).toBeTruthy()
  expect(view.queryByText('技术详情')).toBeNull()
})
it('shows a short static result while keeping its raw record collapsed', () => {
  const block: ToolResultNode = { kind: 'tool-result', seq: 1, time: 1, callId: 'static',
    name: 'security_static', args: PartialArguments.fromText('{}'),
    call: { name: 'security_static', argsRaw: '{}' }, callTime: 0, isError: false, subCalls: [],
    content: [{ type: 'text', text: JSON.stringify({ summary: '发现可控长度进入拷贝', evidenceId: 'private-id',
      details: 'raw'.repeat(200) }) }] }
  const props = { phase: 'result', block, callId: 'static', toolName: 'security_static', openFile: vi.fn(), loadImage: vi.fn(),
    t: makeTranslate(zh) } as Parameters<typeof SecurityToolRow>[0]
  const view = render(<SecurityToolRow {...props} />)
  expect(view.getByText('静态分析')).toBeTruthy()
  expect(view.getByText('发现可控长度进入拷贝')).toBeTruthy()
  const raw = view.getByText(/private-id/u)
  expect(raw.closest('details')?.open).toBe(false)
  fireEvent.click(view.getByText('技术详情'))
  expect(raw.closest('details')?.open).toBe(true)
})

it.each([
  ['tool-query', 'saved-project', zh.activityCache],
  ['tool-query', 'resident-program', zh.activitySession],
  ['tool-query', 'fresh-import', zh.activityImport],
  ['saved-evidence', 'resident-program', zh.activityRead],
])('labels %s from %s separately from output completeness', (source, analysisSource, label) => {
  const name = 'security_ghidra_headless'
  const block: ToolResultNode = { kind: 'tool-result', seq: 1, time: 1, callId: 'offline',
    name, args: PartialArguments.fromText('{}'), call: { name, argsRaw: '{}' }, callTime: 0, isError: false, subCalls: [],
    content: [{ type: 'text', text: JSON.stringify({ source, analysisSource, incomplete: true }) }] }
  const props = { phase: 'result', block, callId: 'offline', toolName: name, t: makeTranslate(zh) } as Parameters<typeof SecurityToolRow>[0]
  const view = render(<SecurityToolRow {...props} />)
  expect(view.getByText(label)).toBeTruthy()
  expect(view.getByText(zh.activityIncomplete)).toBeTruthy()
})

it.each([false, true])('distinguishes dispatch from completion and preserves dispatch errors (error=%s)', (isError) => {
  const block: ToolResultNode = { kind: 'tool-result', seq: 1, time: 1, callId: 'delegate',
    name: 'security_delegate', args: PartialArguments.fromText('{}'),
    call: { name: 'security_delegate', argsRaw: '{}' }, callTime: 0, isError, subCalls: [],
    content: [{ type: 'text', text: JSON.stringify(isError ? { error: 'Capacity reached' } : { jobId: 'job' }) }] }
  const props = { phase: 'result', block, callId: 'delegate', toolName: 'security_delegate', openFile: vi.fn(), loadImage: vi.fn(),
    t: makeTranslate(zh) } as Parameters<typeof SecurityToolRow>[0]
  const view = render(<SecurityToolRow {...props} />)
  expect(view.getByText(isError ? zh.toolFailed : zh.toolDispatched)).toBeTruthy()
  expect(view.queryByText(zh.toolDone)).toBeNull()
})
