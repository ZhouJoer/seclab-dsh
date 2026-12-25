// @vitest-environment jsdom
/** Dashboard navigation does not create analysis state until an explicit action. @module */
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useSyncExternalStore, type ReactNode } from 'react'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SidebarRightTabInfo, PaneId, TabId } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionBinding, SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate, SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SidebarRightTabRegistry } from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tab-registry.ts'
import { registerRecordSummary } from '../src/client/RecordSummary.tsx'
import { en as common } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { engagementSchema, recordSchema } from '@deepseek-ai/dsh-experimental-security-analysis/src/workbench/model.ts'
import type { TaskContext, WorkbenchView } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { SecurityDirectory, type SecurityDirectorySnapshot } from '../src/client/directory.ts'
import { Dashboard } from '../src/client/Dashboard.tsx'
import { AnalysisHome, type AnalysisDestination } from '../src/client/AnalysisHome.tsx'
import type { SecurityMiningOverviewSlotOwner } from '../src/client/mining-slots.ts'
import { SidebarWorkbench } from '../src/client/SidebarWorkbench.tsx'
import { deviceActions } from './device-fixture.client.ts'
import { workbenchConfiguration } from './configuration-fixture.client.ts'
import { NS, en, zh } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

// jsdom has no CSS transform matrix; actual graph geometry is covered in the browser scenario.
beforeEach(() => { vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1 }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const project = (id: string, stopped = false) => ({ kind: 'engagement' as const, value: engagementSchema.parse({
  id, title: id, objective: 'Review owned code', environmentIds: ['local'], stopped, maxAttempts: 3,
}) })
const alpha = project('Alpha')
const beta = project('Beta', true)
const evidence = recordSchema.parse({ kind: 'evidence', value: { id: 'e1', engagementId: 'Alpha', assetId: 'a1',
  title: 'Authorization check', summary: 'A recorded observation', artifact: { sha256: 'a'.repeat(64), size: 4, mediaType: 'text/plain' },
  provider: 'source', operation: 'read', toolVersion: '1', request: {}, source: { sessionId: 's1', callId: 'c1' },
  incomplete: false, method: 'static', createdAt: 1 } })
function taskDirectory(projects: (typeof alpha.value)[], received = true): SecurityDirectorySnapshot {
  return { received, failed: false, projects: projects.map(project => ({
    project, sessions: [{ sessionId: project.id === 'Alpha' ? 's1' : 's2', role: 'coordinator', active: true }],
    runningAgentCount: 0, runningInvocationCount: 0, pendingPlanIds: [], interruptedCheckIds: [], blockedCheckIds: [],
    next: '', state: project.archived ? 'removed' : project.stopped ? 'stopped' : 'idle',
  })) }
}
function harness(extra: object = {}, directory = taskDirectory([alpha.value, beta.value])) {
  const source = createSnapshotStore(directory)
  const subscribe = (listener: () => void) => source.subscribe(listener)
  const getSnapshot = () => source.getSnapshot()
  const release = vi.fn()
  const unavailable = () => { throw new Error('This endpoint is outside the dashboard fixture') }
  const api = {
    ...deviceActions,
    toolPreferenceOptions: vi.fn(async () => ({ tools: [], collections: [] })),
    toolPreferences: vi.fn(async () => ({ toolIds: [], tags: [], collectionIds: [] })),
    scriptCatalog: unavailable, toolboxDirectory: unavailable, toolboxInventory: unavailable,
    toolboxConfiguration: unavailable, configureTool: unavailable, toolboxFiles: unavailable,
    toolCatalog: unavailable, previewToolPack: unavailable, importToolPack: unavailable, exportToolPack: unavailable,
    analyzeImprovements: unavailable, updateImprovement: unavailable, exportImprovement: unavailable,
    followImprovements: unavailable, httpHistory: unavailable, httpExchange: unavailable,
    httpIdentities: unavailable, configureHttpIdentity: unavailable, removeHttpIdentity: unavailable,
    command: unavailable, execute: unavailable,
    useResource: () => ({ status: 'none', value: undefined, failure: undefined }),
    generateReport: unavailable, beginAnalysis: vi.fn(), beginMining: vi.fn(), openMiningProject: vi.fn(),
    openChat: vi.fn(), selectDestination: vi.fn(),
    configuration: vi.fn(async () => workbenchConfiguration()),
    configureWorkspace: vi.fn(async (_id: string, input: string) => workbenchConfiguration({
      workspace: { ...workbenchConfiguration().workspace!, revision: 1,
        taskContext: (JSON.parse(input) as { taskContext: TaskContext }).taskContext },
    })),
    useDirectory: <T,>(select: (state: SecurityDirectorySnapshot) => T) => select(useSyncExternalStore(subscribe, getSnapshot)),
    refreshDirectory: vi.fn(),
    observe: vi.fn(async (_id: string, _input: string) => ({ revision: 2, records: [alpha, evidence] })),
    project: vi.fn(async (id: string): Promise<WorkbenchView> => ({ revision: 1, records: id === 'Alpha' ? [alpha, evidence] : [beta] })),
    followActivity: async function* (id: string, signal: AbortSignal) {
      yield { type: 'snapshot' as const, briefs: [], cursor: 0, view: { revision: 1, records: id === 'Alpha' ? [alpha, evidence] : [beta] }, calls: [], usage: [] }
      if (!signal.aborted) await new Promise<void>((resolve) =>{  signal.addEventListener('abort', () =>{  resolve() }, { once: true }) })
    },

    skillUsage: async () => ({ items: [], unavailableSessions: [], unattributedReads: 0 }),
    activityDetails: vi.fn(async () => ({ items: [], next: null, through: 0 })), openChild: vi.fn(),
    projectArtifact: vi.fn(async () => JSON.stringify({ text: 'Owned evidence', size: 14, truncated: false })),
    report: vi.fn(async () => '# Report'), findSession: vi.fn(async () => SessionId('s1')),
    createSession: vi.fn(async () => SessionId('new')), associateSession: vi.fn(async () => {}), resumeProject: vi.fn(async () => {}),
    stopProject: vi.fn(async () => {}), createWorkspace: vi.fn(async () => 'workspace' as WorkspaceId),
    restartTask: vi.fn(async () => ({ sessionId: SessionId('fresh'), projectId: 'Beta', objective: 'Review owned code' })),
    openRestartDraft: vi.fn(async () => {}),
    notifyImprovement: vi.fn(),
    retainSession: vi.fn((id: SessionId) => {
      // The fixture SessionProvider renders children without reading the binding's session or scope.
      const binding = { sessionId: id } as SessionBinding
      return { sessionId: id, binding, ready: Promise.resolve(binding), release, [Symbol.dispose]: release }
    }),
    subscribeReset: () => () => {}, manageProject: vi.fn<Parameters<typeof Dashboard>[0]['manageProject']>().mockResolvedValue(undefined),
    laboratory: vi.fn(),
    t: makeTranslate(en, common), useWorkspaces: (select: (state: object) => unknown) => select({ items: [{ workspaceId: 'workspace', path: '/owned', title: 'Owned' }] }),
    SessionProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
    renderSettings: () => <textarea aria-label="Assistant draft" defaultValue="" />,
    renderSlot: () => null,
    renderFactorySlot: () => null,
    ...extra,
  }
  // The fixture supplies only framework seats consumed by this component.
  return { api, release, source, props: api as Parameters<typeof Dashboard>[0] }
}
it('routes the mining entry through the shared begin action', async () => {
  const { props } = harness()
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: en.newMiningTask }))
  expect(props.beginMining).toHaveBeenCalledTimes(1)
})
it('retries the shared directory and displays recovered task status', async () => {
  const { props, source } = harness()
  const projects = source.getSnapshot().projects
  let connections = 0
  const directory = new SecurityDirectory(async function* (signal) {
    connections++
    yield [...projects]
    if (connections > 1 && !signal.aborted) {
      await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
    }
  }, vi.fn())
  function useDirectory<T>(select: (state: SecurityDirectorySnapshot) => T) {
    return select(useSyncExternalStore(directory.subscribe, directory.getSnapshot))
  }
  const mounted = render(<Dashboard {...props} useDirectory={useDirectory} refreshDirectory={() => { directory.start() }} />)
  try {
    directory.start()
    const retry = await screen.findByRole('button', { name: en.dashboardRetry })
    const row = (await screen.findByText('Alpha')).closest('button')!
    expect(row.textContent).toContain(en.dashboardStale)
    expect(screen.getByText(en.dashboardListStale)).toBeTruthy()
    fireEvent.click(retry)
    await waitFor(() => { expect(row.textContent).toContain(en.taskIdle) })
    expect(screen.queryByText(en.dashboardListStale)).toBeNull()
    expect(connections).toBe(2)
  } finally {
    mounted.unmount()
    await directory.close()
  }
})

