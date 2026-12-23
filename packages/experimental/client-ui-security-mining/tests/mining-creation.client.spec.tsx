// @vitest-environment jsdom
/** Mining-v2 creation keeps source admission and idempotent retry identity in the browser flow. */
import type { ComponentProps } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EnvironmentId, WorkspaceId, WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MiningProject, MiningProjectId } from '@deepseek-ai/dsh-security-mining/types'
import type {
  CreateMiningSessionValue,
  MiningSessionOperationId,
} from '@deepseek-ai/dsh-security-mining-controller/types'
import { MiningCreation, type MiningCreationInjected } from '../src/client/MiningCreation.tsx'
import { zh } from '../src/client/locales.ts'

type Props = ComponentProps<typeof MiningCreation>

const workspaceId = brandString<WorkspaceId>('workspace')
const otherWorkspaceId = brandString<WorkspaceId>('other-workspace')
const environmentId = brandString<EnvironmentId>('workspace-environment')
const otherEnvironmentId = brandString<EnvironmentId>('other-workspace-environment')
const sessionId = brandString<SessionId>('mining-session')
const projectId = brandString<MiningProjectId>('mining-project')
const project: MiningProject = {
  id: projectId,
  title: 'Parser audit',
  source: { kind: 'local-directory', path: 'D:\\source' },
  mode: 'full',
  checks: ['c-cpp-use-after-free', 'c-cpp-out-of-bounds', 'python-command-injection'],
  lifecycleVersion: 3,
  extensionPlan: { version: 1, entries: [], digest: '0'.repeat(64) },
  revision: 1,
  state: { kind: 'draft' },
  createdAt: 1,
  updatedAt: 1,
}
const created: CreateMiningSessionValue = {
  binding: {
    operationId: brandString<MiningSessionOperationId>('bound-operation'),
    sessionId,
    projectId,
    title: project.title,
    objective: 'Find major vulnerabilities.',
    source: project.source,
    extensionPlan: project.extensionPlan!,
    boundAt: 1,
  },
  project,
}
const workspaceState: WorkspaceSnapshot = {
  items: [
    { workspaceId, defaultEnvironmentId: environmentId, path: 'D:\\workspace', title: 'Workspace', sessionIds: [],
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { workspaceId: otherWorkspaceId, defaultEnvironmentId: otherEnvironmentId, path: 'D:\\other', title: 'Other', sessionIds: [],
      createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' },
  ],
  archivedSessionIds: [],
  pinnedSessionIds: [],
  state: 'idle',
  phase: 'ready',
  error: null,
}
const standardProps = {} as GlobalStandardProps

function mount(overrides: Partial<MiningCreationInjected> = {}, owner: Pick<Props, 'successor'> = {}) {
  const preflight = vi.fn<MiningCreationInjected['preflight']>(async request => ({
    source: request.source,
    extensions: [],
    analyzers: [],
    dynamicValidators: [],
    reviewWorkers: [],
  }))
  const create = vi.fn<MiningCreationInjected['create']>(async () => created)
  const run = vi.fn<MiningCreationInjected['run']>(async () => ({ kind: 'project', project }))
  const finish = vi.fn<MiningCreationInjected['finish']>(async () => {})
  const api = { preflight, create, run, finish, ...overrides }
  const useWorkspaces: Props['useWorkspaces'] = selector => selector(workspaceState)
  render(<MiningCreation {...standardProps} t={makeTranslate(zh)} workspaceId={workspaceId}
    useWorkspaces={useWorkspaces} {...owner} {...api} />)
  return { api, mocks: { preflight, create, run, finish } }
}

afterEach(cleanup)

it('retries creation and snapshot capture with the exact locked operation identities', async () => {
  const run = vi.fn<MiningCreationInjected['run']>()
    .mockRejectedValueOnce(new Error('capture disconnected'))
    .mockResolvedValueOnce({ kind: 'project', project })
  const { mocks } = mount({ run })
  fireEvent.change(screen.getByLabelText(zh.projectTitle), { target: { value: 'Parser audit' } })
  fireEvent.change(screen.getByLabelText(zh.sourcePath), { target: { value: 'D:\\source' } })
  fireEvent.change(screen.getByLabelText(zh.goal), { target: { value: 'Find parser memory corruption.' } })

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.preflight })) })
  await screen.findByText(zh.sourceReady)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.start })) })
  await screen.findByText('capture disconnected')
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: zh.retry })[0]!) })
  await waitFor(() => { expect(mocks.finish).toHaveBeenCalledWith(sessionId) })

  expect(mocks.create).toHaveBeenCalledTimes(2)
  expect(mocks.create.mock.calls[0]).toEqual(mocks.create.mock.calls[1])
  expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({ workspaceId })
  expect(mocks.create.mock.calls[0]?.[0]).not.toHaveProperty('cwd')
  expect(run).toHaveBeenCalledTimes(2)
  expect(run.mock.calls[0]).toEqual(run.mock.calls[1])
  expect(run.mock.calls[0]?.[0]).toMatchObject({ sessionId, action: { kind: 'acquire' } })
  expect(screen.getByLabelText<HTMLInputElement>(zh.projectTitle).disabled).toBe(true)
  expect(screen.getByLabelText<HTMLSelectElement>(zh.targetWorkspace).disabled).toBe(true)
})

