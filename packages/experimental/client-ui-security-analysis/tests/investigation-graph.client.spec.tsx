// @vitest-environment jsdom
/** Keyboard-readable card details resolve evidence without exposing technical identifiers. @module */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as common } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { InvestigationGraph } from '../src/client/InvestigationGraph.tsx'
import { en } from '../src/client/locales.ts'
import { investigation } from '../src/client/investigation.ts'
import { cardSize, connector, investigationPositions } from '../src/client/investigation-layout.ts'
import { archiveCheckpointFixture, archiveJudgmentFixture, investigationFixture, inventoryFixture } from './investigation-fixture.client.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('keeps the checkpoint summary in the inspector when the closing brief is only a heading', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  render(<InvestigationGraph renderFactorySlot={() => null} view={archiveCheckpointFixture()} project="project"
    t={makeTranslate(en, common)} projectArtifact={vi.fn()} openChild={vi.fn()} openPlans={vi.fn()}
    activity={{ calls: [], usage: [], connected: true, error: '', retry: vi.fn(), briefs: [
      { projectId: 'project', checkpointId: 'directory', updatedAt: 3, text: '## Closing notes', next: '' },
    ] }} />)
  fireEvent.click(screen.getByRole('button', { name: /Read archive directory/u }))
  const detail = within(screen.getByRole('complementary'))
  expect(detail.getByText('The directory lists an appendix.')).toBeTruthy()
  expect(detail.getByText('## Closing notes')).toBeTruthy()
  fireEvent.click(detail.getByText('Saved observations'))
  expect(detail.getByText('The four pages have not been read.')).toBeTruthy()
})

it('follows replacements, dependencies and evidence while keeping past dispositions visible', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const read = vi.fn(async () => JSON.stringify({ text: 'Archive entry details', truncated: false }))
  render(<InvestigationGraph renderFactorySlot={() => null} view={archiveJudgmentFixture()} project="project"
    t={makeTranslate(en, common)} projectArtifact={read} openChild={vi.fn()} openPlans={vi.fn()}
    activity={{ calls: [], usage: [], briefs: [], connected: true, error: '', retry: vi.fn() }} />)
  fireEvent.click(screen.getByRole('button', { name: /Superseded.*appendix is missing/u }))
  const detail = within(screen.getByRole('complementary'))
  fireEvent.click(detail.getByRole('button', { name: /Replaced by.*Current judgment/u }))
  expect(detail.getByText('Analyst comparison')).toBeTruthy()
  expect(detail.getByText('Look for the exact entry name.')).toBeTruthy()
  expect(detail.getByText('The listing contains appendix.txt.')).toBeTruthy()
  expect(detail.getByText('Supports this judgment')).toBeTruthy()
  expect(detail.getAllByRole('button', { name: /Replaces.*Superseded/u })).toHaveLength(1)
  fireEvent.click(detail.getByText('Saved observations'))
  expect(detail.getByText('Unverified at the time')).toBeTruthy()
  fireEvent.click(detail.getByText('Original result #18'))
  expect(detail.getByText('archive-session / archive-directory-reader')).toBeTruthy()
  fireEvent.click(detail.getByRole('button', { name: /Basis.*Directory listing/u }))
  await detail.findByText('Archive entry details')
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'attention' } })
  fireEvent.click(screen.getByRole('button', { name: /review needed.*archive is complete/u }))
  fireEvent.click(detail.getByRole('button', { name: /Depends on.*Withdrawn/u }))
  expect(detail.getByText('Reason for withdrawal')).toBeTruthy()
  expect(detail.getByText('Only the directory was read.')).toBeTruthy()
  expect(detail.getByRole('button', { name: /Relied on by.*review needed/u })).toBeTruthy()
})

