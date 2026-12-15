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
      expect(keys.duplicate(delta(prefix.slice(0, split)))).toBe(false)
      expect(keys.duplicate(delta(prefix.slice(split)))).toBe(true)
    }
  })

  it('separates objects and calls and ignores text, escaped JSON and repeated array values', () => {
    const keys = new ToolArgumentKeys()
    const payload = JSON.stringify({ title: '  ", "title": { "title": 1 } \\'.repeat(400),
      rows: [{ title: 'x' }, { title: 'x' }], nested: { title: 'x' } })
    expect(keys.duplicate({ type: 'text-delta', index: 2, text: '{"a":1,"a":2}' })).toBe(false)
    for (const c of payload) {
      for (const index of [0, 1]) expect(keys.duplicate(delta(c, index))).toBe(false)
    }
    expect(keys.duplicate({ type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } })).toBe(false)
    expect(keys.duplicate(delta('{"title":42}'))).toBe(false)
  })

  it('checks the authoritative call even if the provider sent different deltas', () => {
    const keys = new ToolArgumentKeys()
    expect(keys.duplicate(delta('{"a":42}'))).toBe(false)
    expect(keys.duplicate({ type: 'block-end', index: 0,
      block: { type: 'tool-call', id, name: 'sample', arguments: '{"a":3,"a":4}' } })).toBe(true)
  })

  it('leaves broken escapes and missing keys to the ordinary JSON parser', () => {
    expect(new ToolArgumentKeys().duplicate(delta('{"\\q":1,:,"\\q":2}'))).toBe(false)
  })
})
