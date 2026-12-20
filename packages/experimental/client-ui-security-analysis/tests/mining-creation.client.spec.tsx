// @vitest-environment jsdom
/** The mining creation page analyzes a source directory in place: a workspace and task are created, nothing is copied. @module */
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ToolboxDirectory } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { MiningCreation } from '../src/client/MiningCreation.tsx'
import { workbenchConfiguration } from './configuration-fixture.client.ts'
import { zh } from '../src/client/locales.ts'

const workspaceId = 'workspace' as WorkspaceId
const sourceWorkspaceId = 'source-workspace' as WorkspaceId
const sessionId = 'session-1' as SessionId
const miningTools = ['gcc', 'clang', 'cppcheck']

function configurationWithMining(tools: string[] = []) {
  return workbenchConfiguration({
    environments: [{ id: 'other-docker', label: 'Other Docker', tools: [], kind: 'docker', cwd: 'D:/other' },
      { id: 'mining', label: 'Mining', tools, kind: 'docker', cwd: 'D:/cve' },
      { id: 'local', label: 'Local', tools: [], kind: 'local', cwd: '/workspace' }],
    workspace: { cwd: '/workspace', revision: 0, configured: true, environmentIds: ['local', 'mining'], maxAttempts: 3 },
  })
}

function miningDirectory(runtime: ToolboxDirectory['inventory']['runtime'],
  management: 'managed-container' | 'external-container' = 'managed-container', available = true): ToolboxDirectory {
  return { environments: [{ id: 'mining', label: 'Mining', kind: 'docker', management }], inventory: {
    environmentId: 'mining', kind: 'docker', runtime, detail: '', checkedAt: 1, workdir: '/workspace',
    tools: miningTools.map(id => ({ id, category: 'utility', invocation: 'shell',
      status: available ? 'available' : 'not-checked', command: id, version: '1', location: '/usr/bin/' + id,
      source: 'image', detail: '', installUrl: '' })),
  } }
}

function mount(overrides: Record<string, unknown> = {}) {
  const api = {
    configurationForWorkspace: vi.fn(async () => configurationWithMining()),
    configureAnalysisWorkspace: vi.fn(async () => workbenchConfiguration()),
    startAnalysis: vi.fn(async (_id: WorkspaceId, _input: string) => ({ sessionId, projectId: 'task' })),
    createWorkspace: vi.fn(async (_path: string) => sourceWorkspaceId),
    preflightMining: vi.fn(async (input: { environmentId: string; sourcePath: string; fixReference?: string }) => ({
      version: 1 as const, environmentId: input.environmentId, environmentRoot: 'D:/cve',
      source: { path: input.sourcePath, kind: 'directory' as const, insideEnvironment: true },
      ...(input.fixReference ? { fixReference: { path: input.fixReference, kind: 'directory' as const, insideEnvironment: true } } : {}),
      validationMode: input.fixReference ? 'all-variants' as const : 'primary-only' as const,
      broadEnvironmentRoot: false, requiresStaticOnlyConfirmation: false, requiresNoDifferentialConfirmation: false,
    })),
    toolboxDirectory: vi.fn(async () => ({ environments: [], inventory: { environmentId: 'mining', kind: 'docker' as const,
      runtime: 'unchecked' as const, detail: '', checkedAt: 0, workdir: '/workspace', tools: [] } })),
    openToolbox: vi.fn(),
    sendAnalysis: vi.fn(async () => {}),
    openAnalysisChat: vi.fn(),
    openChat: vi.fn(),
    ...overrides,
  }
  render(<MiningCreation t={makeTranslate(zh, commonZh)} workspaceId={workspaceId} {...api} />)
  return api
}

afterEach(cleanup)

it('registers the directory as a workspace and starts the task there without copying files', async () => {
  const api = mount()
  await screen.findByText(zh.miningCreationHint)
  await waitFor(() => { expect(api.toolboxDirectory).toHaveBeenCalledWith('mining') })
  expect(api.createWorkspace).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText(zh.miningSourcePath), { target: { value: 'D:/cve/ndpi/vulnerable' } })
  const start = screen.getByRole<HTMLButtonElement>('button', { name: zh.miningStart })
  expect(start.disabled).toBe(false)
  await act(async () => { fireEvent.click(start) })
  expect(api.createWorkspace).toHaveBeenCalledTimes(1)
  expect(api.createWorkspace).toHaveBeenCalledWith('D:/cve/ndpi/vulnerable')
  expect(api.startAnalysis).toHaveBeenCalledTimes(1)
  const call = api.startAnalysis.mock.calls[0]
  if (!call) throw new Error('startAnalysis was not called')
  const [targetWorkspace, raw] = call
  expect(targetWorkspace).toBe(sourceWorkspaceId)
  const request = JSON.parse(raw) as {
    title: string
    sessionId: string
    environmentIds: string[]
    operationId: string
    material?: unknown
    moduleSelection?: { mode: string; modules: string[] }
    mining?: { environmentId: string; sourcePath: string; confirmations: { staticOnly: boolean; noDifferential: boolean } }
  }
  expect(request.title).toBe('vulnerable')
  expect(request.sessionId).toMatch(/^[0-9a-f-]{36}$/u)
  expect([...request.environmentIds].sort()).toEqual(['local', 'mining'])
  expect(request.operationId).toMatch(/^[0-9a-f-]{36}$/u)
  expect(request.material).toBeUndefined()
  expect(request.mining).toEqual({ environmentId: 'mining', sourcePath: 'D:/cve/ndpi/vulnerable',
    confirmations: { staticOnly: false, noDifferential: false } })
  // The mining method is the task's module, so the Host supplies it to the model before any work.
  expect(request.moduleSelection).toEqual({ mode: 'manual', modules: ['mining'], reason: '' })
  expect(api.sendAnalysis).toHaveBeenCalledWith(sessionId, expect.stringContaining('D:/cve/ndpi/vulnerable'))
  expect(api.openChat).toHaveBeenCalledWith(sessionId)
})