it('distinguishes a pending first frame from an empty directory and shows cached rows offline', () => {
  let snapshot = taskDirectory([], false)
  const { api, props } = harness({ useDirectory: <T,>(select: (value: SecurityDirectorySnapshot) => T) => select(snapshot) })
  const mounted = render(<Dashboard {...props} />)
  expect(screen.getByText(en.dashboardLoading)).toBeTruthy()
  expect(screen.queryByText(en.dashboardEmpty)).toBeNull()
  expect(screen.queryByText(en.dashboardTotal)).toBeNull()
  snapshot = { ...snapshot, failed: true }
  mounted.rerender(<Dashboard {...props} />)
  expect(screen.getByText(en.dashboardListFailed)).toBeTruthy()
  expect(screen.queryByText(en.dashboardLoading)).toBeNull()
  expect(screen.queryByText(en.dashboardEmpty)).toBeNull()
  snapshot = taskDirectory([])
  mounted.rerender(<Dashboard {...props} />)
  expect(screen.getByText(en.dashboardEmpty)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.refresh }))
  expect(api.refreshDirectory).toHaveBeenCalledOnce()
  mounted.unmount()
  snapshot = { ...taskDirectory([alpha.value]), failed: true }
  render(<Dashboard {...props} />)
  expect(screen.getByRole('button', { name: /Alpha/ }).textContent).toContain(en.dashboardStale)
  expect(screen.queryByText(en.dashboardEmpty)).toBeNull()
})

it('clears only the local filters and keeps stale results distinct from no matches', () => {
  const { api, props, source } = harness()
  render(<Dashboard {...props} />)
  const search = screen.getByRole('textbox', { name: en.dashboardSearch })
  const status = screen.getByRole('combobox', { name: en.dashboardStatus })
  fireEvent.change(search, { target: { value: 'Alpha' } })
  fireEvent.change(status, { target: { value: 'stopped' } })
  expect(screen.getByText(en.dashboardNoResults)).toBeTruthy()
  act(() => { source.set({ ...source.getSnapshot(), failed: true }) })
  expect(screen.getByText(en.dashboardListStale)).toBeTruthy()
  expect(screen.queryByText(en.dashboardNoResults)).toBeNull()
  expect(screen.queryByText(en.dashboardEmpty)).toBeNull()
  act(() => { source.set(taskDirectory([alpha.value, beta.value])) })
  fireEvent.click(screen.getByRole('button', { name: en.dashboardClearFilters }))
  expect(document.activeElement).toBe(search)
  expect(screen.getByRole('button', { name: /Alpha/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /Beta/ })).toBeTruthy()
  expect(api.manageProject).not.toHaveBeenCalled()
  expect(api.refreshDirectory).not.toHaveBeenCalled()
})

it.each([true, false])('restores list focus and scroll when the original row is present: %s', async (present) => {
  const { props, source, api } = harness()
  render(<Dashboard {...props} />)
  const column = screen.getByRole('region', { name: en.title }).firstElementChild!
  fireEvent.change(screen.getByRole('textbox', { name: en.dashboardSearch }), { target: { value: 'Alpha' } })
  fireEvent.change(screen.getByRole('combobox', { name: en.dashboardStatus }), { target: { value: 'idle' } })
  column.scrollTop = 420
  fireEvent.click(screen.getByRole('button', { name: /Alpha/ }))
  const back = await screen.findByRole('button', { name: en.dashboardBack })
  expect(document.activeElement).toBe(back)
  expect(column.scrollTop).toBe(0)
  if (!present) act(() => { source.set(taskDirectory([beta.value])) })
  fireEvent.click(back)
  expect(column.scrollTop).toBe(420)
  expect(document.activeElement).toBe(present ? screen.getByRole('button', { name: /Alpha/ })
    : screen.getByRole('heading', { name: en.dashboardList + ' 0' }))
  expect(screen.getByDisplayValue('Alpha')).toBeTruthy()
  expect(screen.getByDisplayValue(en.taskIdle)).toBeTruthy()
  expect(api.openChat).not.toHaveBeenCalled()
  expect(api.createSession).not.toHaveBeenCalled()
})

it('keeps newer directory rows through a late archive confirmation and the exit animation', async () => {
  const response = Promise.withResolvers<undefined>()
  let snapshot = taskDirectory([alpha.value])
  const { props } = harness({ manageProject: () => response.promise,
    useDirectory: <T,>(select: (value: SecurityDirectorySnapshot) => T) => select(snapshot) })
  const mounted = render(<Dashboard {...props} />)
  const row = screen.getByRole('button', { name: /Alpha/ }).closest('article')!
  fireEvent.click(within(row).getByRole('button', { name: en.removeProject }))
  fireEvent.click(within(row).getByRole('button', { name: en.deleteProjectConfirm }))
  const archived = { ...alpha.value, archived: true, stopped: true }
  snapshot = taskDirectory([archived, beta.value])
  mounted.rerender(<Dashboard {...props} />)
  expect(screen.getByRole('button', { name: /Beta/ })).toBeTruthy()
  expect(row.isConnected).toBe(true)
  await act(async () => { response.resolve(undefined); await response.promise })
  expect(row.getAttribute('data-deleting')).toBe('true')
  snapshot = taskDirectory([archived, beta.value, project('Gamma').value])
  mounted.rerender(<Dashboard {...props} />)
  expect(screen.getByRole('button', { name: /Gamma/ })).toBeTruthy()
  fireEvent.animationEnd(row)
  fireEvent(row, new Event('webkitAnimationEnd', { bubbles: true }))
  expect(row.isConnected).toBe(false)
  expect(screen.getByRole('button', { name: /Beta/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /Gamma/ })).toBeTruthy()
})