it('links the cited direction version and keeps the original excerpt when that direction changes', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const view = archiveJudgmentFixture()
  const graph = () => <InvestigationGraph renderFactorySlot={() => null} view={{ ...view }} project="project"
    t={makeTranslate(en, common)} projectArtifact={vi.fn()} openChild={vi.fn()} openPlans={vi.fn()}
    activity={{ calls: [], usage: [], briefs: [], connected: true, error: '', retry: vi.fn() }} />
  const panel = render(graph())
  fireEvent.click(screen.getByRole('button', { name: /Progress at the time.*Read archive directory/u }))
  const detail = within(screen.getByRole('complementary'))
  expect(detail.getByText(en.judgmentStageHint)).toBeTruthy()
  fireEvent.click(detail.getByRole('button', { name: /Current judgment.*directory lists/u }))
  expect(detail.getByRole('button', { name: /Read archive directory/u })).toBeTruthy()
  const checkpoint = view.records.find(item => item.kind === 'checkpoint')!.value
  checkpoint.updatedAt++
  checkpoint.observations = []
  panel.rerender(graph())
  expect(detail.queryByRole('button', { name: /Read archive directory/u })).toBeNull()
  expect(detail.getByText(/Cites an earlier direction/u)).toBeTruthy()
  fireEvent.click(detail.getByText('Saved observations'))
  expect(detail.getByText('The four pages have not been read.')).toBeTruthy()
})

it('keeps adjacent stages clear of every wrapped column', () => {
  const checks = Array.from({ length: 10 }, (_, index) => `check:${index}`)
  const validation = Array.from({ length: 5 }, (_, index) => `validation:${index}`)
  const graph = investigation(investigationFixture())
  const template = graph.cards.find(card => card.record.kind === 'check')!
  const placed = investigationPositions([
    ...graph.cards.filter(card => card.record.kind === 'asset' || card.record.kind === 'finding'),
    ...checks.map(id => ({ ...template, id })),
    ...validation.map(id => ({ ...template, id, stage: 'validation' as const })),
  ], [])
  const points = checks.map(id => placed.get(id)!)
  expect(new Set(points.map(point => point.x)).size).toBe(2)
  expect(points[0]!.y + points[4]!.y).toBe(0)
  expect(Math.max(...points.map(point => point.y)) - Math.min(...points.map(point => point.y))).toBeLessThan(600)
  expect(placed.get('asset:input')).toEqual({ x: 0, y: 0 })
  const stageStride = placed.get('check:0')!.x - placed.get('asset:input')!.x
  expect(stageStride).toBeGreaterThan(cardSize.width)
  expect(placed.get('validation:0')!.x - placed.get('check:9')!.x).toBe(stageStride)
  expect(placed.get('finding:finding')!.x - placed.get('validation:4')!.x).toBe(stageStride)
})

it('places the cited predecessor first and routes same-column links between the facing sides', () => {
  const graph = investigation(investigationFixture())
  const placed = investigationPositions(graph.cards.reverse(), graph.edges)
  const first = placed.get('checkpoint:first')!
  const last = placed.get('checkpoint:second')!
  expect(first.y).toBeLessThan(last.y)
  expect(connector(first, last)).toEqual({ type: 'straight', sourceHandle: 'bottom', targetHandle: 'top' })
  expect(connector(placed.get('asset:input')!, last).type).toBe('corridor')
})

it('filters directions by active calls even after a later direction has been saved', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const view = investigationFixture()
  const graph = (running: 0 | 1) => <InvestigationGraph renderFactorySlot={() => null} view={view} project="project"
    t={makeTranslate(en, common)} projectArtifact={vi.fn()} openChild={vi.fn()} openPlans={vi.fn()}
    activity={{ calls: [], briefs: [], connected: true, error: '', retry: vi.fn(), usage: [
      { checkpointId: 'first', tool: 'source', verified: true, total: 1, running,
        completed: 1 - running, failed: 0, cancelled: 0, unknown: 0, incomplete: 0 },
    ] }} />
  const panel = render(graph(1))
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'running' } })
  expect(screen.getByRole('button', { name: /Running.*Locate entry point/u })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Inspect authorization/u })).toBeNull()
  expect(screen.getByText('Inspect authorization')).toBeTruthy()
  panel.rerender(graph(0))
  expect(screen.getByText(en.graphNoMatches)).toBeTruthy()
  expect(screen.queryByText(en.running, { selector: 'span' })).toBeNull()
})

