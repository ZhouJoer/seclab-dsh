// @vitest-environment jsdom
import { deviceActions } from './device-fixture.client.ts'
/** Installation discovery does not require a selected project. @module */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { ToolDefinition, ToolboxDirectory, ToolboxAdapter } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { Toolbox, type ToolboxActions, type ToolboxInitialContext } from '../src/client/Toolbox.tsx'
import { zh } from '../src/client/locales.ts'
import { builtinToolPack } from '../../security-analysis/src/builtin-tools.ts'
afterEach(cleanup)

const environments: ToolboxDirectory['environments'] = [
  { id: 'host', kind: 'local', label: 'Workstation', management: 'local', platform: 'win32' },
  { id: 'box', kind: 'docker', label: 'Lab', management: 'external-container', platform: 'linux', actions: ['inspect'] },
  { id: 'managed', kind: 'docker', label: 'Offline', management: 'managed-container', platform: 'linux', actions: ['inspect', 'start', 'stop'] },
]
const tools: ToolDefinition[] = [
  { ...builtinToolPack.tools[0]!, id: 'reader', label: 'Reader', platforms: ['win32', 'darwin'], category: 'utility', invocation: 'shell' },
  { ...builtinToolPack.tools[0]!, id: 'viewer', label: 'Viewer', platforms: ['linux'], category: 'utility', invocation: 'shell' },
]
function directory(id = 'host'): ToolboxDirectory {
  return { environments, inventory: {
    environmentId: id, kind: id === 'host' ? 'local' : 'docker', runtime: 'unchecked', detail: '', checkedAt: 0,
    workdir: id === 'host' ? 'D:/work' : '/work', ...(id === 'box' ? { containerId: 'external-lab' } : {}),
    tools: tools.map(tool => ({ id: tool.id, category: tool.category, invocation: tool.invocation,
      status: 'not-checked', command: '', version: '', location: '', source: 'PATH', detail: '', installUrl: '' })),
  } }
}
function renderDirectory(overrides: Partial<ToolboxActions & ToolboxInitialContext> = {}) {
  const toolboxInventory = vi.fn(async (id?: string) => directory(id))
  render(<Toolbox {...deviceActions} toolboxDirectory={async id => directory(id)} toolboxInventory={toolboxInventory}
    scriptCatalog={async () => []} t={makeTranslate(zh, commonZh)}
    toolCatalog={async () => ({ editable: false, revision: '', tools, packs: [], collections: [] })}
    previewToolPack={vi.fn()} importToolPack={vi.fn()} exportToolPack={vi.fn()}
    toolboxConfiguration={async () => ({ editable: true, revision: '', tools: [] })}
    configureTool={vi.fn()} toolboxFiles={vi.fn()} {...overrides} />)
  return toolboxInventory
}

