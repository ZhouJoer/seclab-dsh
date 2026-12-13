// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { HelperState, HelperCall } from '@deepseek-ai/dsh-helper/types'
import type {} from '../src/client/index.ts'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { HelperControl, HelperToolCard } from '../src/client/HelperUsage.tsx'
import { en, zh } from '../src/client/locales.ts'

afterEach(cleanup)
const t = makeTranslate(zh)

it('opens configuration separately and selects normal or proactive mode', async () => {
  const state: HelperState = { enabled: false, mode: 'normal', calls: [] }
  const useProjection = (() => state) as ComponentProps<typeof HelperControl>['useProjection']
  const configure = vi.fn(), toggle = vi.fn(async () => {})
  const props = { t, useProjection, configure, toggle, setReviewMethod: vi.fn() }
  const view = render(<HelperControl {...props} />)
  expect(view.queryByRole('button', { name: /复核/ })).toBeNull()
  fireEvent.click(view.getByRole('button', { name: 'Advisor: 关闭 · 0' }))
  fireEvent.click(view.getByRole('menuitem', { name: '配置高级模型 / Codex' }))
  expect(configure).toHaveBeenCalledOnce()
  expect(toggle).not.toHaveBeenCalled()
  fireEvent.click(view.getByRole('button', { name: 'Advisor: 关闭 · 0' }))
  fireEvent.click(view.getByRole('menuitem', { name: '正常' }))
  await vi.waitFor(() => { expect(toggle).toHaveBeenCalledWith(true, 'normal'); expect(view.getByRole('button', { name: 'Advisor: 关闭 · 0' }).hasAttribute('disabled')).toBe(false) })
  expect(configure).toHaveBeenCalledOnce()
  fireEvent.click(view.getByRole('button', { name: 'Advisor: 关闭 · 0' }))
  fireEvent.click(view.getByRole('menuitem', { name: '积极' }))
  await vi.waitFor(() => { expect(toggle).toHaveBeenCalledWith(true, 'proactive'); expect(view.getByRole('button', { name: 'Advisor: 关闭 · 0' }).hasAttribute('disabled')).toBe(false) })
  state.enabled = true; state.mode = 'proactive'
  view.rerender(<HelperControl {...props} />)
  fireEvent.click(view.getByRole('button', { name: 'Advisor: 积极 · 0' }))
  expect(view.getByRole('menuitem', { name: '积极' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(view.getByRole('menuitem', { name: '关闭' }))
  await vi.waitFor(() => { expect(toggle).toHaveBeenCalledWith(false, 'normal') })
})

it('selects a review method before the first message with Advisor off and follows the saved selection', async () => {
  const state: HelperState = { enabled: false, mode: 'normal', calls: [], reviewMethod: 'local' }
  const useProjection = (() => state) as ComponentProps<typeof HelperControl>['useProjection']
  const setReviewMethod = vi.fn(async () => {})
  const props = { t, useProjection, toggle: vi.fn(), configure: vi.fn(), setReviewMethod }
  const view = render(<HelperControl {...props} />)
  const trigger = view.getByRole('button', { name: '复核 · 本地校验' })
  fireEvent.click(trigger)
  expect(view.getByText('所有方式都需要证据')).toBeTruthy()
  expect(view.getAllByRole('menuitem').map(row => row.textContent)).toMatchInlineSnapshot(`
    [
      "本地校验只在本地验收，不调用复核模型",
      "独立模型由独立模型复核关键前提和最终提交",
      "两者结合由独立模型复核关键前提，最终提交在本地校验，减少模型调用",
    ]
  `)
  fireEvent.click(view.getByRole('menuitem', { name: /^本地校验/ }))
  expect(setReviewMethod).not.toHaveBeenCalled()
  for (const [method, label] of [['model', '独立模型'], ['combined', '两者结合'], ['local', '本地校验']] as const) {
    fireEvent.click(trigger)
    fireEvent.click(view.getByText(label))
    expect(setReviewMethod).toHaveBeenLastCalledWith(method)
    expect(trigger.hasAttribute('disabled')).toBe(true)
    await vi.waitFor(() => { expect(trigger.hasAttribute('disabled')).toBe(false) })
    state.reviewMethod = method
    view.rerender(<HelperControl {...props} />)
    expect(view.getByRole('button', { name: `复核 · ${label}` })).toBe(trigger)
  }
  expect(view.getByRole('button', { name: 'Advisor: 关闭 · 0' })).toBeTruthy()
  expect(props.toggle).not.toHaveBeenCalled()
  expect(props.configure).not.toHaveBeenCalled()
})

it('retains the saved review method after a failed change and offers another selection', async () => {
  const state: HelperState = { enabled: true, mode: 'proactive', calls: [], reviewMethod: 'combined' }
  const useProjection = (() => state) as ComponentProps<typeof HelperControl>['useProjection']
  const setReviewMethod = vi.fn(async () => {}).mockRejectedValueOnce(new Error('Disconnected'))
  const view = render(<HelperControl t={makeTranslate(en)} useProjection={useProjection}
    configure={vi.fn()} toggle={vi.fn()} setReviewMethod={setReviewMethod} />)
  const trigger = view.getByRole('button', { name: 'Review · Combined' })
  fireEvent.click(trigger)
  fireEvent.click(view.getByRole('menuitem', { name: /^Independent model/ }))
  expect((await view.findByRole('alert')).textContent).toBe('Could not change the review method. Try again.')
  expect(trigger.textContent).toBe('Review · Combined')
  fireEvent.click(trigger)
  fireEvent.click(view.getByRole('menuitem', { name: /^Local checks/ }))
  await vi.waitFor(() => { expect(trigger.hasAttribute('disabled')).toBe(false) })
  expect(view.queryByRole('alert')).toBeNull()
  expect(setReviewMethod).toHaveBeenLastCalledWith('local')
})

it.each(['native', 'ptc'])('shows persisted advice, missing usage and child log for %s calls', (mode) => {
  const callId = 'consult' as HelperCall['callId']
  const state: HelperState = { enabled: true, mode: 'normal', calls: [{ callId, backend: 'api', model: 'expert',
    ...(mode === 'ptc' ? { rootCallId: 'run-code' as HelperCall['callId'] } : {}),
    reasoningEffort: 'high', status: 'completed', startedAt: 0, elapsedMs: 1500,
    childSessionId: SessionId('child'), usage: { inputTokens: 20, outputTokens: 10 },
  }] }
  const useProjection = (() => state) as ComponentProps<typeof HelperToolCard>['useProjection']
  const openChild = vi.fn()
  const props: ComponentProps<typeof HelperToolCard> = { t, callId, useProjection, openChild, phase: 'result',
    block: { kind: 'tool-result', seq: 10, time: 0, callTime: 0, callId, name: 'helper', args: PartialArguments.fromText('{"reason":"uncertain"}'),
      call: { name: 'helper', argsRaw: '{"reason":"uncertain"}' },
      content: [{ type: 'text', text: 'Inspect the race before retrying.' }], isError: false, subCalls: [] },
  }
  const view = render(<HelperToolCard {...props} />)
  expect(view.getByText('Inspect the race before retrying.')).toBeTruthy()
  expect(view.getByText('思考强度: high')).toBeTruthy()
  expect(view.getByText('推理 token: 未报告')).toBeTruthy()
  fireEvent.click(view.getByRole('button', { name: '打开只读子代理日志' }))
  expect(openChild).toHaveBeenCalledWith('child')
  view.unmount()
  const restored = render(<HelperToolCard {...props} />)
  expect(restored.getByText('输入 token: 20')).toBeTruthy()
})

it.each(['error', 'aborted', 'interrupted'] as const)('shows persisted %s without assuming success', (status) => {
  const callId = 'consult' as HelperCall['callId']
  const state: HelperState = { enabled: false, mode: 'normal',
    calls: [{ callId, backend: 'codex', model: 'expert', startedAt: 0, status }],
  }
  const useProjection = (() => state) as ComponentProps<typeof HelperToolCard>['useProjection']
  const view = render(<HelperToolCard t={t} callId={callId} useProjection={useProjection} openChild={vi.fn()} phase="result"
    block={{ kind: 'tool-result', seq: 10, time: 0, callTime: 0, callId, name: '', args: PartialArguments.EMPTY,
      call: null, content: [], isError: true, subCalls: [] }} />)
  expect(view.getByText(new RegExp(zh[status]))).toBeTruthy()
  expect(view.queryByText('成功')).toBeNull()
})