it('keeps one execution-mode card through refreshes and preserves its action after unsealing', async () => {
  const { api, props } = harness()
  render(<Dashboard {...props} />)
  fireEvent.click((await screen.findByText('Alpha')).closest('button')!)
  const action = await screen.findByRole('button', { name: en.unsealEnable })
  expect(screen.getByText(en.analysisSettings, { selector: 'summary' }).closest('details')?.open).toBe(false)
  expect(action.closest('details')).toBeNull()
  expect(action.closest('header')?.contains(screen.getByRole('heading', { name: en.dashboardTitle }))).toBe(true)
  expect(action.parentElement?.parentElement?.contains(screen.getByRole('button', { name: en.newAnalysis }))).toBe(true)
  const committed = { ...alpha, value: { ...alpha.value, unsealed: true } }
  api.project.mockResolvedValue({ revision: 2, records: [committed, evidence] })
  fireEvent.click(action)
  await screen.findByRole('button', { name: en.unsealDisable })
  expect(api.manageProject).toHaveBeenCalledWith('Alpha', expect.stringContaining('"kind":"unseal","unsealed":true'))
  expect(screen.getAllByRole('region', { name: en.unsealTitle })).toHaveLength(1)
  expect(screen.getByRole('button', { name: en.unsealDisable })).toBe(action)
  fireEvent.click(screen.getByRole('button', { name: en.refresh }))
  await waitFor(() => { expect(api.project).toHaveBeenCalledTimes(3) })
  expect(screen.getAllByRole('region', { name: en.unsealTitle })).toHaveLength(1)
})

it.each(['project', 'mining-project'] as const)('exits a %s detail only to its original live chat or the list', async (kind) => {
  const { api, props } = harness()
  const origin = SessionId('original')
  const target = SessionId('s1')
  const detail: AnalysisDestination = kind === 'project'
    ? { kind, projectId: 'Alpha', sessionId: target, returnSessionId: origin }
    : { kind, sessionId: target, returnSessionId: origin }
  const returnToConversation = vi.fn()
  const unexpectedCreation = () => { throw new Error('Leaving a detail must not start a task') }
  type HomeProps = Parameters<typeof AnalysisHome>[0]
  const page = (current: SessionId, destination: AnalysisDestination) => {
    const sessions: SessionListState = { ids: [current], phase: 'ready', projectionsBySession: {},
      byId: { [current]: { id: current, displayTitle: '', running: false, blank: false, updatedAt: 0, retainedBy: { mainView: 1 } } } }
    const home: Partial<HomeProps> = { ...props, returnToConversation, renderSlot: () => null,
      configurationForWorkspace: unexpectedCreation, configureAnalysisWorkspace: unexpectedCreation, startAnalysis: unexpectedCreation,
      useDestination: select => select(destination), useSessions: select => select(sessions),
    }
    return <AnalysisHome {...home as HomeProps} />
  }
  const view = render(page(origin, detail))
  expect(screen.queryByText(en.returnChatUnavailable)).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: en.backToConversation }))
  expect(returnToConversation).toHaveBeenCalledWith(detail)
  expect(api.selectDestination).not.toHaveBeenCalled()
  view.rerender(page(target, detail))
  expect(screen.queryByRole('button', { name: en.backToConversation })).toBeNull()
  expect(screen.getByText(en.returnChatUnavailable)).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.dashboardBack })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.viewTaskList }))
  expect(api.selectDestination).toHaveBeenCalledWith('')
  expect(returnToConversation).toHaveBeenCalledTimes(1)
  const direct: AnalysisDestination = kind === 'project'
    ? { kind, projectId: 'Alpha', sessionId: target }
    : { kind, sessionId: target }
  view.rerender(page(target, direct))
  expect(screen.queryByText(en.returnChatUnavailable)).toBeNull()
  expect(screen.queryByRole('button', { name: en.backToConversation })).toBeNull()
  expect(await screen.findByRole('button', { name: en.viewTaskList })).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.dashboardBack })).toBeNull()
  view.rerender(page(target, { ...direct, fromList: true }))
  expect(await screen.findByRole('button', { name: en.dashboardBack })).toBeTruthy()
  expect(api.openChat).not.toHaveBeenCalled()
  expect(api.createSession).not.toHaveBeenCalled()
})

it.each([true, false])('restores list reading position after a separate detail with its source still present: %s', (present) => {
  const { props } = harness()
  const id = SessionId('read-only-example')
  const destination = createSnapshotStore<AnalysisDestination>({ kind: 'overview' })
  type HomeProps = Parameters<typeof AnalysisHome>[0]
  let showRow = true
  const home: Partial<HomeProps> = {
    ...props,
    useDestination: select => select(useSyncExternalStore(destination.subscribe, destination.getSnapshot)),
    useSessions: select => select({ ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }),
    openMiningProject: (sessionId) => { destination.set({ kind: 'mining-project', sessionId, fromList: true }) },
    selectDestination: () => { destination.set({ kind: 'overview' }) },
    renderSlot: (name, owner: object) => {
      if (!showRow || name !== 'security.workbench.mining.overview') return null
      const { openProject } = owner as SecurityMiningOverviewSlotOwner
      return <button onClick={() => { openProject(id) }}>Read details</button>
    },
  }
  render(<AnalysisHome {...home as HomeProps} />)
  const column = screen.getByRole('region', { name: en.title }).firstElementChild!
  fireEvent.change(screen.getByRole('textbox', { name: en.dashboardSearch }), { target: { value: 'Alpha' } })
  fireEvent.change(screen.getByRole('combobox', { name: en.dashboardStatus }), { target: { value: 'idle' } })
  column.scrollTop = 240
  const button = screen.getByRole('button', { name: 'Read details' })
  button.focus()
  fireEvent.click(button)
  const back = screen.getByRole('button', { name: en.dashboardBack })
  expect(document.activeElement).toBe(back)
  expect(screen.queryByRole('textbox', { name: en.dashboardSearch })).toBeNull()
  showRow = present
  fireEvent.click(back)
  expect(screen.getByDisplayValue('Alpha')).toBeTruthy()
  expect(screen.getByDisplayValue(en.taskIdle)).toBeTruthy()
  expect(column.scrollTop).toBe(240)
  expect(document.activeElement).toBe(present ? button : screen.getByRole('heading', { name: en.dashboardList + ' 1' }))
})

