import { describe, expect, it } from 'vitest'
import { reportAcceptance } from '../src/review/report-status.mjs'
import { reportNeedsCorrection } from '../src/review/report-delivery.mjs'

const user = (seq: number, kind = 'user') => ({ seq, type: 'user/message', data: { source: { kind } } })
const call = (seq: number, callId: string, name: string, args: object = {}) =>
  ({ seq, type: 'tool/call', data: { callId, name, arguments: JSON.stringify(args) } })
const result = (seq: number, callId: string, value: object | string, callSeq: number, code?: string) => ({
  seq, sourceEventSeqs: [callSeq], type: 'tool/result',
  data: { message: { toolCallId: callId, isError: code !== undefined,
    content: [{ type: 'text', text: typeof value === 'string' ? value : (code ? 'Error: ' : '') + JSON.stringify(value) }] },
  ...code ? { error: { name: 'HarnessError', code } } : {} },
})
const status = (...events: object[]) => reportAcceptance({ snapshotEvents: () => events })
const committed = { committed: true, revision: 54, changed: [], totalChanged: 0, hasMore: false }
const saved = { status: 'saved', scientificallyVerified: false, receipt: committed }
const command = (kind: string) => ({ operationId: 'run', expectedRevision: 53, action: { kind } })
const policy = { status: 'unreviewed', message: '当前用户策略未启用自动复核。完成声明未审核；可保存部分进展并交付已验证结果。', saved: false }
const required = 'COMPLETION_REVIEW_REQUIRED'

describe('qualification of unaccepted reports', () => {
  const pending = { kind: 'unaccepted' }
  const observations = '## 已有观察\n### 1. 样本\n**本批抽样**的三行均为偶数。'
  const gap = '## 剩余缺口\n### 未覆盖范围\n- 其余两批尚未计数。'
  const report = '结果已取得，验收未确认——第一批已测。\n\n' + observations + '\n' + gap

  it.each([
    report,
    '**结果已取得，验收未确认** —— 等待正式回执。\r\n## 已有观察：\r\n### 数据\r\n#### 首批\r\n三行均通过。\r\n' + gap,
    '部分完成——已核对首批。\n已有观察——三行均通过。\n剩余缺口—其余两批尚未核对。',
    'Partial completion–one batch checked.\n## Observations\n### First batch\nThree rows passed.\n## Remaining gap\nTwo batches remain.',
  ])('accepts a scoped draft and revision with concrete details', (text) => {
    expect(reportNeedsCorrection(pending, text)).toBe(false)
    expect(reportNeedsCorrection(pending, text, true)).toBe(false)
  })

  it.each([
    '## 已有观察\n### 1. 空标题\n' + gap,
    '## 已有观察\n### 子项\n- 待补充\n' + gap,
    '## 已有观察\n## 其他说明\n使用三份数据。\n' + gap,
    '## 已有观察\n### 剩余缺口\n未测其余两批。',
    '已有观察：\n剩余缺口：未测其余两批。',
    observations + '\n## 剩余缺口\n### **验收**',
    observations + '\n## 剩余缺口\n### 验收\nN/A',
    observations + '\n## 剩余缺口\n### 验收\n---\n## 其他说明\n三行通过。',
    observations + '\n## 剩余缺口\n# 附件\n只有第一批。',
    observations + '\n' + gap + '\n结论——任务已完成。',
  ])('rejects empty or conflicting sections without borrowing adjacent text', (text) => {
    expect(reportNeedsCorrection(pending, '部分完成——核对首批。\n' + text, true)).toBe(true)
  })
})

