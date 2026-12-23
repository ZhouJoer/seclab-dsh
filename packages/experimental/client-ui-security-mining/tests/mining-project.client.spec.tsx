// @vitest-environment jsdom
/** Mining-v2 project controls retain durable state and retry exact revision-guarded actions. */
import type { ComponentProps } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  MiningExtensionId,
  MiningOperationId,
  MiningProject,
  MiningProjectId,
  MiningSnapshotId,
  MiningStageRun,
  MiningStageRunId,
} from '@deepseek-ai/dsh-security-mining/types'
import type { MiningProjectView, MiningSessionOperationId } from '@deepseek-ai/dsh-security-mining-controller/types'
import { MiningProject as MiningProjectPage, type MiningProjectInjected } from '../src/client/MiningProject.tsx'
import type { MiningProjectResource } from '../src/client/resource.ts'
import { zh } from '../src/client/locales.ts'

type Props = ComponentProps<typeof MiningProjectPage>

const sessionId = brandString<SessionId>('mining-session')
const projectId = brandString<MiningProjectId>('mining-project')
const snapshotId = brandString<MiningSnapshotId>('snapshot')
const extensionId = brandString<MiningExtensionId>('extension')
const project: MiningProject = {
  id: projectId,
  title: 'Interrupted audit',
  source: { kind: 'local-directory', path: 'D:\\source' },
  mode: 'full',
  checks: ['c-cpp-use-after-free', 'c-cpp-out-of-bounds', 'python-command-injection'],
  lifecycleVersion: 3,
  extensionPlan: { version: 1, entries: [], digest: '0'.repeat(64) },
  snapshotId,
  revision: 7,
  state: { kind: 'interrupted', previous: { kind: 'reviewing', snapshotId, startedAt: 1 }, interruptedAt: 2 },
  createdAt: 1,
  updatedAt: 2,
}
const blocked: MiningStageRun = {
  id: brandString<MiningStageRunId>('blocked-run'),
  operationId: brandString<MiningOperationId>('stage-operation'),
  projectId,
  extensionId,
  extensionVersion: '1.0.0',
  slot: 'analysis',
  inputDigest: '1'.repeat(64),
  state: { kind: 'blocked', startedAt: 1, blockedAt: 2, code: 'MINING_EXTENSION_UNAVAILABLE',
    message: 'Extension version is unavailable.', cleanup: { kind: 'not-required' } },
}
const view: MiningProjectView = {
  binding: {
    operationId: brandString<MiningSessionOperationId>('create-operation'),
    sessionId,
    projectId,
    title: project.title,
    objective: 'Audit the parser.',
    source: project.source,
    extensionPlan: project.extensionPlan!,
    boundAt: 1,
  },
  project,
  findings: [],
  analyzerRuns: [],
  dynamicValidationRuns: [],
  stageRuns: [blocked],
  reviewBatches: [],
  report: null,
}
const value: MiningProjectResource = { view, catalog: null }
const standardProps = {} as GlobalStandardProps

function mount(resource: ReturnType<Props['useResource']>, overrides: Partial<MiningProjectInjected> = {}) {
  const api: MiningProjectInjected = {
    run: vi.fn<MiningProjectInjected['run']>(),
    cancel: vi.fn<MiningProjectInjected['cancel']>(),
    resume: vi.fn<MiningProjectInjected['resume']>(async () => {}),
    findings: vi.fn<MiningProjectInjected['findings']>(async () => []),
    signoff: vi.fn<MiningProjectInjected['signoff']>(),
    report: vi.fn<MiningProjectInjected['report']>(),
    ...overrides,
  }
  const useResource = (() => resource) as Props['useResource']
  render(<MiningProjectPage {...standardProps} t={makeTranslate(zh)} sessionId={sessionId}
    useResource={useResource} {...api} />)
  return api
}

afterEach(cleanup)

it('shows interrupted and blocked state and retries resume with the same request', async () => {
  const resume = vi.fn<MiningProjectInjected['resume']>()
    .mockRejectedValueOnce(new Error('resume disconnected'))
    .mockResolvedValueOnce(undefined)
  mount({ status: 'live', value, failure: undefined }, { resume })
  expect(screen.getAllByText(zh.stateInterrupted)).toHaveLength(2)
  expect(screen.getByText('Extension version is unavailable.')).toBeDefined()

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.resume })) })
  await screen.findByText('resume disconnected', { exact: false })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.retryAction })) })
  await waitFor(() => { expect(resume).toHaveBeenCalledTimes(2) })
  expect(resume.mock.calls[0]).toEqual(resume.mock.calls[1])
  expect(resume.mock.calls[0]?.[0]).toMatchObject({ sessionId, expectedRevision: 7 })
})

it('renders an explicit unavailable project state without a legacy fallback', () => {
  mount({ status: 'failed', value: undefined,
    failure: new RemoteError('gateway/internal', 'Host namespace unavailable.', {}) })
  expect(screen.getByRole('alert').textContent).toContain('Host namespace unavailable.')
  expect(screen.getByRole('button', { name: zh.refresh })).toBeDefined()
})
