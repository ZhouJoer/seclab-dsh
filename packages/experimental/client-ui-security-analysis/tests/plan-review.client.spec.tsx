// @vitest-environment jsdom
/** Plan approval and actual execution are distinct operator decisions and outcomes. @module */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as common } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { validationPlanSchema, recordSchema } from '@deepseek-ai/dsh-experimental-security-analysis/src/workbench/model.ts'
import { PlanReview } from '../src/client/PlanReview.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)
const plan = validationPlanSchema.parse({ id: 'plan', engagementId: 'project', checkId: 'check',
  hypothesis: '**Inspect the owned fixture**', expectedObservation: 'Recorded output', impact: 'Read only', cleanup: 'Remove container',
  durationMs: 1000, hash: 'a'.repeat(64), environmentHash: 'b'.repeat(64), status: 'approved',
  operation: { provider: 'offline', operation: 'python', environmentId: 'local', assetId: 'sample', parameters: {}, impact: 'observe' },
})
it('shows actual container execution and labels the summary without exposing technical details by default', () => {
  render(<PlanReview t={makeTranslate(zh, common)} plan={plan} view={{ revision: 1, records: [] }}
    environment="Local reverse analysis" busy={false} disabled={false}
    approve={vi.fn()} revoke={vi.fn()} execute={vi.fn()} preview={vi.fn()} />)
  expect(screen.getByText('Inspect the owned fixture').tagName).toBe('STRONG')
  expect(screen.getByText(zh.planOfflineRuntime)).toBeDefined()
  expect(screen.getByText(zh.planOfflineLimits)).toBeDefined()
  const details = screen.getByText(zh.planTechnicalDetails).closest('details')!
  expect(details.open).toBe(false)
  expect(details.contains(screen.getByText('a'.repeat(64)))).toBe(true)
  fireEvent.click(screen.getByText(zh.planTechnicalDetails))
  expect(details.open).toBe(true)
})
it('keeps approval visible while explaining a saved execution failure and its recovery', () => {
  const failure = recordSchema.parse({ kind: 'execution', value: { id: 'execution', engagementId: 'project', assetId: 'sample',
    planId: 'plan', status: 'failed', detail: 'FileNotFoundError: /tmp/E:/workspace/check.py' } })
  render(<PlanReview t={makeTranslate(zh, common)} plan={plan} view={{ revision: 2, records: [failure] }}
    environment="Local reverse analysis" busy={false} disabled={false}
    approve={vi.fn()} revoke={vi.fn()} execute={vi.fn()} preview={vi.fn()} />)
  expect(screen.getByText(zh.approved)).toBeDefined()
  expect(screen.getByRole('alert').textContent).toContain(zh.failed)
  expect(screen.getByRole('alert').textContent).toContain(zh.planOfflineMissingFile)
  expect(screen.getByText(zh.planExecutionDetails).closest('details')?.open).toBe(false)
})
it('shows native permissions, interpreter and working directory before approval', () => {
  const native = validationPlanSchema.parse({ ...plan, status: 'pending', operation: { ...plan.operation,
    provider: 'native', impact: 'target-write', parameters: { platform: 'win32', python: 'C:/Python/python.exe', version: '3.12.1', cwd: 'E:/analysis' } } })
  render(<PlanReview t={makeTranslate(zh, common)} plan={native} view={{ revision: 1, records: [] }}
    environment="Local reverse analysis" busy={false} disabled={false}
    approve={vi.fn()} revoke={vi.fn()} execute={vi.fn()} preview={vi.fn()} />)
  expect(screen.getByText(zh.planNativeRuntime)).toBeDefined()
  expect(screen.getByText(zh.planNativeLimits)).toBeDefined()
  expect(screen.getByText('E:/analysis')).toBeDefined()
  expect(screen.getByText('C:/Python/python.exe (3.12.1)')).toBeDefined()
  expect(screen.queryByText(zh.planOfflineLimits)).toBeNull()
})
it('offers approve and decline on a pending plan and never executes it before approval', () => {
  const approve = vi.fn(); const revoke = vi.fn(); const execute = vi.fn()
  const pending = validationPlanSchema.parse({ ...plan, status: 'pending', submittedAt: 1 })
  render(<PlanReview t={makeTranslate(zh, common)} plan={pending} view={{ revision: 1, records: [] }}
    environment="Local reverse analysis" busy={false} disabled={false}
    approve={approve} revoke={revoke} execute={execute} preview={vi.fn()} />)
  expect(screen.getByText(zh.pending)).toBeDefined()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: zh.approve }).disabled).toBe(false)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: zh.decline }).disabled).toBe(false)
  expect(screen.queryByRole('button', { name: zh.revoke })).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: zh.execute }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: zh.decline }))
  expect(revoke).toHaveBeenCalledTimes(1)
  expect(approve).not.toHaveBeenCalled()
  expect(execute).not.toHaveBeenCalled()
})
it('shows the operator decision and reason once a plan is settled and offers no further approval', () => {
  const declined = validationPlanSchema.parse({ ...plan, status: 'revoked', approvedUntil: 0,
    decision: { by: 'operator', outcome: 'declined', reason: 'Too intrusive for this scope', at: 2 } })
  render(<PlanReview t={makeTranslate(zh, common)} plan={declined} view={{ revision: 2, records: [] }}
    environment="Local reverse analysis" busy={false} disabled={false}
    approve={vi.fn()} revoke={vi.fn()} execute={vi.fn()} preview={vi.fn()} />)
  const notice = screen.getByRole('status')
  expect(notice.textContent).toContain(zh.planDecidedDeclined)
  expect(notice.textContent).toContain(zh.planDecisionByOperator)
  expect(screen.getByText(zh.planDecisionReason + ': Too intrusive for this scope')).toBeDefined()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: zh.approve }).disabled).toBe(true)
  expect(screen.queryByRole('button', { name: zh.decline })).toBeNull()
})
it('records auto-approval by previously granted session authority separately from an operator answer', () => {
  const autoApproved = validationPlanSchema.parse({ ...plan, status: 'approved', approvedUntil: 3,
    decision: { by: 'session', outcome: 'approved', reason: 'Auto-approved: this session runs in danger-full-access execution mode', at: 2 } })
  render(<PlanReview t={makeTranslate(zh, common)} plan={autoApproved} view={{ revision: 2, records: [] }}
    environment="Local reverse analysis" busy={false} disabled={false}
    approve={vi.fn()} revoke={vi.fn()} execute={vi.fn()} preview={vi.fn()} />)
  const notice = screen.getByRole('status')
  expect(notice.textContent).toContain(zh.planDecidedApproved)
  expect(notice.textContent).toContain(zh.planDecisionBySession)
  expect(notice.textContent).not.toContain(zh.planDecisionByOperator)
})