it('shows the linked record in the existing information tab and follows the visible conversation', async () => {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx } = runtime
  const tabs = new SidebarRightTabRegistry(ctx)
  ctx.provide('sidebarRightTabs', tabs)
  ctx.provide('locale', new LocaleRuntime(ctx))
  runtime.slots.installLocale(ctx.locale)
  ctx.locale.setLocale('en')
  let visible = true
  const tabInfo = () => (): SidebarRightTabInfo => ({
    sidebar: { expanded: true, fullscreen: false }, panel: { id: 'pane' as PaneId, isFloating: false },
    tab: { id: 'saved' as TabId, kind: 'conversation-info', contentId: 'sidebar://conversation-info',
      title: 'Current conversation', visible, signal: new AbortController().signal,
      navigation: { revision: 0, address: 'sidebar://conversation-info', params: { projectId: 'Beta' } },
      actions: { bindCommands: () => () => {}, openResource: vi.fn(), openTab: vi.fn(), close: vi.fn() } },
  })
  const seat = { kind: 'keyed', scope: 'session', inject: { hooks: { tabInfo } } } as const
  await runtime.declare({ 'sidebar.right.pane.tab': seat, 'sidebar.right.pane.tab.title': seat })
  tabs.register({ id: 'original', kind: 'conversation-info', priority: 'builtin', title: () => 'Current conversation',
    initialForReservedSession: true, collapseOnNarrowEntry: true })
  const source = createSnapshotStore(taskDirectory([], false))
  const start = vi.fn()
  const plugin = await runtime.mount({
    inject: ['slots', 'locale', 'sidebarRightTabs'],
    apply(scope) {
      scope.effect(() => scope.locale.register(NS, { zh, en }))
      registerRecordSummary(scope, { getSnapshot: () => source.getSnapshot(), subscribe: fn => source.subscribe(fn), start })
    },
  })
  const page = tabs.entries().find(item => item.initialForReservedSession)
  expect(page).toMatchObject({ kind: 'conversation-info', priority: 'extension', collapseOnNarrowEntry: true })
  const firstId = await runtime.sessions.add({ id: 's1' })
  const secondId = await runtime.sessions.add({ id: 's2' })
  await runtime.sessions.updateSummary(firstId, { reserved: true, displayTitle: 'Alpha' })
  await runtime.sessions.updateSummary(secondId, { reserved: true, displayTitle: 'Second chat', blank: true })
  const first = runtime.sessions.retainFor(ctx, firstId)
  const second = runtime.sessions.retainFor(ctx, secondId)
  await Promise.all([first.ready, second.ready])
  const options = { entryKey: page!.id, hookContext: {} }
  const title = runtime.renderSlot('sidebar.right.pane.tab.title', {}, { session: first, ...options })
  const body = runtime.renderSlot('sidebar.right.pane.tab', {}, { session: first, ...options })
  expect(title.view.getByText(en.recordTitle)).toBeTruthy()
  expect(body.view.getByRole('status').textContent).toBe(en.dashboardLoading)
  const directory = taskDirectory([{ ...alpha.value, mainSessionId: firstId }, { ...beta.value, archived: true }])
  const [one, two] = directory.projects
  if (!one || !two) throw new Error('Expected two linked records')
  two.sessions.push({ sessionId: 's3', role: 'member', active: false })
  act(() => { source.set(directory) })
  expect(body.view.getByRole('heading').textContent).toBe('Alpha')
  expect(body.view.getByText(en.recordPrimary)).toBeTruthy()
  expect(body.view.queryByText('Beta')).toBeNull()
  body.update({}, { session: second, ...options })
  expect(body.view.queryByText('Alpha')).toBeNull()
  expect(body.view.getByRole('heading').textContent).toBe('Beta')
  const record = body.view.getByRole('region', { name: en.recordTitle })
  expect(Array.from(record.querySelectorAll('header > *, dt, dd, bdi'), node => node.firstChild?.textContent)).toMatchInlineSnapshot(`
    [
      "Archived",
      "Beta",
      "Linked chats",
      "2",
      "Current chat",
      "Linked chat",
      "Second chat",
      "No messages yet",
    ]
  `)
  await runtime.sessions.updateSummary(secondId, { reserved: false })
  expect(body.view.queryByRole('heading')).toBeNull()
  await runtime.sessions.updateSummary(secondId, { reserved: true })
  expect(body.view.getByRole('heading').textContent).toBe('Beta')
  expect(start).not.toHaveBeenCalled()
  act(() => { source.set({ ...directory, failed: true }) })
  expect(body.view.queryByText('Beta')).toBeNull()
  const retry = body.view.getByRole('button', { name: en.dashboardRetry })
  retry.focus()
  fireEvent.click(retry)
  expect(body.view.getByRole('status').textContent).toBe(en.dashboardLoading)
  expect(retry.hasAttribute('disabled')).toBe(true)
  fireEvent.click(retry)
  expect(start).toHaveBeenCalledTimes(1)
  act(() => { source.set({ ...directory, failed: true }) })
  expect(body.view.getByRole('status').textContent).toBe(en.recordUnavailable)
  expect(retry.hasAttribute('disabled')).toBe(false)
  retry.focus()
  fireEvent.click(retry)
  act(() => { source.set(directory) })
  expect(document.activeElement).toBe(body.view.getByRole('region', { name: en.recordTitle }))
  act(() => { source.set({ ...directory, failed: true }) })
  fireEvent.click(body.view.getByRole('button', { name: en.dashboardRetry }))
  const composer = document.body.appendChild(document.createElement('textarea'))
  composer.focus()
  act(() => { source.set(directory) })
  expect(document.activeElement).toBe(composer)
  composer.remove()
  act(() => { source.set({ ...directory, projects: [{ ...one, sessions: two.sessions }, two] }) })
  expect(body.view.getByRole('status').textContent).toBe(en.unavailableReference)
  visible = false
  act(() => { source.set(directory) })
  expect(body.container.textContent).toBe('')
  visible = true
  act(() => { source.set(taskDirectory([alpha.value])) })
  expect(body.view.getByRole('status').textContent).toBe(en.unavailableReference)
  await plugin.dispose()
  expect(tabs.get('conversation-info')?.id).toBe('original')
  expect(body.container.textContent).toBe('')
})

