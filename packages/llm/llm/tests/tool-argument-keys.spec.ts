import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import { ToolArgumentKeys } from '../src/tool-argument-keys.ts'

const id = brandString<ToolCallId>('sample')
const delta = (argumentsDelta: string, index = 0) => ({ type: 'tool-call-delta' as const, index, id, argumentsDelta })

describe('tool argument key ownership', () => {
  it.each([
    '{"first":0,"first":',
    '{"outer":{"x":1,"\\u0078"  :',
    '{"rows":[1,{"":true,"":',
    '{"a\\\"b":{},"a\\u0022b":',
    '{"😀":[],"\\uD83D\\uDE00":',
  ])('recognizes the second key at every split of %s', (prefix) => {
    for (let split = 0; split < prefix.length; split++) {
      const keys = new ToolArgumentKeys()
      expect(keys.check(delta(prefix.slice(0, split)))).toBeUndefined()
      expect(keys.check(delta(prefix.slice(split)))).toBeDefined()
    }
  })

  it('separates objects and calls and ignores text, escaped JSON and repeated array values', () => {
    const keys = new ToolArgumentKeys()
    const payload = JSON.stringify({ title: '  ", "title": { "title": 1 } \\'.repeat(400),
      rows: [{ title: 'x' }, { title: 'x' }], nested: { title: 'x' } })
    expect(keys.check({ type: 'text-delta', index: 2, text: '{"a":1,"a":2}' })).toBeUndefined()
    for (const c of payload) {
      for (const index of [0, 1]) expect(keys.check(delta(c, index))).toBeUndefined()
    }
    expect(keys.check({ type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } })).toBeUndefined()
    expect(keys.check(delta('{"title":42}'))).toBeUndefined()
  })

  it('checks the authoritative call even if the provider sent different deltas', () => {
    const keys = new ToolArgumentKeys()
    expect(keys.check(delta('{"a":42}'))).toBeUndefined()
    expect(keys.check({ type: 'block-end', index: 0,
      block: { type: 'tool-call', id, name: 'sample', arguments: '{"a":3,"a":4}' } })).toBeDefined()
  })

  it('locates a declared path through interleaved calls, arrays and escaped field names', () => {
    const keys = new ToolArgumentKeys([{ name: 'batch', description: '', parameters: {
      properties: { rows: { items: { properties: { label: {} } } } },
    } }])
    expect(keys.check({ ...delta('{"rows":[{"label":1},{"label":2,"la'), name: 'batch' })).toBeUndefined()
    expect(keys.check({ ...delta('{"rows":', 1), name: 'other' })).toBeUndefined()
    expect(keys.check(delta('b\\u0065l":'))).toEqual({ location: 'batch.rows[1].label' })
  })

  it.each([
    ['absent', 'known'],
    ['batch', 'private'],
    ['batch', 'constructor'],
    ['batch', 'unsafe.name'],
  ])('withholds unregistered or ambiguous locations for %s / %s', (name, key) => {
    const keys = new ToolArgumentKeys([{ name: 'batch', description: '', parameters: {
      properties: { known: {}, 'unsafe.name': {} },
    } }])
    const duplicate = keys.check({ ...delta('{"' + key + '":1,"' + key + '":2}'), name })
    expect(duplicate).toStrictEqual({ location: undefined })
  })

  it.each(['{"rows":[{}, "', '{"rows":[{}, {}, {'])('stops at the first impossible item across splits of %s', (raw) => {
    const tool = { name: 'batch', description: '', parameters: {
      properties: { rows: { type: 'array', items: { type: 'object' }, maxItems: 2 } },
    } }
    for (let split = 0; split < raw.length; split++) {
      const keys = new ToolArgumentKeys([tool])
      expect(keys.check({ ...delta(raw.slice(0, split)), name: tool.name })).toBeUndefined()
      expect(keys.check(delta(raw.slice(split)))).toEqual({ invalidArray: true, location: 'batch.rows' })
    }
    expect(new ToolArgumentKeys([tool]).check({ type: 'block-end', index: 0,
      block: { type: 'tool-call', id, name: tool.name, arguments: raw } })).toMatchObject({ invalidArray: true })
  })

  it('allows repeated values, tuple prefixes, nested objects and empty arrays', () => {
    const keys = new ToolArgumentKeys([{ name: 'batch', description: '', parameters: { properties: {
      words: { type: 'array', items: { type: 'string' } },
      rows: { type: 'array', items: { type: 'object' }, maxItems: 2 },
      empty: { type: 'array', maxItems: 0 },
      tuple: { type: 'array', prefixItems: [{}], items: { type: 'object' } },
    } } }])
    expect(keys.check({ ...delta(JSON.stringify({ words: Array(5000).fill('same'), rows: [{ a: [1, 2] }, {}],
      empty: [], tuple: ['prefix', {}] })), name: 'batch' })).toBeUndefined()
  })

  it('keeps tuple prefixes independent of the remaining items schema', () => {
    const keys = new ToolArgumentKeys([{ name: 'batch', description: '', parameters: { properties: {
      rows: { type: 'array', prefixItems: [{}], items: { type: 'array', maxItems: 0 } },
    } } }])
    expect(keys.check({ ...delta('{"rows":[[1,2]]}'), name: 'batch' })).toBeUndefined()
  })

  it('leaves broken escapes and missing keys to the ordinary JSON parser', () => {
    expect(new ToolArgumentKeys().check(delta('{"\\q":1,:,"\\q":2}'))).toBeUndefined()
  })
})
