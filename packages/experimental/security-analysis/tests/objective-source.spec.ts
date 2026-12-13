/** Task selection uses the operator's scope, never unrelated document sections or fenced examples. @module */
import { expect, it } from 'vitest'
import { objectiveSource } from '../src/objective-source.ts'

const document = {
  callId: 'read-doc',
  lines: ['## 07 Source', '- **7.1（必答）** 核对材料', '- **7.2（必答）** 列出来源', '- **7.3** 可选：附录',
    '## 17 Report', '- **17.1** Describe changes', '- **17.2** Check totals'],
}

it('retains exact selected requirements across languages and excludes optional items', () => {
  for (const request of ['请完成第七题', 'Complete exercise 7', '第 7 节']) {
    expect(objectiveSource(request, document)).toEqual({ callId: 'read-doc', items: [
      { key: '7.1', text: '- **7.1（必答）** 核对材料' }, { key: '7.2', text: '- **7.2（必答）** 列出来源' },
    ] })
  }
  expect(objectiveSource('请完成第十七题', document)?.items.map(row => row.key)).toEqual(['17.1', '17.2'])
  expect(objectiveSource('Answer only 7.1', document)).toBeUndefined()
  expect(objectiveSource('Summarize the document', document)).toBeUndefined()
})

it('keeps direct lists separate from examples, ambiguous labels and single goals', () => {
  expect(objectiveSource('Deliverables\n1) Inventory\n2) Compare\n~~~\n3. Example\n~~~')?.items.map(row => row.key)).toEqual(['1', '2'])
  expect(objectiveSource('12.10 Inventory\n12.11 Compare')?.items.map(row => row.key)).toEqual(['12.10', '12.11'])
  expect(objectiveSource('1. One goal')).toBeUndefined()
  expect(objectiveSource('1. One goal\n1. Duplicate')).toBeUndefined()
  expect(objectiveSource('2025 revenue\n2026 estimate')).toBeUndefined()
  expect(objectiveSource('Read part 12', { ...document, lines: ['## Part 12', '1. List pages', '2. Count sections'] })?.items)
    .toHaveLength(2)
})
