// @vitest-environment jsdom
/** The mining form needs only a source directory and drafts the objective from optional leads. @module */
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { MINING_MODULE_SELECTION, MiningStart, draftMiningObjective } from '../src/client/MiningStart.tsx'
import { zh } from '../src/client/locales.ts'

const environments = [{ id: 'mining', label: 'Mining sanitizer builds', kind: 'docker', cwd: 'D:/repo' }, { id: 'local', label: 'Local', kind: 'local' }]
const actions = () => ({
  preflight: vi.fn<Parameters<typeof MiningStart>[0]['preflight']>(async input => ({
    version: 1, environmentId: input.environmentId, environmentRoot: 'D:/repo',
    source: { path: input.sourcePath, kind: 'directory', insideEnvironment: true },
    ...(input.fixReference ? { fixReference: { path: input.fixReference,
      kind: input.fixReference.endsWith('.diff') ? 'file' as const : 'directory' as const, insideEnvironment: true } } : {}),
    validationMode: input.fixReference?.endsWith('.diff') || !input.fixReference ? 'primary-only' : 'all-variants',
    broadEnvironmentRoot: false, requiresStaticOnlyConfirmation: false, requiresNoDifferentialConfirmation: false,
  })),
  prepare: vi.fn<Parameters<typeof MiningStart>[0]['prepare']>(async () => {}), send: vi.fn(async () => {}), continueInChat: vi.fn(), started: vi.fn(),
})

function mount(overrides: Partial<Parameters<typeof MiningStart>[0]> = {}) {
  const acts = actions()
  render(<MiningStart t={makeTranslate(zh, commonZh)} disabled={false}
    environments={overrides.environments ?? environments} limits={{ bytes: 1000, entries: 10 }} importRoots={['D:/project']}
    taskContextMaxBytes={4096} {...acts} {...overrides} />)
  return acts
}

afterEach(cleanup)

it('renders collapsed and starts with only the source directory field', () => {
  mount()
  const card = screen.getByText('挖掘任务（实验）').closest('details')!
  expect(card.open).toBe(false)
  fireEvent.click(screen.getByText('挖掘任务（实验）'))
  expect(card.open).toBe(true)
  expect(screen.getByLabelText(zh.miningSourcePath)).toBeDefined()
  expect(screen.getByText(zh.miningSourcePathHint)).toBeDefined()
  expect(screen.queryByRole('radio')).toBeNull()
})

it('starts expanded with defaultOpen and drafts the objective from the directory alone', async () => {
  const acts = mount({ defaultOpen: true })
  expect(screen.getByText('挖掘任务（实验）').closest('details')!.open).toBe(true)
  expect(screen.getByText(zh.miningNoTarget)).toBeDefined()
  fireEvent.change(screen.getByLabelText(zh.miningSourcePath), { target: { value: 'D:/cve/ndpi/vulnerable' } })
  const start = screen.getByRole<HTMLButtonElement>('button', { name: zh.miningStart })
  expect(start.disabled).toBe(false)
  expect(screen.queryByText(zh.miningNoTarget)).toBeNull()
  await act(async () => { fireEvent.click(start) })
  const input = acts.prepare.mock.calls[0]![0]
  // The objective carries the acceptance criterion and constraints; without a fix reference nothing claims that one is missing.
  expect(input.objective).toEqual([zh.miningObjectiveIntro, `${zh.miningObjectiveSource} D:/cve/ndpi/vulnerable`,
    zh.miningObjectivePlan, zh.miningObjectiveSuccess, zh.miningObjectiveConstraints].join('\n'))
  expect(input.moduleSelection).toEqual(MINING_MODULE_SELECTION)
  expect(input.mining).toEqual({ environmentId: 'mining', sourcePath: 'D:/cve/ndpi/vulnerable',
    confirmations: { staticOnly: false, noDifferential: false } })
  expect(acts.send).toHaveBeenCalledWith(input.objective)
})

it('names the optional fix reference in the objective without importing it', async () => {
  const acts = mount({ defaultOpen: true })
  fireEvent.change(screen.getByLabelText(zh.miningSourcePath), { target: { value: 'D:/cve/ndpi/vulnerable' } })
  fireEvent.click(screen.getByText(zh.miningExtrasTitle))
  fireEvent.change(screen.getByLabelText(zh.miningFixReference), { target: { value: 'D:/cve/ndpi/patch.diff' } })
  fireEvent.change(screen.getByLabelText(zh.miningScopeNote), { target: { value: '重点关注 L2TP 解析' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.miningStart })) })
  const input = acts.prepare.mock.calls[0]![0]
  expect(input.material).toEqual({ kind: 'path', path: 'D:/cve/ndpi/vulnerable' })
  expect(input.objective).toEqual([zh.miningObjectiveIntro, `${zh.miningObjectiveSource} D:/cve/ndpi/vulnerable`,
    `${zh.miningObjectiveFix} D:/cve/ndpi/patch.diff`, `${zh.miningObjectiveScope} 重点关注 L2TP 解析`,
    zh.miningObjectivePlan, zh.miningObjectiveSuccess, zh.miningObjectiveConstraints].join('\n'))
})

it('explains a missing mining environment instead of silently disabling start', async () => {
  mount({ defaultOpen: true, environments: [{ id: 'local', label: 'Local', kind: 'local' }] })
  expect((await screen.findByRole('alert')).textContent).toBe(zh.miningNoEnvironment)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: zh.miningStart }).disabled).toBe(true)
})

