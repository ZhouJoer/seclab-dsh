/** Detect ambiguous tool arguments before a provider can discard duplicate JSON members. @module */
import type { StreamChunk, ToolSchema } from './types.ts'

type Frame = { keys: Set<string>; member: string } | { index: number }
type Path = (string | number)[]

/**
 * Track only object keys. Values can be large and may contain JSON-looking strings.
 * The adapter's usual JSON parser still owns syntax and complete-value validation.
 */
class ObjectKeys {
  private readonly stack: Frame[] = []
  private inString = false
  private escaped = false
  private expectKey = false
  private key = ''

  duplicate(delta: string): Path | undefined {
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
          this.stack.push({ keys: new Set(), member: '' })
          this.expectKey = true
          break
        case '[':
          this.stack.push({ index: 0 })
          this.expectKey = false
          break
        case '}':
        case ']':
          this.stack.pop()
          this.expectKey = false
          break
        case ',': {
          const frame = this.stack.at(-1)
          this.expectKey = !!frame && 'keys' in frame
          if (frame && 'index' in frame) frame.index++
          break
        }
        case ':': {
          const frame = this.stack.at(-1)
          if (!this.expectKey || !frame || !('keys' in frame) || !this.key) break
          this.expectKey = false
          let name: string
          try { name = JSON.parse(this.key) as string }
          catch (_invalidKey) { continue /* The provider reports malformed JSON at completion. */ }
          this.key = ''
          frame.member = name
          if (frame.keys.has(name)) return this.stack.map(item => 'keys' in item ? item.member : item.index)
          frame.keys.add(name)
          break
        }
      }
    }
  }
}

/** Only expose unambiguous identifiers declared by the request schema. Dynamic map keys can contain user data. */
function location(tool: ToolSchema | undefined, path: Path): string | undefined {
  if (!tool || !/^[\w-]+$/.test(tool.name)) return
  let node: unknown = tool.parameters
  let result = tool.name
  for (const part of path) {
    if (!node || typeof node !== 'object') return
    if (typeof part === 'number') {
      if (!('items' in node) || Array.isArray(node.items)) return
      node = node.items
      result += '[' + String(part) + ']'
    } else {
      if (!/^[\w-]+$/.test(part) || !('properties' in node)) return
      const properties = node.properties
      if (!properties || typeof properties !== 'object' || !Object.hasOwn(properties, part)) return
      node = (properties as Record<string, unknown>)[part]
      result += '.' + part
    }
  }
  return result
}

type Duplicate = { location: string | undefined }

/**
 * Check for duplicate keys before JSON parsing discards earlier values.
 * @param raw Complete argument JSON before parsing.
 * @param tool Matching declaration if the provider identifies the call.
 * @returns The first duplicate, with its location only when the schema identifies it.
 */
export function duplicateToolArgument(raw: string, tool?: ToolSchema): Duplicate | undefined {
  const path = new ObjectKeys().duplicate(raw)
  if (path) return { location: location(tool, path) }
}

/** Keep independent state for interleaved calls in one adapter attempt. */
export class ToolArgumentKeys {
  private readonly calls = new Map<number, { keys: ObjectKeys; name?: string }>()

  constructor(private readonly tools?: readonly ToolSchema[]) {}

  /**
   * Track object keys across streamed argument fragments for one tool call.
   * @param chunk Next raw chunk from the adapter.
   * @returns The first duplicate even when no safe location is available.
   */
  duplicate(chunk: StreamChunk): Duplicate | undefined {
    if (chunk.type === 'tool-call-delta') {
      let call = this.calls.get(chunk.index)
      if (!call) {
        call = { keys: new ObjectKeys() }
        this.calls.set(chunk.index, call)
      }
      if (chunk.name) call.name = chunk.name
      const path = call.keys.duplicate(chunk.argumentsDelta)
      if (path) return { location: location(this.tools?.find(tool => tool.name === call.name), path) }
      return
    }
    if (chunk.type !== 'block-end') return
    this.calls.delete(chunk.index)
    // A final block may replace the deltas or be the only representation.
    const { block } = chunk
    if (block.type === 'tool-call') return duplicateToolArgument(block.arguments, this.tools?.find(tool => tool.name === block.name))
  }
}