it('opens the requested source-review environment and domain without an extra selection', async () => {
  const read = vi.fn<ToolboxActions['toolboxDirectory']>(async id => directory(id))
  renderDirectory({ initialEnvironmentId: 'box', initialDomain: 'mining', toolboxDirectory: read,
    toolCatalog: async () => ({ editable: false, revision: '', tools: [
      { ...tools[0]!, tags: ['general'] }, { ...tools[1]!, tags: ['mining'] },
    ], packs: [], collections: [] }) })
  expect(await screen.findByText('external-lab')).toBeDefined()
  expect(read).toHaveBeenCalledExactlyOnceWith('box')
  expect(screen.getByRole('button', { name: zh.toolDomainMining }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('Viewer · 未检查')).toBeDefined()
  expect(screen.queryByText('Reader · 当前平台不支持')).toBeNull()
})

it('distinguishes an idle managed container from an external container that the operator must start', async () => {
  const read = vi.fn<ToolboxActions['toolboxDirectory']>(async (id) => {
    const value = directory(id)
    return { ...value, inventory: { ...value.inventory, runtime: 'stopped' } }
  })
  renderDirectory({ initialEnvironmentId: 'managed', toolboxDirectory: read })
  expect(await screen.findByText(zh.toolRuntimeManagedStopped)).toBeDefined()
  fireEvent.change(screen.getByLabelText(zh.toolEnvironment), { target: { value: 'box' } })
  expect(await screen.findByText(zh.toolRuntimeExternalStopped)).toBeDefined()
})

it('withholds previous environment actions until both directory and settings load, including after a failed switch', async () => {
  const pending = Promise.withResolvers<ToolboxDirectory>()
  const read = vi.fn<ToolboxActions['toolboxDirectory']>(async id => directory(id))
    .mockResolvedValueOnce(directory()).mockReturnValueOnce(pending.promise)
  const probe = renderDirectory({ toolboxDirectory: read, toolboxEnvironment: vi.fn(), installationActions: {
    pickInstallationDirectory: vi.fn(), listInstallationDirectory: vi.fn(),
  } })
  await screen.findByText('D:/work')
  const selector = screen.getByLabelText(zh.toolEnvironment)
  expect(screen.getByDisplayValue('Workstation · 本机 · Windows')).toBe(selector)
  expect(screen.queryByRole('button', { name: zh.installationManage })).toBeNull()
  expect(screen.getByRole('button', { name: zh.toolAddInstallation })).toBeDefined()
  fireEvent.change(selector, { target: { value: 'box' } })
  expect(screen.getByRole('status').textContent).toBe(zh.toolDirectoryBusy)
  expect(screen.queryByText('D:/work')).toBeNull()
  expect(screen.queryByRole('button', { name: zh.installationManage })).toBeNull()
  pending.reject(new Error('Directory unavailable'))
  expect((await screen.findByRole('alert')).textContent).toContain(zh.toolDirectoryFailed)
  expect(screen.getByDisplayValue('Lab · 外部容器 · Linux')).toBe(selector)
  for (const name of [zh.toolAddInstallation, zh.toolCheckFiltered, zh.installationManage, zh.toolStartEnvironment])
    expect(screen.queryByRole('button', { name })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: zh.toolDirectoryRetry }))
  await screen.findByText('external-lab')
  expect(screen.getByText('box')).toBeDefined()
  expect(screen.getByText('/work')).toBeDefined()
  expect(read).toHaveBeenLastCalledWith('box')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByRole('button', { name: zh.toolStartEnvironment })).toBeNull()
  expect(probe).not.toHaveBeenCalled()
})

it('checks compatible tools in one container inventory and reloads settings once for the batch', async () => {
  const probe = vi.fn<ToolboxActions['toolboxInventory']>(async id => directory(id))
  const settings = vi.fn(async () => ({ editable: false, revision: '', tools: [] }))
  renderDirectory({ toolboxInventory: probe, toolboxConfiguration: settings,
    toolCatalog: async () => ({ editable: false, revision: '', tools: tools.map(tool => ({ ...tool, platforms: [] })),
      packs: [], collections: [] }) })
  await screen.findByText('D:/work')
  fireEvent.change(screen.getByLabelText(zh.toolEnvironment), { target: { value: 'box' } })
  await screen.findByText('external-lab')
  settings.mockClear()
  fireEvent.click(screen.getByRole('button', { name: zh.toolCheckFiltered }))
  await waitFor(() => { expect(settings).toHaveBeenCalledExactlyOnceWith('box') })
  expect(probe).toHaveBeenCalledExactlyOnceWith('box', ['reader', 'viewer'])
})

it('keeps other platforms visible while inspecting only compatible entries on the selected host or container', async () => {
  const probe = renderDirectory()
  const viewer = (await screen.findByText('Viewer · 当前平台不支持')).closest('article')!
  expect(within(viewer).getByText('支持的平台 · Linux')).toBeDefined()
  const blocked = within(viewer).getByRole('button', { name: zh.toolCheckSelection })
  expect(blocked.hasAttribute('disabled')).toBe(true)
  fireEvent.click(blocked)
  fireEvent.change(screen.getByLabelText(zh.toolPurposeSearch), { target: { value: 'Viewer' } })
  const batch = screen.getByRole('button', { name: zh.toolCheckFiltered })
  expect(batch.hasAttribute('disabled')).toBe(true)
  fireEvent.change(screen.getByLabelText(zh.toolPurposeSearch), { target: { value: '' } })
  fireEvent.click(batch)
  await waitFor(() => { expect(batch.hasAttribute('disabled')).toBe(false) })
  fireEvent.change(screen.getByLabelText(zh.toolEnvironment), { target: { value: 'box' } })
  await screen.findByText('Reader · 当前平台不支持')
  expect(screen.getByText('支持的平台 · Windows, macOS')).toBeDefined()
  const next = screen.getByRole('button', { name: zh.toolCheckFiltered })
  fireEvent.click(next)
  await waitFor(() => { expect(next.hasAttribute('disabled')).toBe(false) })
  expect(probe.mock.calls).toEqual([['host', ['reader']], ['box', ['viewer']]])
})

