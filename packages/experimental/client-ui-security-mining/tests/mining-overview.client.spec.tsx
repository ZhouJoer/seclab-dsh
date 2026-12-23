// @vitest-environment jsdom
/** Mining overview keeps Workspace ownership and lifecycle navigation visible. */
import type { ComponentProps } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EnvironmentId, WorkspaceId, WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MiningProject, MiningProjectId, MiningSnapshotId } from '@deepseek-ai/dsh-security-mining/types'
import type { MiningListValue, MiningSessionOperationId } from '@deepseek-ai/dsh-security-mining-controller/types'
import { MiningOverview } from '../src/client/MiningOverview.tsx'
import { zh } from '../src/client/locales.ts'

type Props = ComponentProps<typeof MiningOverview>
const standardProps = {} as GlobalStandardProps
const sessionId = brandString<SessionId>('mining-overview-session')
const workspaceId = brandString<WorkspaceId>('mining-overview-workspace')
const environmentId = brandString<EnvironmentId>('mining-overview-environment')
const snapshotId = brandString<MiningSnapshotId>('mining-overview-snapshot')
const project: MiningProject = {
  id: brandString<MiningProjectId>('mining-overview-project'),
  title: 'Parser audit',
  source: { kind: 'local-directory', path: 'D:\\source\\parser' },
  mode: 'full',
  checks: ['c-cpp-use-after-free', 'c-cpp-out-of-bounds', 'python-command-injection'],
  lifecycleVersion: 3,
  extensionPlan: { version: 1, entries: [], digest: '0'.repeat(64) },
  snapshotId,
  revision: 3,
  state: { kind: 'reviewing', snapshotId, startedAt: 1 },
  createdAt: 1,
  updatedAt: 2,
}
const list: MiningListValue = { items: [{
  binding: {
    operationId: brandString<MiningSessionOperationId>('mining-overview-operation'),
    sessionId,
    projectId: project.id,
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
  stageRuns: [],
  reviewBatches: [],
  report: null,
}] }
const workspaces: WorkspaceSnapshot = {
  items: [{ workspaceId, defaultEnvironmentId: environmentId, path: 'D:\\fixture\\workspace', title: 'Fixture workspace', sessionIds: [sessionId],
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
  archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
}

afterEach(cleanup)

it('shows the exact Workspace path, active stage, and both task destinations', () => {
  const openProject = vi.fn()
  const openChat = vi.fn()
  const useResource = (() => ({ status: 'live', value: list, failure: undefined })) as Props['useResource']
  const useWorkspaces: Props['useWorkspaces'] = selector => selector(workspaces)
  render(<MiningOverview {...standardProps} t={makeTranslate(zh)} useResource={useResource}
    useWorkspaces={useWorkspaces} openProject={openProject} openChat={openChat} />)

  expect(screen.getByText('Fixture workspace')).toBeDefined()
  expect(screen.getByText('D:\\fixture\\workspace')).toBeDefined()
  expect(screen.getByText(zh.stateReviewing)).toBeDefined()
  expect(screen.getByText(zh.analyzers).getAttribute('data-state')).toBe('current')
  fireEvent.click(screen.getByRole('button', { name: zh.openMiningProject }))
  fireEvent.click(screen.getByRole('button', { name: zh.openMiningChat }))
  expect(openProject).toHaveBeenCalledWith(sessionId)
  expect(openChat).toHaveBeenCalledWith(sessionId)
})