it('withholds unrelated records from a chat, including restored tabs and delayed reads', async () => {
  const { api, release, source, props: dashboard } = harness()
  const delayed = Promise.withResolvers<WorkbenchView>()
  api.project.mockReturnValueOnce(delayed.promise)
  let navigation: { revision: number; params: { projectId: string } | undefined } = { revision: 0, params: undefined }
  let visible = true
  const props = { ...dashboard, sessionId: SessionId('s1'), renderSlot: vi.fn(() => <div />),
    useTabInfo: (): SidebarRightTabInfo => ({ sidebar: { expanded: true, fullscreen: false }, panel: { id: 'pane' as PaneId, isFloating: false },
      tab: { id: 'workbench' as TabId, kind: 'security-workbench', contentId: 'sidebar://security-workbench',
        title: 'Security workspace', visible, navigation: { ...navigation, address: 'sidebar://security-workbench' },
        signal: new AbortController().signal,
        actions: { bindCommands: () => () => {}, openResource: vi.fn(), openTab: vi.fn(), close: vi.fn() } },
    }),
  } as Parameters<typeof SidebarWorkbench>[0]
  const content = (id: string) => <><textarea aria-label="Chat draft" defaultValue="Keep this draft" />
    <SidebarWorkbench {...props} sessionId={SessionId(id)} /></>
  const mounted = render(content('s1'))
  const draft = screen.getByRole('textbox', { name: 'Chat draft' })
  expect(screen.getByText(en.unavailableReference)).toBeTruthy()
  act(() => { source.set(taskDirectory([alpha.value, beta.value], false)) })
  navigation = { revision: 1, params: { projectId: 'Alpha' } }
  mounted.rerender(content('s1'))
  expect(screen.getByText(en.dashboardLoading)).toBeTruthy()
  expect(api.project).not.toHaveBeenCalled()
  act(() => { source.set(taskDirectory([alpha.value, beta.value])) })
  await waitFor(() => { expect(api.project).toHaveBeenCalledWith('Alpha') })
  expect(screen.queryByRole('button', { name: en.dashboardBack })).toBeNull()
  expect(screen.queryByRole('button', { name: en.newAnalysis })).toBeNull()
  expect(screen.queryByRole('button', { name: en.newMiningTask })).toBeNull()
  expect(screen.queryByText('Beta')).toBeNull()
  navigation = { revision: 2, params: { projectId: 'Beta' } }
  mounted.rerender(content('s1'))
  expect(screen.getByText(en.unavailableReference)).toBeTruthy()
  expect(api.project).not.toHaveBeenCalledWith('Beta')
  expect(api.selectDestination).not.toHaveBeenCalled()
  expect(api.openChat).not.toHaveBeenCalled()
  mounted.rerender(content('s2'))
  await screen.findByRole('heading', { name: 'Beta' })
  await act(async () => { delayed.resolve({ revision: 100, records: [alpha] }); await delayed.promise })
  expect(screen.queryByText('Alpha')).toBeNull()
  expect(screen.getByRole('heading', { name: 'Beta' })).toBeTruthy()
  visible = false
  mounted.rerender(content('s2'))
  expect(screen.queryByText('Beta')).toBeNull()
  visible = true
  mounted.rerender(content('s2'))
  await screen.findByRole('heading', { name: 'Beta' })
  act(() => { source.set({ ...taskDirectory([beta.value]), failed: true }) })
  expect(screen.queryByText('Beta')).toBeNull()
  act(() => { source.set(taskDirectory([alpha.value])) })
  expect(screen.getByText(en.unavailableReference)).toBeTruthy()
  expect(screen.queryByText('Alpha')).toBeNull()
  expect(screen.queryByText('Beta')).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Chat draft' })).toBe(draft)
  expect((draft as HTMLTextAreaElement).value).toBe('Keep this draft')
  expect(api.createSession).not.toHaveBeenCalled()
  expect(api.associateSession).not.toHaveBeenCalled()
  mounted.unmount()
  expect(release).toHaveBeenCalledTimes(api.retainSession.mock.calls.length)
})
it('confirms a restart and opens its fresh draft without sending or creating another Session', async () => {
  const { api, props } = harness()
  render(<Dashboard {...props} />)
  fireEvent.click((await screen.findByText('Alpha')).closest('button')!)
  const trigger = await screen.findByRole('button', { name: en.restartTask })
  expect(trigger.parentElement?.contains(screen.getByRole('button', { name: en.openAssociatedChat }))).toBe(true)
  fireEvent.click(trigger)
  expect(api.restartTask).not.toHaveBeenCalled()
  await waitFor(() => { expect(screen.getByRole('button', { name: en.restartTaskConfirm }).hasAttribute('disabled')).toBe(false) })
  expect(screen.getByText('Environment: local')).toBeTruthy()
  expect(screen.getByText(en.toolPreferenceAutomatic, { exact: false })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.restartTaskConfirm }))
  await waitFor(() => { expect(api.openRestartDraft).toHaveBeenCalledWith('fresh', 'Review owned code') })
  expect(api.restartTask).toHaveBeenCalledWith('s1', {})
  expect(api.notifyImprovement).toHaveBeenCalledWith(en.restartTaskReady)
  expect(api.createSession).not.toHaveBeenCalled()
  expect(api.associateSession).not.toHaveBeenCalled()
})
it('cancels restart with Escape and returns focus to its visible entry', async () => {
  const { api, props } = harness()
  render(<Dashboard {...props} />)
  fireEvent.click((await screen.findByText('Alpha')).closest('button')!)
  const trigger = await screen.findByRole('button', { name: en.restartTask })
  fireEvent.click(trigger)
  fireEvent.keyDown(await screen.findByRole('group', { name: en.restartTaskConfirm }), { key: 'Escape' })
  expect(screen.queryByRole('group', { name: en.restartTaskConfirm })).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(api.restartTask).not.toHaveBeenCalled()
})
it('keeps failed restart available and separates actionable copy from technical details', async () => {
  const restartTask = vi.fn().mockRejectedValue(new Error('HTTP 404'))
  const { props } = harness({ restartTask })
  render(<Dashboard {...props} />)
  fireEvent.click((await screen.findByText('Alpha')).closest('button')!)
  fireEvent.click(await screen.findByRole('button', { name: en.restartTask }))
  await waitFor(() => { expect(screen.getByRole('button', { name: en.restartTaskConfirm }).hasAttribute('disabled')).toBe(false) })
  expect(screen.getByText('Environment: local')).toBeTruthy()
  expect(screen.getByText(en.toolPreferenceAutomatic, { exact: false })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.restartTaskConfirm }))
  expect((await screen.findByRole('alert')).textContent).toBe(en.restartTaskFailed)
  expect(screen.getByText('HTTP 404', { exact: false }).closest('details')?.open).toBe(false)
  expect(screen.getByRole('button', { name: en.restartTaskConfirm }).hasAttribute('disabled')).toBe(false)
})
it('reuses a configured laboratory image only after an explicit project action', async () => {
  const laboratory = vi.fn(async () => ({ revision: 2, records: [alpha] }))
  const { api, props } = harness({ laboratory })
  render(<Dashboard {...props} />)
  fireEvent.click((await screen.findByText('Alpha')).closest('button')!)
  fireEvent.click(await screen.findByRole('button', { name: en.laboratories }))
  expect(laboratory).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.reuseToolbox }))
  await waitFor(() => { expect(laboratory).toHaveBeenCalledWith('Alpha', 'reuse', '') })
  expect(api.createSession).not.toHaveBeenCalled()
})
it('filters tasks and reads history without creating or binding a Session', async () => {
  const { api, props } = harness()
  render(<Dashboard {...props} />)
  await screen.findByRole('button', { name: /Alpha/ })
  fireEvent.change(screen.getByLabelText('Task status'), { target: { value: 'stopped' } })
  expect(screen.queryByRole('button', { name: /Alpha/ })).toBeNull()
  fireEvent.change(screen.getByLabelText('Task status'), { target: { value: 'all' } })
  fireEvent.change(screen.getByLabelText('Search tasks or objectives'), { target: { value: 'alpha' } })
  expect(screen.queryByRole('button', { name: /Beta/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Alpha/ }))
  await screen.findByRole('heading', { name: 'Alpha' })
  expect(api.createSession).not.toHaveBeenCalled()
  expect(api.associateSession).not.toHaveBeenCalled()
  expect(api.retainSession).not.toHaveBeenCalled()
})
it('shares one activity subscription across graph and timeline navigation', async () => {
  const { props } = harness()
  const followActivity = vi.fn(props.followActivity)
  render(<Dashboard {...props} followActivity={followActivity} />)
  fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
  await screen.findByRole('heading', { name: 'Alpha' })
  fireEvent.click(screen.getByText(en.analysisMore))
  fireEvent.click(screen.getByRole('button', { name: 'Tools & progress' }))
  fireEvent.click(screen.getByRole('button', { name: 'Investigation' }))
  expect(followActivity).toHaveBeenCalledTimes(1)
})
it('places folded task context above every detail tab and edits without opening an assistant or model turn', async () => {
  const { api, props, release } = harness()
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
  const summary = await screen.findByText(en.taskContextTitle)
  const details = summary.closest('details')!
  const navigation = screen.getByRole('navigation', { name: en.dashboardDetailNavigation })
  expect(details.open).toBe(false)
  expect(details.compareDocumentPosition(navigation) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
  expect(api.configuration).not.toHaveBeenCalled()
  details.open = true
  fireEvent(details, new Event('toggle'))
  fireEvent.change(await screen.findByLabelText(en.taskContextBackground), { target: { value: 'Draft context' } })
  expect(release).toHaveBeenCalledTimes(1)
  expect(api.manageProject).not.toHaveBeenCalled()
  fireEvent.click(within(navigation).getByRole('button', { name: en.dashboardOverview }))
  expect(screen.getByLabelText<HTMLTextAreaElement>(en.taskContextBackground).value).toBe('Draft context')
  details.open = false
  fireEvent(details, new Event('toggle'))
  details.open = true
  fireEvent(details, new Event('toggle'))
  expect(api.configuration).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: en.taskContextSave }))
  await waitFor(() => { expect(api.manageProject).toHaveBeenCalledTimes(1) })
  expect(JSON.parse(api.manageProject.mock.calls[0]![1])).toMatchObject({ expectedRevision: 1,
    action: { kind: 'task-context', taskContext: { background: 'Draft context' } } })
  expect(api.createSession).not.toHaveBeenCalled()
  expect(api.associateSession).not.toHaveBeenCalled()
  expect(api.observe).not.toHaveBeenCalled()
  expect(screen.queryByLabelText('Assistant draft')).toBeNull()
})
it('saves reusable workspace context separately without changing task or environment settings', async () => {
  const { api, props } = harness()
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
  const details = (await screen.findByText(en.taskContextTitle)).closest('details')!
  details.open = true
  fireEvent(details, new Event('toggle'))
  fireEvent.change(await screen.findByLabelText(en.taskContextBackground), { target: { value: 'Reusable background' } })
  fireEvent.click(screen.getByRole('button', { name: en.taskContextSaveDefault }))
  await screen.findByRole('button', { name: en.taskContextDefaultSaved })
  expect(api.manageProject).not.toHaveBeenCalled()
  expect(api.configureWorkspace).toHaveBeenCalledWith('s1', JSON.stringify({
    expectedRevision: 0, environmentIds: ['local'], maxAttempts: 3, taskContext: { background: 'Reusable background' },
  }))
  expect(details.open).toBe(true)
  expect(screen.getByLabelText<HTMLTextAreaElement>(en.taskContextBackground).value).toBe('Reusable background')
})
it('returns from evidence detail without losing the evidence filter', async () => {
  const { api, props } = harness()
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
  await screen.findByRole('heading', { name: 'Alpha' })
  fireEvent.click(screen.getByRole('button', { name: 'Evidence' }))
  fireEvent.change(screen.getByLabelText('Search evidence titles or summaries'), { target: { value: 'Authorization' } })
  fireEvent.click(screen.getByRole('button', { name: /Authorization check/ }))
  await screen.findByText('Owned evidence')
  expect(api.projectArtifact).toHaveBeenCalledWith('Alpha', 'a'.repeat(64))
  fireEvent.click(screen.getByRole('button', { name: '← Back to evidence' }))
  expect((screen.getByLabelText<HTMLInputElement>('Search evidence titles or summaries')).value).toBe('Authorization')
})
it('opens the native chat without embedding a second composer', async () => {
  const { api, props } = harness()
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
  fireEvent.click(await screen.findByRole('button', { name: en.openAssociatedChat }))
  await waitFor(() => { expect(api.openChat).toHaveBeenCalledWith('s1') })
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(api.createSession).not.toHaveBeenCalled()
})
it('opens plan approvals directly on the existing coordinator Session', async () => {
  const renderSettings = vi.fn(() => <div />)
  const plan = recordSchema.parse({ kind: 'plan', value: { id: 'plan', engagementId: 'Alpha', checkId: 'check',
    hypothesis: 'Inspect modules', expectedObservation: 'Module list', impact: 'Observe process', cleanup: 'Detach', durationMs: 100,
    operation: { provider: 'frida', operation: 'modules', environmentId: 'local', assetId: 'sample', parameters: {}, impact: 'observe' },
    hash: 'a'.repeat(64), environmentHash: 'b'.repeat(64), status: 'pending' } })
  const { api, props } = harness({ renderSettings, project: async () => ({ revision: 2, records: [alpha, plan] }) })
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
  const notice = (await screen.findByText(en.pendingPlanHint, { exact: false })).closest('div')!
  fireEvent.click(within(notice).getByRole('button', { name: en.planApprovals }))
  await waitFor(() => { expect(renderSettings).toHaveBeenCalledWith(expect.objectContaining({
    advancedOpen: true, reviewOpen: true,
  })) })
  expect(api.createSession).not.toHaveBeenCalled()
  expect(api.associateSession).not.toHaveBeenCalled()
})
it('requires an explicit continue action before creating a missing historical Session', async () => {
  const { api, props } = harness({ findSession: vi.fn(async () => undefined) })
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
  await screen.findByRole('heading', { name: 'Alpha' })
  fireEvent.click(screen.getByRole('button', { name: en.openAssociatedChat }))
  await screen.findByText(/No recoverable analysis session/)
  expect(api.createSession).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Continue analysis' }))
  await waitFor(() =>{  expect(api.associateSession).toHaveBeenCalledWith('new', 'Alpha') })
  expect(api.resumeProject).not.toHaveBeenCalled()
})
it('opens the stopped assistant without implicitly resuming its task', async () => {
  const { api, props } = harness()
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: /Beta/ }))
  await screen.findByRole('heading', { name: 'Beta' })
  fireEvent.click(screen.getByRole('button', { name: en.openAssociatedChat }))
  await waitFor(() => { expect(api.openChat).toHaveBeenCalledWith('s1') })
  expect(api.resumeProject).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Resume task' }))
  await waitFor(() =>{  expect(api.resumeProject).toHaveBeenCalledWith('s1') })
})

