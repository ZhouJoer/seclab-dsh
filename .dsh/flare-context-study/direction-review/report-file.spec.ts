import { describe, expect, it } from 'vitest'
import { reportFileConflict } from '../../../packages/experimental/security-profile/src/review/report-file.mjs'

const checkpoint = { kind: 'checkpoint', userSeq: 2, resultSeq: 8, gap: 'Whole-inventory coverage remains open.' }
const unaccepted = { ...checkpoint, kind: 'unaccepted' }
const accepted = { ...checkpoint, kind: 'accepted' }
const write = (path: string, content: string) => ({ name: 'write', arguments: { file_path: path, content } })
const edit = (path: string, before: string, after: string) => ({
  name: 'edit', arguments: { file_path: path, old_string: before, new_string: after },
})
const qualified = '部分完成\n已有观察：复算了已取样的三行。\n剩余缺口：仍需核对剩余行。'
const named = 'analysis-report.md'

describe('acceptance status in report file operations', () => {
  it.each([
    write('D:\\work\\inventory\\季度分析报告.md', '# 核对记录\n\n最终数据：11'),
    write('delivery/inventory.MARKDOWN', '# Reconciliation report\n\nThe objective has been completed.'),
    write(named, '# Report\n\n' + qualified + '\n\n**最终数据**：11'),
    write(named, '# 任务已完成\n\n' + qualified),
  ])('rejects explicit endpoint claims in either language under a checkpoint', input => {
    expect(reportFileConflict(input, checkpoint)).toContain('r8')
  })

  it('accepts qualified full writes with either a separate document heading or the status as heading', () => {
    expect(reportFileConflict(write(named, '\n# Inventory report\r\n\r\n' + qualified), unaccepted)).toBeUndefined()
    expect(reportFileConflict(write(named, '# ' + qualified), unaccepted)).toBeUndefined()
    expect(reportFileConflict(write('analysis.md', '# 验收报告\n\n结果已取得，验收未确认\n已有观察：终点数值为 11。\n剩余缺口：尚无提交回执。'), unaccepted)).toBeUndefined()
  })

  it('requires a concrete observation and gap in the report after a failed submission', () => {
    expect(reportFileConflict(write(named, '# Period report\n\nMeasured eight rows.'), unaccepted)).toContain(unaccepted.gap)
    expect(reportFileConflict(write(named, '# Period report\n\n部分完成\n已有观察：复算三行。\n剩余缺口：无'), unaccepted)).toContain('剩余缺口')
  })

  it('permits checkpoint-only notes and preserving proved local observations without a reporting template', () => {
    expect(reportFileConflict(write(named, '# Partial completion\n\nFiles 1–3 have matching row counts.'), checkpoint)).toBeUndefined()
    expect(reportFileConflict(write('workspace.md', '# 分析报告\n\n当前取样通过，仍待全量检查。'), checkpoint)).toBeUndefined()
  })

  it('checks only explicit endpoint claims added by edits, preserving unrelated context and local status changes', () => {
    expect(reportFileConflict(edit(named, 'Eight entries.', 'Eight entries. The task is complete.'), unaccepted)).toContain('r8')
    expect(reportFileConflict(edit('memo.md', '# Analysis report\nDraft', '# Inventory\n最终数据：11'), checkpoint)).toContain('r8')
    expect(reportFileConflict(edit(named, 'old count', 'new count'), unaccepted)).toBeUndefined()
    expect(reportFileConflict(edit(named, 'Task is complete.\nA=1', 'Task is complete.\nA=2'), checkpoint)).toBeUndefined()
    expect(reportFileConflict(edit(named, '最终数据：11', '已观察的局部结果：11'), checkpoint)).toBeUndefined()
  })

  it.each([
    write('D:\\reports\\draft.md', 'Final result: 11'),
    write('reporting.md', '# How to report a bug\n\nFinal result: 11'),
    write('report-template.md', '# Report template\n\nFinal result: X'),
    write('报告模板.md', '# 模板\n\n最终数据：X'),
    write('report.js', '# Report\n\nFinal result: 11'),
    { name: 'pwsh', arguments: { file_path: named, content: 'Final result: 11' } },
  ])('leaves ordinary files, reference templates and other tools alone', input => {
    expect(reportFileConflict(input, unaccepted)).toBeUndefined()
  })

  it('leaves file operations alone before a relevant receipt and after a committed acceptance', () => {
    const draft = write(named, '# Completion report\n\nThe task is complete.')
    expect(reportFileConflict(draft, undefined)).toBeUndefined()
    expect(reportFileConflict(draft, accepted)).toBeUndefined()
  })
})