it('reloads adapter health after lifecycle changes and retries a failed read without repeating the action', async () => {
  const adapter: ToolboxAdapter = { id: 'viewer', toolName: 'viewer-adapter', operations: [], dependencies: [], bindingSource: 'deployment', status: 'ready' }
  const read = vi.fn<ToolboxActions['toolboxConfiguration']>(async () => ({ editable: false, revision: '', tools: [], adapters: [{ ...adapter, status: 'unchecked' }] }))
    .mockResolvedValueOnce({ editable: false, revision: '', tools: [], adapters: [adapter] })
  const change = vi.fn<NonNullable<ToolboxActions['toolboxEnvironment']>>(async () => directory('managed'))
  const probe = renderDirectory({ toolboxDirectory: async () => directory('managed'), toolboxEnvironment: change, toolboxConfiguration: read })
  await screen.findByText(zh.toolAdapterReady)
  fireEvent.click(screen.getByRole('button', { name: zh.toolStopEnvironment }))
  await screen.findByText(zh.toolAdapterUnchecked)
  expect(screen.queryByText(zh.toolAdapterReady)).toBeNull()
  read.mockRejectedValueOnce(new Error('Read failed'))
  fireEvent.click(screen.getByRole('button', { name: zh.toolStartEnvironment }))
  await screen.findByText(zh.toolDirectoryFailed)
  expect(screen.queryByText(zh.toolAdapterUnchecked)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: zh.toolDirectoryRetry }))
  await screen.findByText(zh.toolAdapterUnchecked)
  expect(change.mock.calls).toEqual([['managed', 'stop'], ['managed', 'start']])
  expect(probe).not.toHaveBeenCalled()
})