it('renders the latest saved Markdown report without opening a Session', async () => {
  const artifact = { sha256: 'b'.repeat(64), size: 4, mediaType: 'text/markdown' }
  const saved = recordSchema.parse({ kind: 'report', value: { id: 'r1', engagementId: 'Alpha', revision: 4,
    markdown: artifact, recommendationsMarkdown: { ...artifact, sha256: 'c'.repeat(64) },
    json: { ...artifact, mediaType: 'application/json' }, createdAt: 1 } })
  const report = vi.fn(async (_projectId: string, _reportId: string, format: string) =>
    format === 'recommendationsMarkdown' ? '# Remediation recommendations\n\n- Validate ownership.' : '# Report')
  const { api, props } = harness({ project: vi.fn(async () => ({ revision: 4, records: [alpha, saved] })), report })
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
  await screen.findByRole('heading', { name: 'Alpha' })
  fireEvent.click(screen.getByRole('button', { name: 'Reports' }))
  await screen.findByRole('heading', { name: 'Report' })
  expect(api.report).toHaveBeenCalledWith('Alpha', 'r1', 'markdown')
  expect(api.report).toHaveBeenCalledWith('Alpha', 'r1', 'recommendationsMarkdown')
  expect(screen.getByRole('article', { name: 'Remediation recommendations' }).textContent).toContain('Validate ownership.')
  expect(api.createSession).not.toHaveBeenCalled()
})
it('ignores a delayed historical read after changing tasks', async () => {
  const delayed = Promise.withResolvers<WorkbenchView>()
  const { props } = harness({ project: vi.fn((id: string) => id === 'Alpha' ? delayed.promise : Promise.resolve({ revision: 2, records: [beta] })) })
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
  fireEvent.click(screen.getByRole('button', { name: '← Back to tasks' }))
  fireEvent.click(await screen.findByRole('button', { name: /Beta/ }))
  await screen.findByRole('heading', { name: 'Beta' })
  await act(async () => { delayed.resolve({ revision: 1, records: [alpha] }); await delayed.promise })
  expect(screen.queryByRole('heading', { name: 'Alpha' })).toBeNull()
})

