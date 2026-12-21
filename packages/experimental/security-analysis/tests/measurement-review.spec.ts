import { describe, expect, it } from 'vitest'
import { differingRows } from '../src/measurement-review.ts'

describe('repeat measurements within one result', () => {
  it.each(['=>', '->', '→'])('compares only repeated labels separated by %s', (separator) => {
    const text = ['a   @ ok m=1', 'b @ ok m=2', 'a @ ok m=1', 'a @ ok m=3'].join('\r\n').replaceAll('@', separator)
    expect(differingRows(text)).toEqual([1, 4])
  })

  it('keeps distinct JSON input types and compares only the reported output', () => {
    const rows = [{ input: 1, output: false }, { input: '1', output: true }, { input: 1, output: false, time: 3 }]
    const text = rows.map(row => JSON.stringify(row)).join('\n')
    expect(differingRows(text)).toBeUndefined()
    expect(differingRows(text + '\n{"input":1,"output":true}')).toEqual([1, 4])
  })

  it('separates explicit plain-text groups before comparing repeated labels', () => {
    const different = '=== warehouse A ===\nquantity => 3\n=== warehouse B ===\nquantity => 9'
    expect(differingRows(different)).toBeUndefined()
    expect(differingRows(different + '\nquantity => 8')).toEqual([4, 5])
  })

  it('uses a JSON context field and ignores unrelated diagnostic fields', () => {
    const rows = [
      { context: { repository: 'one' }, input: 'quantity', output: 3 },
      { context: { repository: 'two' }, input: 'quantity', output: 9 },
      { context: { repository: 'one' }, input: 'quantity', output: 3, time: 4 },
    ]
    const text = rows.map(row => JSON.stringify(row)).join('\n')
    expect(differingRows(text)).toBeUndefined()
    expect(differingRows(text + '\n{"context":{"repository":"one"},"input":"quantity","output":4}')).toEqual([1, 4])
  })

  it('ignores unrelated prose and incomplete measurements', () => {
    expect(differingRows('x => one\nx => one\nx -> another\nother => two\nx =>\n{invalid}\n{"input":1}')).toBeUndefined()
  })
})
