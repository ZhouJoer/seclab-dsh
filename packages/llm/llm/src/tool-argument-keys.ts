/** Detect ambiguous tool arguments before a provider can discard duplicate JSON members. @module */
import type { StreamChunk } from './types.ts'

/**
 * Track only object keys. Values can be large and may contain JSON-looking strings.
 * The adapter's usual JSON parser still owns syntax and complete-value validation.
 */
class ObjectKeys {
  private readonly stack: (Set<string> | undefined)[] = []
  private inString = false
  private escaped = false
  private expectKey = false
  private key = ''

  duplicate(delta: string): boolean {
    for (const ch of delta) {
      if (this.inString) {
        if (this.expectKey) this.key += ch
        if (this.escaped) this.escaped = false
        else if (ch === '\\') this.escaped = true
        else if (ch === '"') this.inString = false
        continue
      }
      switch (ch) {
        case '"':
          this.inString = true
          if (this.expectKey) this.key = '"'
          break
        case '{':
          this.stack.push(new Set())
          this.expectKey = true
          break
        case '[':
          this.stack.push(undefined)
          this.expectKey = false
          break
        case '}':
        case ']':
          this.stack.pop()
          this.expectKey = false
          break
        case ',':
          this.expectKey = this.stack.at(-1) !== undefined
          break
        case ':': {
          const keys = this.stack.at(-1)
          if (!this.expectKey || !keys || !this.key) break
          this.expectKey = false
          let name: string
          try { name = JSON.parse(this.key) as string }
          catch (_invalidKey) { continue /* The provider reports malformed JSON at completion. */ }
          this.key = ''
          if (keys.has(name)) return true
          keys.add(name)
          break
        }
      }
    }
    return false
  }
}

/**
 * Check for duplicate keys before JSON parsing discards earlier values.
 * @param raw Complete argument JSON before parsing.
 * @returns Whether a member name occurs twice in the same object.
 */
export function hasDuplicateToolArgument(raw: string): boolean {
  return new ObjectKeys().duplicate(raw)
}

/** Keep independent state for interleaved calls in one adapter attempt. */
export class ToolArgumentKeys {
  private readonly calls = new Map<number, ObjectKeys>()

  /**
   * Track object keys across streamed argument fragments for one tool call.
   * @param chunk Next raw chunk from the adapter.
   * @returns Whether any object in this call repeats a decoded member name.
   */
  duplicate(chunk: StreamChunk): boolean {
    if (chunk.type === 'tool-call-delta') {
      let keys = this.calls.get(chunk.index)
      if (!keys) {
        keys = new ObjectKeys()
        this.calls.set(chunk.index, keys)
      }
      return keys.duplicate(chunk.argumentsDelta)
    }
    if (chunk.type !== 'block-end') return false
    this.calls.delete(chunk.index)
    // A final block may replace the deltas or be the only representation.
    return chunk.block.type === 'tool-call' && hasDuplicateToolArgument(chunk.block.arguments)
  }
}
