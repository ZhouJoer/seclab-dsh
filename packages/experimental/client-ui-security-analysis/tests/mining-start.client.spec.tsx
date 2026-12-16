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

it('warns when the target sits outside the mining environment working directory without blocking start', async () => {
  const acts = mount({ defaultOpen: true })
  fireEvent.change(screen.getByLabelText(zh.miningSourcePath), { target: { value: 'D:/cve/libssh/vulnerable' } })
  expect(screen.getByRole('alert').textContent).toBe(`${zh.miningOutsideRoot} D:/repo`)
  const start = screen.getByRole<HTMLButtonElement>('button', { name: zh.miningStart })
  expect(start.disabled).toBe(false)
  await act(async () => { fireEvent.click(start) })
  expect(acts.prepare).toHaveBeenCalledTimes(1)
})
