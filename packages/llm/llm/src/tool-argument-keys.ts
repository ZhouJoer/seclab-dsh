/** Detect ambiguous tool arguments before a provider can discard duplicate JSON members. @module */
import type { StreamChunk, ToolSchema } from './types.ts'

type Frame = { keys: Set<string>; member: string } | {
  index: number
  pending: boolean
  objects: boolean
  maxItems: number
}

/**
 * Track object keys and array item starts without buffering values or inspecting string contents.
 * The adapter's usual JSON parser still owns syntax and complete-value validation.
 */
class ObjectKeys {
  private readonly stack: Frame[] = []
  private inString = false
  private escaped = false
  private expectKey = false
  private key = ''

  check(delta: string, tool?: ToolSchema): ArgumentIssue | undefined {
    for (const ch of delta) {
      if (this.inString) {
        if (this.expectKey) this.key += ch
        if (this.escaped) this.escaped = false
        else if (ch === '\\') this.escaped = true
        else if (ch === '"') this.inString = false
        continue
      }
      const array = this.stack.at(-1)
      if (array && 'index' in array && array.pending && !/\s/.test(ch) && ch !== ']') {
        array.pending = false
        if (array.index >= array.maxItems || (array.objects && ch !== '{')) {
          return { invalidArray: true, location: declaredPath(tool, this.stack, this.stack.length - 1)?.location }
        }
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
          this.stack.push(arrayFrame(declaredPath(tool, this.stack)?.node))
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
          if (frame && 'index' in frame) {
            frame.index++
            frame.pending = true
          }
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
          if (frame.keys.has(name)) return { location: declaredPath(tool, this.stack)?.location }
          frame.keys.add(name)
          break
        }
      }
    }
  }
}

/** Only expose unambiguous identifiers declared by the request schema. Dynamic map keys can contain user data. */
function declaredPath(
  tool: ToolSchema | undefined, stack: readonly Frame[], depth = stack.length,
): { location: string; node: unknown } | undefined {
  if (!tool || !/^[\w-]+$/.test(tool.name)) return
  let node: unknown = tool.parameters
  let result = tool.name
  for (const [index, frame] of stack.entries()) {
    if (index === depth) break
    const part = 'keys' in frame ? frame.member : frame.index
    if (!node || typeof node !== 'object') return
    if (typeof part === 'number') {
      if ('prefixItems' in node || !('items' in node) || Array.isArray(node.items)) return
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
  return { location: result, node }
}

/** Tuple schemas can admit non-object prefixes before homogeneous items. */
function arrayFrame(schema: unknown): Frame {
  let objects = false
  let maxItems = Infinity
  if (schema && typeof schema === 'object' && 'type' in schema && schema.type === 'array') {
    if ('maxItems' in schema && typeof schema.maxItems === 'number' && Number.isSafeInteger(schema.maxItems) && schema.maxItems >= 0)
      maxItems = schema.maxItems
    if (!('prefixItems' in schema) && 'items' in schema) {
      const items = schema.items
      objects = !!items && typeof items === 'object' && 'type' in items && items.type === 'object'
    }
  }
  return { index: 0, pending: true, objects, maxItems }
}

type ArgumentIssue = { location: string | undefined; invalidArray?: true }

/**
 * Check duplicate keys and unambiguous array constraints before JSON parsing.
 * @param raw Complete argument JSON before parsing.
 * @param tool Matching declaration if the provider identifies the call.
 * @returns The first violation, with its location only when the schema identifies it.
 */
export function toolArgumentIssue(raw: string, tool?: ToolSchema): ArgumentIssue | undefined {
  return new ObjectKeys().check(raw, tool)
}

/** Keep independent state for interleaved calls in one adapter attempt. */
export class ToolArgumentKeys {
  private readonly calls = new Map<number, { keys: ObjectKeys; tool?: ToolSchema | undefined }>()

  constructor(private readonly tools?: readonly ToolSchema[]) {}

  /**
   * Track object keys across streamed argument fragments for one tool call.
   * @param chunk Next raw chunk from the adapter.
   * @returns The first violation even when no safe location is available.
   */
  check(chunk: StreamChunk): ArgumentIssue | undefined {
    if (chunk.type === 'tool-call-delta') {
      let call = this.calls.get(chunk.index)
      if (!call) {
        call = { keys: new ObjectKeys() }
        this.calls.set(chunk.index, call)
      }
      if (chunk.name && chunk.name !== call.tool?.name) call.tool = this.tools?.find(tool => tool.name === chunk.name)
      return call.keys.check(chunk.argumentsDelta, call.tool)
    }
    if (chunk.type !== 'block-end') return
    this.calls.delete(chunk.index)
    // A final block may replace the deltas or be the only representation.
    const { block } = chunk
    if (block.type === 'tool-call') return toolArgumentIssue(block.arguments, this.tools?.find(tool => tool.name === block.name))
  }
}