it('retries a failed evidence read when its project revision has not changed', async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error('Read interrupted'))
    .mockResolvedValue(JSON.stringify({ text: 'Recovered evidence', size: 18, truncated: false }))
  const { props } = harness({ projectArtifact: read })
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
  await screen.findByRole('heading', { name: 'Alpha' })
  fireEvent.click(screen.getByRole('button', { name: 'Evidence' }))
  fireEvent.click(screen.getByRole('button', { name: /Authorization check/ }))
  await screen.findByText('Read failed. Refresh to try again.')
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await screen.findByText('Recovered evidence')
  expect(read).toHaveBeenCalledTimes(2)
})
it('confirms deletion, waits for the exit animation and supports undo', async () => {
  const saved = [{ ...alpha.value, archived: true, stopped: true }, beta.value]
  const { api, props, source } = harness()
  render(<Dashboard {...props} />)
  const row = (await screen.findByRole('button', { name: /Alpha/ })).closest('article')!
  fireEvent.click(within(row).getByRole('button', { name: 'Delete task' }))
  expect(api.manageProject).not.toHaveBeenCalled()
  fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }))
  expect(within(row).getByRole('button', { name: 'Delete task' })).toBe(document.activeElement)
  fireEvent.click(within(row).getByRole('button', { name: 'Delete task' }))
  fireEvent.click(within(row).getByRole('button', { name: 'Confirm deletion' }))
  await waitFor(() => { expect(row.getAttribute('data-deleting')).toBe('true') })
  expect(screen.getByRole('button', { name: /Alpha/ })).toBeTruthy()
  act(() => { source.set(taskDirectory(saved)) })
  fireEvent.animationEnd(row)
  // jsdom lacks AnimationEvent; React registers the WebKit fallback for this environment.
  fireEvent(row, new Event('webkitAnimationEnd', { bubbles: true }))
  expect(screen.queryByRole('button', { name: /Alpha/ })).toBeNull()
  expect(api.createSession).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Undo deletion' }))
  await waitFor(() => { expect(api.manageProject).toHaveBeenCalledTimes(2) })
  act(() => { source.set(taskDirectory([alpha.value, beta.value])) })
  await screen.findByRole('button', { name: /Alpha/ })
  expect((JSON.parse(api.manageProject.mock.calls[1]![1]) as { action: unknown }).action).toEqual({ kind: 'restore' })
})
it('keeps failed deletions visible for retry instead of animating them away', async () => {
  const deletion = Promise.withResolvers<undefined>()
  const { api, props } = harness({ manageProject: vi.fn(() => deletion.promise) })
  render(<Dashboard {...props} />)
  const row = (await screen.findByRole('button', { name: /Alpha/ })).closest('article')!
  fireEvent.click(within(row).getByRole('button', { name: 'Delete task' }))
  fireEvent.click(within(row).getByRole('button', { name: 'Confirm deletion' }))
  await waitFor(() => { expect(api.manageProject).toHaveBeenCalledTimes(1) })
  expect(within(row).getByRole<HTMLButtonElement>('button', { name: 'Deleting…' }).disabled).toBe(true)
  await act(async () => { deletion.reject(new Error('Deletion failed')); await deletion.promise.catch(() => {}) })
  await screen.findByRole('alert')
  expect(row.getAttribute('data-deleting')).toBe('false')
  expect(within(row).getByRole<HTMLButtonElement>('button', { name: 'Confirm deletion' }).disabled).toBe(false)
})
it('restores a deleted task from its row without navigating or resuming analysis', async () => {
  const archived = { ...alpha.value, archived: true, stopped: true }
  const restored = { ...archived, archived: false }
  const { api, props, source } = harness({}, taskDirectory([archived, beta.value]))
  render(<Dashboard {...props} />)
  await screen.findByRole('button', { name: /Beta/ })
  fireEvent.click(screen.getByRole('button', { name: 'Deleted tasks' }))
  const row = (await screen.findByRole('button', { name: /Alpha/ })).closest('article')!
  fireEvent.click(within(row).getByRole('button', { name: en.restoreProject }))
  await waitFor(() => { expect(api.notifyImprovement).toHaveBeenCalledWith(en.restoreProjectDone) })
  act(() => { source.set(taskDirectory([restored, beta.value])) })
  expect(screen.queryByRole('button', { name: /Alpha/ })).toBeNull()
  expect(api.manageProject).toHaveBeenCalledWith('Alpha', expect.any(String))
  expect(JSON.parse(api.manageProject.mock.calls[0]![1])).toMatchObject({ expectedRevision: 1, action: { kind: 'restore' } })
  expect(api.selectDestination).not.toHaveBeenCalled()
  expect(api.openChat).not.toHaveBeenCalled()
  expect(api.createSession).not.toHaveBeenCalled()
  expect(api.resumeProject).not.toHaveBeenCalled()
  expect(screen.getByRole('heading', { name: 'Deleted tasks 0' })).toBe(document.activeElement)
  fireEvent.click(screen.getByRole('button', { name: en.dashboardTasks }))
  expect(await screen.findByRole('button', { name: /Alpha/ })).toBeTruthy()
})
it('keeps a deleted task available for restore after a failed request', async () => {
  const archived = { ...alpha.value, archived: true, stopped: true }
  const { api, props, source } = harness({ manageProject: vi.fn().mockRejectedValueOnce(new Error('Restore failed'))
    .mockResolvedValue(undefined) }, taskDirectory([archived, beta.value]))
  render(<Dashboard {...props} />)
  await screen.findByRole('button', { name: /Beta/ })
  fireEvent.click(screen.getByRole('button', { name: 'Deleted tasks' }))
  const row = (await screen.findByRole('button', { name: /Alpha/ })).closest('article')!
  fireEvent.click(within(row).getByRole('button', { name: en.restoreProject }))
  await screen.findByRole('alert')
  const restore = within(row).getByRole<HTMLButtonElement>('button', { name: en.restoreProject })
  expect(restore.disabled).toBe(false)
  fireEvent.click(restore)
  await waitFor(() => { expect(api.notifyImprovement).toHaveBeenCalledWith(en.restoreProjectDone) })
  act(() => { source.set(taskDirectory([{ ...archived, archived: false }, beta.value])) })
  expect(screen.queryByRole('button', { name: /Alpha/ })).toBeNull()
  expect(api.manageProject).toHaveBeenCalledTimes(2)
  expect(api.selectDestination).not.toHaveBeenCalled()
})
it('requires a second confirmation for long project names and offers no undo afterward', async () => {
  const archived = { ...alpha.value, title: 'Alpha ' + 'Long project name '.repeat(12), archived: true, stopped: true }
  const { api, props, source } = harness({}, taskDirectory([archived, beta.value]))
  render(<Dashboard {...props} />)
  await screen.findByRole('button', { name: /Beta/ })
  fireEvent.click(screen.getByRole('button', { name: 'Deleted tasks' }))
  const row = (await screen.findByRole('button', { name: /Alpha/ })).closest('article')!
  fireEvent.click(within(row).getByRole('button', { name: 'Delete permanently' }))
  const confirm = within(row).getByRole<HTMLButtonElement>('button', { name: 'Confirm permanent deletion' })
  expect(api.manageProject).not.toHaveBeenCalled()
  expect(within(row).queryByRole('textbox')).toBeNull()
  expect(confirm.disabled).toBe(false)
  fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }))
  expect(api.manageProject).not.toHaveBeenCalled()
  fireEvent.click(within(row).getByRole('button', { name: 'Delete permanently' }))
  fireEvent.click(confirm)
  await waitFor(() => { expect(row.getAttribute('data-deleting')).toBe('true') })
  expect((JSON.parse(api.manageProject.mock.calls[0]![1]) as { action: unknown }).action).toEqual({ kind: 'purge' })
  act(() => { source.set(taskDirectory([beta.value])) })
  fireEvent.animationEnd(row)
  fireEvent(row, new Event('webkitAnimationEnd', { bubbles: true }))
  expect(screen.queryByRole('button', { name: /Alpha/ })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Undo deletion' })).toBeNull()
  await screen.findByText('Task permanently deleted', { exact: false })
})
it('retries permanent cleanup with the original request after its task records were erased', async () => {
  const archived = { ...alpha.value, archived: true, stopped: true }
  const manageProject = vi.fn<Parameters<typeof Dashboard>[0]['manageProject']>().mockResolvedValue(undefined)
    .mockRejectedValueOnce(new Error('Cleanup interrupted'))
  const { api, props, source } = harness({ manageProject }, taskDirectory([archived, beta.value]))
  render(<Dashboard {...props} />)
  await screen.findByRole('button', { name: /Beta/ })
  fireEvent.click(screen.getByRole('button', { name: 'Deleted tasks' }))
  const row = (await screen.findByRole('button', { name: /Alpha/ })).closest('article')!
  fireEvent.click(within(row).getByRole('button', { name: 'Delete permanently' }))
  fireEvent.click(within(row).getByRole('button', { name: 'Confirm permanent deletion' }))
  await screen.findByRole('alert')
  await waitFor(() => { expect(within(row).getByRole<HTMLButtonElement>('button', { name: 'Confirm permanent deletion' }).disabled).toBe(false) })
  act(() => { source.set(taskDirectory([beta.value])) })
  api.project.mockRejectedValue(new Error('Unknown project'))
  fireEvent.click(within(row).getByRole('button', { name: 'Confirm permanent deletion' }))
  await waitFor(() => { expect(row.getAttribute('data-deleting')).toBe('true') })
  expect(manageProject.mock.calls[1]).toEqual(manageProject.mock.calls[0])
  expect(api.project).toHaveBeenCalledTimes(1)
})

