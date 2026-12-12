// @vitest-environment jsdom
/** User-owned analysis intake, submission retry and explicit environment choice. @module */
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { ToolPreferences as Preferences } from '@deepseek-ai/dsh-experimental-security-analysis/client'
import { preferenceOptions } from './preference-options.client.ts'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { AnalysisStart, type AnalysisStartProps } from '../src/client/AnalysisStart.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)
it('starts with the previous settings after failed checks while preserving the objective', async () => {
  const initial: Preferences = { toolIds: [], collectionIds: [], tags: [] }
  const pending = Promise.withResolvers<Preferences>()
  const preferences = vi.fn(async (_id: SessionId, input?: string) =>
    input && (JSON.parse(input) as Preferences).toolIds.length ? pending.promise : initial)
  const prepare = vi.fn(async () => {}), send = vi.fn(async () => {})
  render(<AnalysisStart t={makeTranslate(zh, commonZh)} disabled={false} taskContextMaxBytes={4096}
    environments={[{ id: 'host', label: 'Host', kind: 'local' }]} limits={{ bytes: 1024, entries: 10 }}
    prepare={prepare} send={send} continueInChat={() => {}} started={() => {}}
    toolPreferences={{ sessionId: SessionId('session'), toolPreferences: preferences,
      toolPreferenceOptions: async () => preferenceOptions }} />)
  fireEvent.change(screen.getByLabelText(zh.analysisRequest), { target: { value: 'Compare firmware and traffic' } })
  const options = screen.getByText(zh.analysisOptions).closest('details')!
  options.open = true
  const details = screen.getByText(zh.toolPreferenceTitle).closest('details')!
  details.open = true; fireEvent(details, new Event('toggle'))
  fireEvent.click(await screen.findByRole('checkbox', { name: 'IoT / 物联网' }))
  const start = screen.getByRole<HTMLButtonElement>('button', { name: zh.startAnalysis })
  expect(start.disabled).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: zh.toolPreferenceSave }))
  expect(start.disabled).toBe(true)
  fireEvent.click(start)
  expect(send).not.toHaveBeenCalled()
  await act(async () => { pending.reject(new Error('Save unavailable')); await pending.promise.catch(() => {}) })
  await screen.findByText(zh.toolPreferenceFailed, { exact: false })
  expect(start.disabled).toBe(false)
  expect(screen.getByLabelText<HTMLTextAreaElement>(zh.analysisRequest).value).toBe('Compare firmware and traffic')
  expect(preferences).toHaveBeenCalledTimes(2)
  fireEvent.click(start)
  await waitFor(() => { expect(send).toHaveBeenCalledWith('Compare firmware and traffic') })
  expect(prepare).toHaveBeenCalledOnce()
})
function setup(local = true) {
  const prepare = vi.fn<AnalysisStartProps['prepare']>(async () => {})
  const send = vi.fn(async (_objective: string) => {})
  const started = vi.fn()
  const continueInChat = vi.fn()
  render(<AnalysisStart t={makeTranslate(zh, commonZh)} disabled={false} taskContextMaxBytes={4096}
    environments={[{ id: 'container', label: 'Container', kind: 'docker' },
      ...(local ? [{ id: 'host', label: 'Host', kind: 'local' }] : [])]}
    limits={{ bytes: 1024, entries: 10 }} prepare={prepare} send={send} continueInChat={continueInChat} started={started} />)
  return { prepare, send, continueInChat, started }
}
it('saves the task and opens an editable objective without starting a model turn', async () => {
  const api = setup()
  fireEvent.change(screen.getByLabelText(zh.analysisRequest), { target: { value: 'Inspect with my chosen model' } })
  fireEvent.click(screen.getByRole('button', { name: zh.saveAnalysisAndChat }))
  await waitFor(() => { expect(api.continueInChat).toHaveBeenCalledWith('Inspect with my chosen model') })
  expect(api.prepare).toHaveBeenCalledOnce()
  expect(api.send).not.toHaveBeenCalled()
  expect(api.started).toHaveBeenCalledOnce()
})
it('stages selected material and uses the local environment without a task name or workspace form', async () => {
  const api = setup()
  fireEvent.click(screen.getByRole('button', { name: zh.pasteText }))
  fireEvent.change(screen.getByLabelText(zh.materialText), { target: { value: 'print(42)' } })
  fireEvent.click(screen.getByRole('button', { name: zh.addText }))
  await screen.findByText(zh.pastedMaterial, { exact: false })
  expect(api.prepare).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText(zh.analysisRequest), { target: { value: 'Explain this code' } })
  fireEvent.click(screen.getByRole('button', { name: zh.startAnalysis }))
  await waitFor(() => { expect(api.started).toHaveBeenCalledOnce() })
  expect(api.prepare.mock.calls[0]?.[0]).toMatchObject({ material: { kind: 'text', name: 'notes.txt', text: 'print(42)' },
    title: zh.pastedMaterial, objective: 'Explain this code', environmentId: 'host' })
  expect(api.send).toHaveBeenCalledWith('Explain this code')
})
it('retries failed submission without creating another task or importing material twice', async () => {
  const api = setup()
  api.send.mockRejectedValueOnce(new Error('Connection unavailable'))
  fireEvent.change(screen.getByLabelText(zh.analysisRequest), { target: { value: 'Analyze the supplied program' } })
  fireEvent.click(screen.getByRole('button', { name: zh.startAnalysis }))
  await screen.findByRole('alert')
  expect(api.started).not.toHaveBeenCalled()
  expect(screen.getByLabelText(zh.analysisRequest).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: zh.retryAnalysis }))
  await waitFor(() => { expect(api.started).toHaveBeenCalledOnce() })
  expect(api.prepare).toHaveBeenCalledOnce()
  expect(api.send).toHaveBeenCalledTimes(2)
})
it('opens the saved task in chat after a failed send without importing or sending again', async () => {
  const api = setup()
  api.send.mockRejectedValueOnce(new Error('Connection unavailable'))
  fireEvent.change(screen.getByLabelText(zh.analysisRequest), { target: { value: 'Inspect the saved materials' } })
  fireEvent.click(screen.getByRole('button', { name: zh.startAnalysis }))
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button', { name: zh.saveAnalysisAndChat }))
  await waitFor(() => { expect(api.started).toHaveBeenCalledOnce() })
  expect(api.continueInChat).toHaveBeenCalledWith('Inspect the saved materials')
  expect(api.prepare).toHaveBeenCalledOnce()
  expect(api.send).toHaveBeenCalledOnce()
})
it('lists every selected file and appends another batch before importing once', async () => {
  const api = setup()
  const input = screen.getByLabelText<HTMLInputElement>(zh.chooseFiles)
  expect(input.multiple).toBe(true)
  fireEvent.change(input, { target: { files: [new File(['one'], 'one.txt'), new File(['two'], 'two.txt')] } })
  await screen.findByText('two.txt')
  expect(screen.getByText('one.txt')).toBeDefined()
  fireEvent.change(screen.getByLabelText(zh.chooseFiles), { target: { files: [new File(['three'], 'three.txt')] } })
  await screen.findByText('three.txt')
  fireEvent.change(screen.getByLabelText(zh.analysisRequest), { target: { value: 'Compare all three files' } })
  fireEvent.click(screen.getByRole('button', { name: zh.startAnalysis }))
  await waitFor(() => { expect(api.started).toHaveBeenCalledOnce() })
  expect(api.prepare.mock.calls[0]?.[0].material).toEqual({ kind: 'files', directory: false, files: [
    { name: 'one.txt', base64: 'b25l' }, { name: 'two.txt', base64: 'dHdv' }, { name: 'three.txt', base64: 'dGhyZWU=' },
  ] })
})
it('applies the upload budget across batches and keeps the earlier selection on failure', async () => {
  setup()
  fireEvent.change(screen.getByLabelText(zh.chooseFiles), { target: { files: [new File(['a'.repeat(1023)], 'fits.txt')] } })
  await screen.findByText('fits.txt')
  fireEvent.change(screen.getByLabelText(zh.chooseFiles), { target: { files: [new File(['xx'], 'too-large.txt')] } })
  expect((await screen.findByRole('alert')).textContent).toBe(zh.materialTooLarge)
  expect(screen.getByText('fits.txt')).toBeDefined()
  expect(screen.queryByText('too-large.txt')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: zh.removeSelection }))
  expect(screen.queryByText('fits.txt')).toBeNull()
  expect(screen.getByLabelText(zh.chooseFolder)).toBeDefined()
})
it('requires an explicit nonlocal choice and never submits after an import failure', async () => {
  const api = setup(false)
  fireEvent.change(screen.getByLabelText(zh.analysisRequest), { target: { value: 'Inspect sample' } })
  expect(screen.getByRole('button', { name: zh.startAnalysis }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByText(zh.analysisOptions).closest('details')?.open).toBe(true)
  fireEvent.change(screen.getByLabelText(zh.environment), { target: { value: 'container' } })
  expect(screen.getByText(zh.runOn + ' Container')).toBeTruthy()
  expect(screen.queryByText(new RegExp(zh.additionalEnvironment))).toBeNull()
  api.prepare.mockRejectedValueOnce(new Error('Material exceeds limit'))
  fireEvent.click(screen.getByRole('button', { name: zh.startAnalysis }))
  await screen.findByRole('alert')
  expect(api.send).not.toHaveBeenCalled()
  expect(api.started).not.toHaveBeenCalled()
})

it('explains a missing service environment without offering an empty selector', () => {
  const prepare = vi.fn<AnalysisStartProps['prepare']>(async () => {})
  const send = vi.fn(async () => {})
  render(<AnalysisStart t={makeTranslate(zh, commonZh)} disabled={false} environments={[]} taskContextMaxBytes={4096}
    limits={{ bytes: 1024, entries: 10 }} prepare={prepare} send={send} continueInChat={() => {}} started={() => {}} />)
  expect(screen.getByRole('alert').textContent).toBe(zh.noAnalysisEnvironment)
  expect(screen.getByText(zh.analysisRecordHint)).toBeDefined()
  expect(screen.queryByRole('combobox', { name: zh.environment })).toBeNull()
  fireEvent.change(screen.getByLabelText(zh.analysisRequest), { target: { value: 'Analyze the APK' } })
  expect(screen.getByRole('button', { name: zh.startAnalysis }).hasAttribute('disabled')).toBe(true)
  expect(prepare).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

it('prefers a Docker environment for a declared HTTP target and adds the local base to the task resources', async () => {
  const api = setup()
  const targets = screen.getByText(zh.httpTargets).closest('details')!
  targets.open = true
  fireEvent.change(screen.getByLabelText(zh.httpOrigin), { target: { value: 'http://127.0.0.1:18082/' } })
  expect(screen.getByText(zh.runOn + ' Container')).toBeTruthy()
  expect(screen.getByText(zh.additionalEnvironment + ' Host')).toBeTruthy()
  fireEvent.change(screen.getByLabelText(zh.analysisRequest), { target: { value: 'Capture the flags' } })
  fireEvent.click(screen.getByRole('button', { name: zh.startAnalysis }))
  await waitFor(() => { expect(api.started).toHaveBeenCalledOnce() })
  expect(api.prepare.mock.calls[0]?.[0]).toMatchObject({ environmentId: 'container', environmentIds: ['container', 'host'] })
})

it('orders Docker defaults by the workspace resource selection', async () => {
  const prepare = vi.fn<AnalysisStartProps['prepare']>(async () => {})
  const send = vi.fn(async () => {})
  render(<AnalysisStart t={makeTranslate(zh, commonZh)} disabled={false} taskContextMaxBytes={4096}
    environments={[{ id: 'mining', label: 'Mining builds', kind: 'docker' }, { id: 'kali', label: 'Kali attack', kind: 'docker' },
      { id: 'host', label: 'Host', kind: 'local' }]} workspaceEnvironmentIds={['kali', 'host']}
    limits={{ bytes: 1024, entries: 10 }} prepare={prepare} send={send} continueInChat={() => {}} started={() => {}} />)
  const targets = screen.getByText(zh.httpTargets).closest('details')!
  targets.open = true
  fireEvent.change(screen.getByLabelText(zh.httpOrigin), { target: { value: 'http://127.0.0.1:18082/' } })
  fireEvent.change(screen.getByLabelText(zh.analysisRequest), { target: { value: 'Capture the flags' } })
  fireEvent.click(screen.getByRole('button', { name: zh.startAnalysis }))
  await waitFor(() => { expect(send).toHaveBeenCalledOnce() })
  expect(prepare.mock.calls[0]?.[0]).toMatchObject({ environmentId: 'kali', environmentIds: ['kali', 'host'] })
})