it('reuses one workspace, task and conversation when the same directory is retried', async () => {
  const startAnalysis = vi.fn(async (_id: WorkspaceId, _input: string) => ({ sessionId, projectId: 'task' }))
  startAnalysis.mockRejectedValueOnce(new Error('Task creation failed'))
  const api = mount({ startAnalysis })
  await screen.findByText(zh.miningCreationHint)
  fireEvent.change(screen.getByLabelText(zh.miningSourcePath), { target: { value: 'D:/cve/ndpi/vulnerable' } })
  const save = () => screen.getByRole('button', { name: zh.saveAnalysisAndChat })
  await act(async () => { fireEvent.click(save()) })
  await screen.findByText('Task creation failed', { exact: false })
  await act(async () => { fireEvent.click(save()) })
  await waitFor(() => { expect(api.openAnalysisChat).toHaveBeenCalledTimes(1) })
  expect(api.createWorkspace).toHaveBeenCalledTimes(1)
  expect(api.startAnalysis).toHaveBeenCalledTimes(2)
  expect(api.startAnalysis.mock.calls[0]).toEqual(api.startAnalysis.mock.calls[1])
  expect(api.sendAnalysis).not.toHaveBeenCalled()
})

it('refuses to start without a mining environment and explains why', async () => {
  mount({ configurationForWorkspace: vi.fn(async () => workbenchConfiguration()) })
  await screen.findByText(zh.miningCreationHint)
  fireEvent.change(screen.getByLabelText(zh.miningSourcePath), { target: { value: 'D:/cve/ndpi/vulnerable' } })
  expect((await screen.findByRole('alert')).textContent).toBe(zh.miningNoEnvironment)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: zh.miningStart }).disabled).toBe(true)
})

it('keeps tool configuration out of the form and routes setup to Toolbox', async () => {
  const api = mount()
  await screen.findByText(zh.miningEnvironmentMissing)
  expect(screen.queryByLabelText(zh.installationRoot)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: zh.miningOpenToolbox }))
  expect(api.openToolbox).toHaveBeenCalledExactlyOnceWith('mining', 'mining')
})

it.each([
  ['ready', 'managed-container', zh.miningEnvironmentReady],
  ['stopped', 'managed-container', zh.miningEnvironmentManagedIdle],
  ['stopped', 'external-container', zh.miningEnvironmentExternalStopped],
  ['unavailable', 'managed-container', zh.miningEnvironmentUnavailable],
  ['unchecked', 'managed-container', zh.miningEnvironmentUnchecked],
] as const)('shows %s readiness for a %s runtime without blocking static task creation', async (runtime, management, label) => {
  mount({ configurationForWorkspace: vi.fn(async () => configurationWithMining(miningTools)),
    toolboxDirectory: vi.fn(async () => miningDirectory(runtime, management, runtime === 'ready')) })
  expect(await screen.findByText(label)).toBeDefined()
  fireEvent.change(screen.getByLabelText(zh.miningSourcePath), { target: { value: 'D:/cve/project' } })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: zh.miningStart }).disabled).toBe(false)
})

it('keeps loading visible until observations arrive and reports a failed directory read', async () => {
  const pending = Promise.withResolvers<ToolboxDirectory>()
  const toolboxDirectory = vi.fn(() => pending.promise)
  const page = mount({ configurationForWorkspace: vi.fn(async () => configurationWithMining(miningTools)),
    toolboxDirectory })
  expect(await screen.findByText(zh.miningEnvironmentLoading)).toBeDefined()
  await waitFor(() => { expect(toolboxDirectory).toHaveBeenCalledOnce() })
  await act(async () => { pending.reject(new Error('offline')) })
  expect(await screen.findByText(zh.miningEnvironmentError)).toBeDefined()
  expect(page.openToolbox).not.toHaveBeenCalled()
})