it('analyzes imported captures from materials and opens the resulting evidence', async () => {
  const asset = recordSchema.parse({ kind: 'asset', value: { id: 'capture', engagementId: 'Alpha', label: 'radio.pcapng',
    artifact: { sha256: 'b'.repeat(64), size: 24, mediaType: 'application/octet-stream' }, format: 'other', identity: 'measured' } })
  const { api, props } = harness({
    project: vi.fn(async () => ({ revision: 1, records: [alpha, asset] })),
    followActivity: async function* () { yield { type: 'snapshot', briefs: [], cursor: 0, view: { revision: 1, records: [alpha, asset] }, calls: [], usage: [] } },
    deviceDirectory: vi.fn(async () => ({ environments: [{ id: 'local', label: 'Windows', kind: 'local' }],
      inventory: { environmentId: 'local', checkedAt: 0, checks: [], devices: [] } })),
  })
  render(<Dashboard {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'Materials' }))
  await screen.findByRole('option', { name: 'Windows' })
  expect(api.observe).not.toHaveBeenCalled()
  expect(screen.getByRole('region', { name: en.materialsPreview })).toBeTruthy()
  expect(screen.queryByText('b'.repeat(64))).toBeNull()
  fireEvent.change(screen.getByLabelText('Capture protocol'), { target: { value: 'ble' } })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze capture' }))
  await waitFor(() =>{  expect(api.observe).toHaveBeenCalledOnce() })
  expect(JSON.parse(api.observe.mock.calls[0]![1])).toEqual({ provider: 'packet-capture', operation: 'summary',
    assetId: 'capture', environmentId: 'local', parameters: { protocol: 'ble' }, impact: 'observe' })
  expect((await screen.findByRole('button', { name: /^Authorization check/ })).textContent).toContain('A recorded observation')
  expect(api.createSession).not.toHaveBeenCalled()
})

it('opens the native workspace chat without requesting imported materials', async () => {
  const task = { ...alpha, value: { ...alpha.value, workspaceMaterials: { root: '/owned/source' } } }
  const workspaceAsset = recordSchema.parse({ kind: 'asset', value: { kind: 'workspace',
    id: 'workspace-target', engagementId: 'Alpha', root: '/owned/source', label: 'Source' } })
  const snapshot: WorkbenchView = { revision: 2, records: [task, workspaceAsset] }
  const { api, props } = harness({
    project: vi.fn(async () => snapshot),
    followActivity: async function* (_id: string, signal: AbortSignal) {
      yield { type: 'snapshot' as const, briefs: [], cursor: 0, view: snapshot, calls: [], usage: [] }
      if (!signal.aborted) await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
    },
  })
  render(<Dashboard {...props} />)
  fireEvent.click((await screen.findByText('Alpha')).closest('button')!)
  expect(await screen.findByText('/owned/source')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.dashboardMaterials }))
  expect(screen.getByRole('heading', { name: en.workspaceMaterials })).toBeTruthy()
  expect(screen.queryByText(en.dashboardNoMaterials)).toBeNull()
  expect(screen.getByText(en.workspaceBrowseHint)).toBeTruthy()
  fireEvent.click(await screen.findByRole('button', { name: en.workspaceOpenChat }))
  await waitFor(() => { expect(api.openChat).toHaveBeenCalledWith('s1') })
  expect(api.projectArtifact).not.toHaveBeenCalled()
})