it.each([
  ['unconfigured', zh.toolAdapterUnconfigured], ['unchecked', zh.toolAdapterUnchecked],
  ['unavailable', zh.toolAdapterUnavailable], ['ready', zh.toolAdapterReady],
] as const)('separates installed status from the adapter state %s in read-only settings', async (status, label) => {
  const adapter: ToolboxAdapter = { id: 'r2ghidra', toolName: 'security_r2ghidra', operations: ['decompile'],
    installationId: 'radare2', dependencies: ['radare2'], bindingSource: 'deployment', status,
    ...(status === 'unconfigured' ? {} : { environmentId: 'box' }) }
  const data: ToolboxDirectory = { environments: [{ id: 'local', label: 'Local', kind: 'local' }], inventory: {
    environmentId: 'local', kind: 'local', runtime: 'ready', detail: '', checkedAt: 1, workdir: '/workspace', tools: [
      { id: 'r2ghidra', category: 'reverse', invocation: 'plugin', status: 'available', command: '/opt/r2',
        version: '1', location: '', source: 'Host', detail: '', installUrl: '' },
    ],
  } }
  render(<Toolbox {...deviceActions} toolboxDirectory={async () => data} toolboxInventory={async () => data}
    scriptCatalog={async () => []} t={makeTranslate(zh, commonZh)}
    toolCatalog={async () => ({ editable: false, revision: '', tools: [], packs: [], collections: [] })}
    previewToolPack={vi.fn()} importToolPack={vi.fn()} exportToolPack={vi.fn()}
    toolboxConfiguration={async () => ({ editable: false, revision: '', tools: [], adapters: [adapter] })}
    configureTool={vi.fn()} toolboxFiles={vi.fn()} />)
  expect(await screen.findByText('r2ghidra · 可用')).toBeDefined()
  expect(screen.getByText('security_r2ghidra').parentElement?.textContent).toContain(label)
  expect(screen.getByText(/支持操作/).textContent).toContain('decompile')
  expect(screen.getByText(/共用安装与默认环境/).textContent).toContain('radare2')
  expect(screen.queryByText(zh.toolViaShell)).toBeNull()
  expect(screen.queryByRole('button', { name: zh.toolConfigure })).toBeNull()
})
it('browses overlapping domains without probing or changing session preferences', async () => {
  const data: ToolboxDirectory = { environments: [{ id: 'local', label: 'Local', kind: 'local' }], inventory: {
    environmentId: 'local', kind: 'local', runtime: 'unchecked', detail: '', checkedAt: 0, workdir: '/workspace',
    tools: builtinToolPack.tools.map(tool => ({ id: tool.id, category: tool.category, invocation: tool.invocation,
      status: 'not-checked', command: '', version: '', location: '', source: 'PATH', detail: '', installUrl: '' })),
  } }
  const probe = vi.fn(async () => data)
  render(<Toolbox {...deviceActions} toolboxDirectory={async () => data} toolboxInventory={probe}
    scriptCatalog={async () => []} t={makeTranslate(zh, commonZh)}
    toolCatalog={async () => ({ editable: false, revision: '', tools: builtinToolPack.tools, packs: [builtinToolPack], collections: builtinToolPack.collections })}
    previewToolPack={async () => { throw new Error('Unused') }} importToolPack={async () => { throw new Error('Unused') }} exportToolPack={async () => ''}
    toolboxConfiguration={async () => ({ editable: false, revision: '', tools: [] })}
    configureTool={async () => { throw new Error('Unused') }} toolboxFiles={async () => { throw new Error('Unused') }} />)
  await screen.findByText('tshark · 未检查')
  fireEvent.click(screen.getByRole('button', { name: 'IoT' }))
  expect(screen.getByText('tshark · 未检查')).toBeDefined()
  expect(screen.getByText('radare2 · 未检查')).toBeDefined()
  expect(screen.queryByText('nuclei · 未检查')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Web 工具' }))
  expect(screen.getByText('curl · 未检查')).toBeDefined()
  expect(screen.queryByText('radare2 · 未检查')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '逆向' }))
  expect(screen.getByText('radare2 · 未检查')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: '通用工具' }))
  expect(screen.getByText('python · 未检查')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: '全部' }))
  fireEvent.change(screen.getByLabelText(zh.toolPurposeSearch), { target: { value: 'unregistered-purpose' } })
  expect(screen.getByText(zh.toolNoMatches)).toBeDefined()
  expect(probe).not.toHaveBeenCalled()
})
it('shows installed tools, missing dependencies and manual installation references', async () => {
  const data: ToolboxDirectory = { environments: [{ id: 'local', label: 'Local', kind: 'local' }], inventory: {
    environmentId: 'local', kind: 'local', runtime: 'ready', detail: '', checkedAt: 0, workdir: '/workspace', tools: [
      { id: 'r2ghidra', category: 'reverse', status: 'available', command: 'radare2', version: '6.2', location: '/plugins/core', source: 'PATH',
        detail: '', dependency: 'radare2', invocation: 'plugin', installUrl: 'https://github.com/radareorg/r2ghidra' },
      { id: 'r2pipe', category: 'reverse', status: 'missing', command: 'python', version: '', location: '', source: 'PATH', detail: '',
        dependency: 'python', invocation: 'python', installUrl: 'https://github.com/radareorg/radare2-r2pipe' },
    ],
  } }
  const toolboxInventory = vi.fn(async () => data)
  render(<Toolbox {...deviceActions} toolboxInventory={toolboxInventory} toolboxDirectory={async () => data}
    scriptCatalog={async () => []}
    toolCatalog={async () => ({ editable: false, revision: '', tools: [], packs: [], collections: [] })}
    previewToolPack={async () => { throw new Error('Unused') }} importToolPack={async () => { throw new Error('Unused') }} exportToolPack={async () => ''}
    toolboxConfiguration={async () => ({ editable: false, revision: '', tools: [] })}
    configureTool={async () => { throw new Error('Not configured in this fixture') }}
    toolboxFiles={async () => { throw new Error('Not configured in this fixture') }} t={makeTranslate(zh, commonZh)} />)
  expect(await screen.findByText('r2ghidra · 可用')).toBeTruthy()
  expect(screen.getByText('r2pipe · 未找到')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: zh.toolDomainReverse }))
  expect(screen.getByText('r2pipe · 未找到')).toBeTruthy()
  expect(screen.getAllByRole('link', { name: '手动安装说明' })).toHaveLength(2)
  await waitFor(() => { expect(screen.getByRole('button', { name: '刷新' }).hasAttribute('disabled')).toBe(false) })
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  expect(toolboxInventory).not.toHaveBeenCalled()
  await waitFor(() => { expect(screen.getByRole('button', { name: '检测筛选结果' }).hasAttribute('disabled')).toBe(false) })
  fireEvent.click(screen.getByRole('button', { name: '检测筛选结果' }))
  await waitFor(() => { expect(toolboxInventory).toHaveBeenCalledExactlyOnceWith('local', ['r2ghidra', 'r2pipe']) })
})