it('drafts a complete objective from every optional lead', () => {
  const t = makeTranslate(zh, commonZh)
  const objective = draftMiningObjective(t, { sourcePath: 'D:/src', fixReference: 'D:/fix',
    buildHint: 'cmake -DCMAKE_C_FLAGS=-fsanitize=address', scopeNote: 'note' })
  expect(objective.split('\n')).toEqual([zh.miningObjectiveIntro, `${zh.miningObjectiveSource} D:/src`,
    `${zh.miningObjectiveFix} D:/fix`, `${zh.miningObjectiveBuildHint} cmake -DCMAKE_C_FLAGS=-fsanitize=address`,
    `${zh.miningObjectiveScope} note`, zh.miningObjectivePlan, zh.miningObjectiveSuccess, zh.miningObjectiveConstraints])
})

it('states that the source is analyzed in place and names the container build constraint', () => {
  mount({ defaultOpen: true })
  expect(screen.getByText(zh.miningSourcePathHint)).toBeDefined()
  expect(screen.getByText(zh.miningMiningRootHint)).toBeDefined()
  expect(screen.queryByRole('button', { name: /上传|upload/iu })).toBeNull()
})

it('requires an explicit confirmation when Host preflight limits the task to static analysis', async () => {
  const acts = mount({ defaultOpen: true,
    preflight: vi.fn<Parameters<typeof MiningStart>[0]['preflight']>(async input => ({ version: 1,
      environmentId: input.environmentId, environmentRoot: 'D:/repo',
      source: { path: input.sourcePath, kind: 'directory' as const, insideEnvironment: false },
      validationMode: 'none' as const, suggestedEnvironmentRoot: 'D:/cve/libssh', broadEnvironmentRoot: false,
      requiresStaticOnlyConfirmation: true, requiresNoDifferentialConfirmation: false })) })
  fireEvent.change(screen.getByLabelText(zh.miningSourcePath), { target: { value: 'D:/cve/libssh/vulnerable' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.miningCheckPaths })) })
  expect(screen.getByText(zh.miningValidationStaticOnly)).toBeDefined()
  expect(screen.getByText(`${zh.miningSuggestedRoot} D:/cve/libssh`)).toBeDefined()
  const start = screen.getByRole<HTMLButtonElement>('button', { name: zh.miningStart })
  expect(start.disabled).toBe(true)
  fireEvent.click(screen.getByLabelText(zh.miningConfirmStaticOnly))
  expect(start.disabled).toBe(false)
  await act(async () => { fireEvent.click(start) })
  expect(acts.prepare).toHaveBeenCalledTimes(1)
})

it('uses the configured mining root by default and requires acknowledgement for an excluded fixed directory', async () => {
  const acts = mount({ defaultOpen: true, defaultSourcePath: 'D:/cve/libssh/vulnerable',
    preflight: vi.fn<Parameters<typeof MiningStart>[0]['preflight']>(async input => ({ version: 1, environmentId: input.environmentId,
      environmentRoot: 'D:/cve/libssh/vulnerable',
      source: { path: 'D:/cve/libssh/vulnerable', kind: 'directory' as const, insideEnvironment: true },
      fixReference: { path: 'D:/cve/libssh/fixed', kind: 'directory' as const, insideEnvironment: false },
      validationMode: 'primary-only' as const, suggestedEnvironmentRoot: 'D:/cve/libssh', broadEnvironmentRoot: true,
      requiresStaticOnlyConfirmation: false, requiresNoDifferentialConfirmation: true })) })
  expect(screen.getByLabelText<HTMLInputElement>(zh.miningSourcePath).value).toBe('D:/cve/libssh/vulnerable')
  fireEvent.click(screen.getByText(zh.miningExtrasTitle))
  fireEvent.change(screen.getByLabelText(zh.miningFixReference), { target: { value: 'D:/cve/libssh/fixed' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh.miningCheckPaths })) })
  expect(screen.getByText(zh.miningValidationPrimaryOnly)).toBeDefined()
  expect(screen.getByText(zh.miningBroadRoot)).toBeDefined()
  const start = screen.getByRole<HTMLButtonElement>('button', { name: zh.miningStart })
  expect(start.disabled).toBe(true)
  fireEvent.click(screen.getByLabelText(zh.miningConfirmNoDifferential))
  expect(start.disabled).toBe(false)
  await act(async () => { fireEvent.click(start) })
  expect(acts.prepare.mock.calls[0]?.[0].mining).toEqual({ environmentId: 'mining',
    sourcePath: 'D:/cve/libssh/vulnerable', fixReference: 'D:/cve/libssh/fixed',
    confirmations: { staticOnly: false, noDifferential: true } })
})

it('locks path edits during Host preflight and keeps a failed check retryable', async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<Parameters<typeof MiningStart>[0]['preflight']>>>()
  const preflight = vi.fn(() => pending.promise)
  mount({ defaultOpen: true, defaultSourcePath: 'D:/cve/libssh/vulnerable', preflight })
  const check = screen.getByRole<HTMLButtonElement>('button', { name: zh.miningCheckPaths })
  fireEvent.click(check)
  expect(screen.getByText(zh.miningCheckingPaths)).toBeDefined()
  expect(screen.getByLabelText<HTMLInputElement>(zh.miningSourcePath).disabled).toBe(true)
  await act(async () => { pending.reject(new Error('The selected path no longer exists')) })
  expect(screen.getByRole('alert').textContent).toContain('The selected path no longer exists')
  expect(screen.getByLabelText<HTMLInputElement>(zh.miningSourcePath).disabled).toBe(false)
  expect(check.disabled).toBe(false)
})
