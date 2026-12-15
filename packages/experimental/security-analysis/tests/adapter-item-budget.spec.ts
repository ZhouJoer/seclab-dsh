/** Exact UTF-8 limits and independent collection and evidence cursors. @module */
import { expect, it } from 'vitest'
import { retainGhidraEvidence } from '../src/ghidra-evidence.ts'
import { adapterResultPage, adapterResultSchema, adapterTextPage, retainAdapterResult, type AdapterResult } from '../src/tool-adapter-results.ts'

const sample: AdapterResult = {
  format: 'security-tool-result-v1', tool: 'radare2', operation: 'radare2.strings',
  environmentId: 'fixture', toolVersion: 'test', inputSha256: 'b'.repeat(64),
  items: [null, false, 0, '中文', { text: 'a\n"b\\' }, ['🌱'], 1, 2, 3, '九', '十', '十一'],
  raw: null, diagnostics: '', incomplete: false,
}
const encode = (value: object) => Buffer.from(JSON.stringify(value))

it('locates an oversized text field and pages literal matches without losing the original line numbers', () => {
  const text = ['a.*首行', ...Array<string>(8).fill('a'.repeat(200)), 'a.*末行🌱', ''].join('\r\n')
  const bytes = encode({ ...sample, items: [null, { header: 'a\nb', report: text }], incomplete: true })
  const field = { itemOffset: 1, itemField: 'report' }
  expect(adapterResultPage(bytes, 'saved', 1, 1, 1024)).toMatchObject({
    textField: { ...field, totalLines: 10 }, items: [], nextItemOffset: 1, incomplete: true,
  })
  const select = { ...field, evidenceId: 'saved', incomplete: false, startLine: 1, lineCount: 1, itemMatch: 'a.*' }
  const first = adapterTextPage(bytes, select, 1024)
  expect(first).toMatchObject({ lines: [{ line: 1, text: 'a.*首行' }], nextLine: 10, totalLines: 10, incomplete: true })
  const size = Buffer.byteLength(JSON.stringify(first))
  expect(adapterTextPage(bytes, { ...select, lineCount: 10 }, size)).toEqual(first)
  expect(() => adapterTextPage(bytes, select, size - 1)).toThrow('raw byte')
  expect(adapterTextPage(bytes, { ...select, startLine: 10 }, 1024)).toMatchObject({
    lines: [{ line: 10, text: 'a.*末行🌱' }], nextLine: null,
  })
  expect(adapterTextPage(bytes, { ...select, itemMatch: 'absent' }, 1024)).toMatchObject({ lines: [], nextLine: null })
  expect(() => adapterTextPage(bytes, select, 1)).toThrow('metadata')
})

it('keeps the source status and rejects unavailable fields and invalid ranges', () => {
  const bytes = encode({ ...sample, items: [{ value: 'one\rtwo\nthree', count: 1 }] })
  const select = { evidenceId: 'saved', incomplete: true, itemOffset: 0, itemField: 'value', startLine: 2, lineCount: 1 }
  expect(adapterTextPage(bytes, select, 1024)).toMatchObject({
    lines: [{ line: 2, text: 'two' }], nextLine: 3, totalLines: 3, incomplete: true,
  })
  for (const invalid of [{ itemOffset: 1 }, { itemField: 'toString' }, { itemField: 'count' },
    { startLine: 0 }, { startLine: 5 }, { lineCount: 0 }])
    expect(() => adapterTextPage(bytes, { ...select, ...invalid }, 1024)).toThrow()
})

it('retains the largest ordered prefix within the complete artifact limit without changing the input', () => {
  const original = encode(sample)
  for (let count = 0; count < sample.items.length; count++) {
    const expected = encode({ ...sample, items: sample.items.slice(0, count), incomplete: true })
    const saved = retainAdapterResult(sample, expected.length)
    expect(saved.bytes).toEqual(expected)
    expect(saved.incomplete).toBe(true)
  }
  expect(retainAdapterResult(sample, original.length)).toEqual({ bytes: original, incomplete: false })
  expect(encode(sample)).toEqual(original)
  expect(() => retainAdapterResult(sample, 1)).toThrow('metadata exceeds')
})

it('accounts for commas, escaping and a cursor changing from one digit to two and then null', () => {
  const bytes = encode(sample)
  for (const offset of [0, 8, 9]) {
    for (let end = offset + 1; end <= sample.items.length; end++) {
      const expected = adapterResultPage(bytes, '证据', offset, end - offset, 4096)
      const limit = Buffer.byteLength(JSON.stringify(expected))
      expect(adapterResultPage(bytes, '证据', offset, 50, limit)).toEqual(expected)
      if (end > offset + 1) {
        expect(adapterResultPage(bytes, '证据', offset, 50, limit - 1)).toMatchObject({
          items: sample.items.slice(offset, end - 1), nextItemOffset: end - 1,
        })
      }
    }
  }
  expect(adapterResultPage(bytes, '证据', sample.items.length, 1, 4096)).toMatchObject({ items: [], nextItemOffset: null })
  expect(() => adapterResultPage(bytes, '证据', 0, 1, 1)).toThrow('metadata exceeds')
})

it.each([undefined, 98])('keeps the Ghidra continuation tied to retained items starting at %s', (offset) => {
  const result = { ...sample, tool: 'ghidra-headless', operation: 'ghidra-headless.strings' }
  const raw = { nextOffset: 110, analysis: null, selected: null }
  const truncation = { processOutput: false, diagnostics: false, analysisProfile: true, items: true }
  for (const count of [0, 1, 2, 9]) {
    const nextOffset = offset !== undefined && count ? offset + count : null
    const expected = { ...result, items: result.items.slice(0, count), incomplete: true, raw: { ...raw, nextOffset, truncation } }
    const saved = retainGhidraEvidence(result, raw, offset, encode(expected).length)
    expect(saved.retainedItems).toBe(count)
    expect(adapterResultSchema.parse(JSON.parse(saved.bytes.toString()))).toEqual(expected)
  }
  expect(raw.nextOffset).toBe(110)
})