it('opens a finding, its basis check and the original observation in three selections without changing the project', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const read = vi.fn(async () => JSON.stringify({ text: 'invoice.owner is never compared', truncated: true }))
  const view = investigationFixture()
  render(<InvestigationGraph renderFactorySlot={() => null} view={view} project="project" t={makeTranslate(en, common)} projectArtifact={read}
    activity={{ calls: [], usage: [], briefs: [], connected: true, error: '', retry: vi.fn() }} openChild={vi.fn()} openPlans={vi.fn()} />)
  expect(read).not.toHaveBeenCalled()
  const finding = screen.getAllByRole('button').find(button => button.textContent?.includes('Missing ownership check'))!
  fireEvent.click(finding)
  const detail = screen.getByRole('complementary', { name: 'Investigation details' })
  expect(detail.textContent).toContain('Runtime reachability unverified')
  expect(detail.textContent).toContain('Related record unavailable')
  fireEvent.click(within(detail).getByRole('button', { name: /Read handler/ }))
  await within(detail).findByRole('heading', { name: 'Read handler' })
  fireEvent.click(within(detail).getByRole('button', { name: /Handler source/ }))
  await screen.findByText('invoice.owner is never compared')
  expect(read).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledWith('project', 'a'.repeat(64))
  expect(within(detail).getByText('Static observation', { exact: false })).toBeTruthy()
  expect(within(detail).getByText('Technical details').closest('details')?.open).toBe(false)
})

it('retains a selected folded observation through view updates and discards a late preview after switching', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const pending = Promise.withResolvers<string>()
  const props = { view: investigationFixture(), project: 'project', t: makeTranslate(en, common), projectArtifact: vi.fn(() => pending.promise),
    activity: { calls: [], usage: [], briefs: [], connected: true, error: '', retry: vi.fn() }, openChild: vi.fn(), openPlans: vi.fn() }
  const mounted = render(<InvestigationGraph renderFactorySlot={() => null} {...props} />)
  fireEvent.click(screen.getAllByRole('button').find(button => button.textContent?.includes('Missing ownership check'))!)
  fireEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: /Partial response/ }))
  mounted.rerender(<InvestigationGraph renderFactorySlot={() => null} {...props} view={{ ...props.view, revision: 6 }} />)
  const detail = screen.getByRole('complementary')
  expect(within(detail).getByRole('heading', { name: 'Partial response' })).toBeTruthy()
  pending.resolve(JSON.stringify({ text: 'Late old preview', truncated: false }))
  await Promise.resolve()
  expect(within(detail).queryByText('Late old preview')).toBeNull()
})

it('keeps an explicitly focused card visible and explains a binary preview', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  render(<InvestigationGraph renderFactorySlot={() => null} view={investigationFixture()} project="project" t={makeTranslate(en, common)}
    projectArtifact={async () => JSON.stringify({ text: '', truncated: false, binary: true })}
    activity={{ calls: [], usage: [], briefs: [], connected: true, error: '', retry: vi.fn() }} openChild={vi.fn()} openPlans={vi.fn()} />)
  const check = screen.getAllByRole('button').find(button => button.textContent?.includes('Read handler'))!
  fireEvent.click(check)
  const detail = screen.getByRole('complementary')
  fireEvent.click(within(detail).getByRole('button', { name: /Handler source/ }))
  await screen.findByText(en.graphBinary)
  fireEvent.click(within(detail).getByRole('button', { name: en.graphFocus }))
  expect(screen.getByRole('button', { name: /Assessment .*Read handler/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /Material.*Invoice service/ })).toBeTruthy()
  fireEvent.keyDown(detail, { key: 'Escape' })
  expect(screen.queryByRole('complementary')).toBeNull()
})