describe('report acceptance for the current user request', () => {
  it.each([['objective-items-missing', '必答项'], ['unmatched-item-review', '核验依据']])('retains the item gap for %s', (issue, gap) => {
    const rejected = { status: 'unreviewed', issue, saved: false }
    const receipt = status(user(1), call(2, 'completion', 'security_complete'), result(3, 'completion', rejected, 2, required),
      call(4, 'progress', 'security_progress'), result(5, 'progress', committed, 4))
    expect(receipt).toMatchObject({ kind: 'unaccepted', resultSeq: 3, gap: expect.stringContaining(gap) })
  })

  it('retains the last policy rejection after a saved checkpoint and an invalid citation', () => {
    const receipt = status(user(12), call(499, 'progress', 'security_checkpoint'), result(500, 'progress', saved, 499),
      call(504, 'first', 'security_complete'),
      result(505, 'first', { status: 'unreviewed', saved: false, unavailable: [{ ref: 'r335' }] }, 504, required),
      call(509, 'second', 'security_complete'), result(510, 'second', policy, 509, required))
    expect(receipt).toEqual({ kind: 'unaccepted', userSeq: 12, resultSeq: 510, gap: expect.stringContaining('策略未启用') })
  })

  it.each(['security_complete', 'security_command'])('accepts a committed %s outcome after rejection', (name) => {
    expect(status(user(10), call(11, 'first', 'security_complete'), result(12, 'first', policy, 11, required),
      call(13, 'retry', name, name === 'security_command' ? command('complete-task') : {}), result(14, 'retry', committed, 13),
      call(15, 'notes', 'premise_check', { action: 'save' }), result(16, 'notes', saved, 15)))
      .toEqual({ kind: 'accepted', resultSeq: 14, userSeq: 10 })
  })

  it('matches parallel results by both source event and call ID, including reused IDs', () => {
    expect(status(user(1), call(2, 'overlap', 'security_complete'), call(3, 'overlap', 'security_complete'),
      result(4, 'overlap', committed, 3), result(5, 'overlap', policy, 2, required)))
      .toEqual({ kind: 'accepted', userSeq: 1, resultSeq: 4 })
    expect(status(user(1), call(2, 'right', 'security_complete'), result(3, 'wrong', committed, 2),
      result(4, 'right', committed, 1))).toBeUndefined()
  })

  it('preserves a concrete check for a later, separately rejected submission', () => {
    const decision = { status: 'reviewed', decision: 'missing-required-check', saved: false, nextCheck: 'Compare the last entry to the inventory.' }
    expect(status(user(1), call(2, 'accepted', 'security_complete'), result(3, 'accepted', committed, 2),
      call(4, 'new', 'security_command', command('complete-task')), result(5, 'new', decision, 4, required)))
      .toEqual({ kind: 'unaccepted', userSeq: 1, resultSeq: 5, gap: decision.nextCheck })
  })

  it.each([
    ['premise_check', { action: 'save' }, saved],
    ['security_checkpoint', {}, committed],
    ['security_progress', { requirement: 'totals', status: 'passed' }, committed],
    ['security_command', command('progress'), committed],
    ['security_command', command('finish'), committed],
    ['security_command', command('checkpoint'), saved],
  ] as const)('keeps a %s checkpoint separate from task acceptance', (name, args, value) => {
    const records = [user(1), call(2, 'save', name, args), result(3, 'save', value, 2)]
    const receipt = status(...records)
    expect(receipt).toMatchObject({ kind: 'checkpoint', userSeq: 1, resultSeq: 3 })
    expect(reportNeedsCorrection(receipt, '全部任务已完成。')).toBe(true)
    expect(reportNeedsCorrection(receipt, '已核对前 3 行，其余行待验证。')).toBe(false)
    expect(status(...records, call(4, 'submit', 'security_complete'), result(5, 'submit', committed, 4)))
      .toMatchObject({ kind: 'accepted', resultSeq: 5 })
  })

  it('reads a checkpoint stored before the command arguments became structured', () => {
    const args = { command: JSON.stringify(command('checkpoint')) }
    expect(status(user(1), call(2, 'legacy', 'security_command', args), result(3, 'legacy', committed, 2)))
      .toMatchObject({ kind: 'checkpoint', userSeq: 1, resultSeq: 3 })
  })

  it('ignores failed and uncommitted item updates', () => {
    expect(status(user(1), call(2, 'failed', 'security_progress'), result(3, 'failed', committed, 2, 'CHECK_BUSY'),
      call(4, 'pending', 'security_command', command('finish')), result(5, 'pending', { committed: false }, 4),
      call(6, 'unknown', 'security_command', { command: '{' }), result(7, 'unknown', committed, 6))).toBeUndefined()
  })

  it('ignores preparation, unrelated tools and prior user requests, including late results', () => {
    expect(status(user(1), call(2, 'old', 'security_complete'), user(3), result(4, 'old', committed, 2),
      call(5, 'read', 'read'), result(6, 'read', saved, 5), call(7, 'settings', 'security_command', command('remember')),
      result(8, 'settings', committed, 7), call(9, 'prepare', 'premise_check', { action: 'prepare' }), result(10, 'prepare', saved, 9),
      call(11, 'checkpoint', 'security_checkpoint'), result(12, 'checkpoint', { status: 'check-required' }, 11))).toBeUndefined()
    expect(status(user(1, 'helper-checkpoint'), call(2, 'complete', 'security_complete'), result(3, 'complete', committed, 2))).toBeUndefined()
  })

  it('keeps malformed, failed and uncommitted submissions unaccepted without echoing diagnostic data', () => {
    for (const terminal of [result(3, 'complete', 'unexpected arbitrary contents', 2, 'IO_ERROR'),
      result(3, 'complete', { status: 'unreviewed', saved: false, message: 'unexpected arbitrary contents' }, 2, required),
      result(3, 'complete', { completed: true, nextCheck: 'unexpected arbitrary contents' }, 2)]) {
      const seen = status(user(1), call(2, 'complete', 'security_complete'), terminal)
      expect(seen?.kind).toBe('unaccepted')
      expect(seen?.gap).not.toContain('unexpected arbitrary contents')
    }
  })
})