it('shows the target Workspace and creates in the operator selection', async () => {
  const { mocks } = mount()
  const workspace = screen.getByLabelText<HTMLSelectElement>(zh.targetWorkspace)
  expect(workspace.value).toBe(workspaceId)
  expect(screen.getByRole('option', { name: 'Workspace · D:\\workspace' })).toBeTruthy()
  expect(screen.getByRole('option', { name: 'Other · D:\\other' })).toBeTruthy()
  fireEvent.change(workspace, { target: { value: otherWorkspaceId } })
  fireEvent.change(screen.getByLabelText(zh.projectTitle), { target: { value: 'Parser audit' } })
  fireEvent.change(screen.getByLabelText(zh.sourcePath), { target: { value: 'D:\\source' } })
  fireEvent.change(screen.getByLabelText(zh.goal), { target: { value: 'Find parser memory corruption.' } })

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.preflight })) })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.start })) })
  await waitFor(() => { expect(mocks.finish).toHaveBeenCalledWith(sessionId) })

  expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({ workspaceId: otherWorkspaceId })
})

it('preflights an HTTPS Git revision through the v2 source request', async () => {
  const { mocks } = mount()
  fireEvent.click(screen.getByLabelText(zh.gitRevision))
  fireEvent.change(screen.getByLabelText(zh.gitUrl), { target: { value: 'https://example.com/repository.git' } })
  fireEvent.change(screen.getByLabelText(zh.gitRevisionField), { target: { value: 'release-1' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.preflight })) })
  await waitFor(() => { expect(mocks.preflight).toHaveBeenCalledWith({
    source: { kind: 'git', url: 'https://example.com/repository.git', revision: 'release-1' },
  }) })
})

it('copies only confirmed legacy intake and records its origin on the new binding request', async () => {
  const { mocks } = mount({}, { successor: {
    projectId: 'legacy-project', title: 'Legacy parser audit', objective: 'Find parser flaws.', sourcePath: 'D:\\legacy',
  } })
  expect(screen.getByLabelText<HTMLInputElement>(zh.projectTitle).value).toBe('Legacy parser audit')
  expect(screen.getByLabelText<HTMLTextAreaElement>(zh.goal).value).toBe('Find parser flaws.')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: zh.start }).disabled).toBe(true)

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.preflight })) })
  fireEvent.click(screen.getByLabelText(zh.successorConfirm))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.start })) })
  await waitFor(() => { expect(mocks.finish).toHaveBeenCalled() })

  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
    title: 'Legacy parser audit',
    source: { kind: 'local-directory', path: 'D:\\legacy' },
    origin: { kind: 'legacy-workbench-mining', projectId: 'legacy-project' },
  }))
})