it('opens the original evidence for each historical statement without suggesting item acceptance', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  render(<InvestigationGraph renderFactorySlot={() => null} view={inventoryFixture(false)} project="project"
    t={makeTranslate(en, common)} projectArtifact={async () => JSON.stringify({ text: 'red and blue', truncated: false })}
    openChild={vi.fn()} openPlans={vi.fn()} activity={{ calls: [], usage: [], briefs: [], connected: true, error: '', retry: vi.fn() }} />)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Both colors appear' } })
  fireEvent.click(screen.getByRole('button', { name: /Task outcome.*Inventory/u }))
  const detail = within(screen.getByRole('complementary'))
  expect(detail.getByText('No item-level acceptance recorded')).toBeTruthy()
  expect(detail.getByRole('button', { name: /Direction at submission.*Final review/u })).toBeTruthy()
  expect(detail.getAllByRole('button', { name: /Catalog lines/u })).toHaveLength(2)
  const result = within(detail.getByRole('region', { name: 'Compare entries result' }))
  fireEvent.click(result.getByRole('button', { name: /Catalog lines/u }))
  await detail.findByText('red and blue')
})

it('navigates check progress, the previous direction and each accepted result', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  render(<InvestigationGraph renderFactorySlot={() => null} view={inventoryFixture(true)} project="project"
    t={makeTranslate(en, common)} projectArtifact={vi.fn()} openChild={vi.fn()} openPlans={vi.fn()}
    activity={{ calls: [], usage: [], briefs: [], connected: true, error: '', retry: vi.fn() }} />)
  fireEvent.click(screen.getByRole('button', { name: /Task outcome.*Inventory/u }))
  const detail = within(screen.getByRole('complementary'))
  const result = within(detail.getByRole('region', { name: 'Compare entries result' }))
  expect(detail.queryByText(en.graphNoChecklist)).toBeNull()
  fireEvent.click(result.getByRole('button', { name: /Accepted.*Compare entries/u }))
  expect(detail.getByText('Current entries')).toBeTruthy()
  fireEvent.click(detail.getByRole('button', { name: /Saved progress.*Final review/u }))
  expect(detail.getByRole('button', { name: /Progress for.*Compare entries/u })).toBeTruthy()
  fireEvent.click(detail.getByRole('button', { name: /Previous direction.*First review/u }))
  expect(detail.getByRole('heading', { name: 'First review' })).toBeTruthy()
})

it('surfaces a blocker, changed assumption and next action before acceptance', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const view = inventoryFixture(true)
  delete view.records.find(row => row.kind === 'engagement')!.value.completion
  const checks = view.records.filter(row => row.kind === 'check')
  for (const { value } of checks) {
    value.status = 'planned'
    value.evidenceIds = []
    value.rationale = ''
    delete value.coverage
  }
  const check = checks[0]!.value
  check.progress = { summary: 'Only part of the catalog loaded', blocked: true, next: 'Request a complete copy',
    reassessment: 'The final page may be missing' }
  render(<InvestigationGraph renderFactorySlot={() => null} view={view} project="project"
    t={makeTranslate(en, common)} projectArtifact={vi.fn()} openChild={vi.fn()} openPlans={vi.fn()}
    activity={{ calls: [], usage: [], briefs: [], connected: true, error: '', retry: vi.fn() }} />)
  expect(screen.getByRole('button', { name: /Waiting for prerequisites.*Compare entries/u })).toBeTruthy()
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'attention' } })
  fireEvent.click(screen.getByRole('button', { name: /Blocked.*Count entries/u }))
  const detail = within(screen.getByRole('complementary'))
  expect(detail.getByText('Only part of the catalog loaded')).toBeTruthy()
  expect(detail.getByText('Request a complete copy')).toBeTruthy()
  expect(detail.getByText('The final page may be missing')).toBeTruthy()
})
