/** Static WebAssembly inventory over a single validated core module. @module */
import { BinaryReader, BinaryReaderState as State, ExternalKind, OperatorCodeNames, SectionCode, bytesToString } from 'wasmparser'
import type { IExportEntry, IFunctionEntry, IImportEntry, IOperatorInformation, ISectionInformation } from 'wasmparser'
import { z } from 'zod'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { AnalysisOperation } from './workbench/model.ts'

const query = z.object({
  offset: z.number().int().nonnegative(), limit: z.number().int().positive(), functionIndex: z.number().int().nonnegative().optional(),
})
const externalKinds = ['function', 'table', 'memory', 'global', 'tag']
const calls = new Set(['call', 'call_indirect', 'call_ref', 'return_call', 'return_call_indirect', 'return_call_ref'])

interface WasmPage {
  entries: JsonValue[]
  incomplete: boolean
  coverage: { importedFunctions: number; definedFunctions: number; offset: number; total: number }
}

function instruction(op: IOperatorInformation, operator: string, offset: number, size: number): JsonValue {
  const { funcIndex, localIndex, globalIndex, typeIndex, tableIndex, memoryAddress, brDepth, literal } = op
  return { offset, size, operator,
    ...(funcIndex !== undefined && { functionIndex: funcIndex }),
    ...(calls.has(operator) && funcIndex === undefined && { target: 'unresolved' }),
    ...(typeIndex !== undefined && { typeIndex }), ...(tableIndex !== undefined && { tableIndex }),
    ...(localIndex !== undefined && { localIndex }), ...(globalIndex !== undefined && { globalIndex }),
    ...(brDepth !== undefined && { brDepth }), ...(memoryAddress && { memory: { ...memoryAddress } }),
    ...(literal !== undefined && { literal: String(literal) }) }
}

/** Read a bounded page. Module indices include function imports while body indices start at zero.
 * @param bytes - Original artifact, never compiled or instantiated by this reader.
 * @param request - Validated operation with resolved collection limits.
 * @returns Rows and coverage for the entire query, including rows beyond this page.
 */
export function inspectWasm(bytes: Uint8Array, request: AnalysisOperation): WasmPage {
  const { offset, limit, functionIndex } = query.parse(request.parameters)
  const data = Uint8Array.from(bytes)
  if (!WebAssembly.validate(data)) throw new HarnessError('Expected a valid WebAssembly core module supported by this runtime.', 'INVALID_WASM')
  const reader = new BinaryReader()
  reader.setData(data.buffer, 0, data.length, true)
  const entries: JsonValue[] = []
  let total = 0
  const collect = (row: () => JsonValue) => {
    if (total >= offset && entries.length < limit) entries.push(row())
    total++
  }
  const overview = request.operation === 'wasm.overview'
  const functions = request.operation === 'wasm.functions'
  const types: number[] = []
  let importedFunctions = 0
  let bodyIndex = -1
  let codeOffset = 0
  for (;;) {
    const start = reader.position
    if (!reader.read() || reader.state === State.ERROR)
      throw new HarnessError('Cannot decode WebAssembly at byte ' + String(start) + '. Check the module features.', 'UNSUPPORTED_WASM')
    if (reader.state === State.END_WASM) break
    switch (reader.state) {
      case State.BEGIN_SECTION: {
        const { id } = reader.result as ISectionInformation
        if (id !== SectionCode.Import && id !== SectionCode.Export && id !== SectionCode.Function && id !== SectionCode.Code)
          reader.skipSection()
        break
      }
      case State.IMPORT_SECTION_ENTRY: {
        const item = reader.result as IImportEntry
        if (overview) collect(() => ({ kind: 'import', module: bytesToString(item.module), name: bytesToString(item.field),
          type: externalKinds[item.kind] ?? 'unknown', ...(item.kind === ExternalKind.Function && { functionIndex: importedFunctions }) }))
        if (item.kind === ExternalKind.Function) importedFunctions++
        break
      }
      case State.EXPORT_SECTION_ENTRY: {
        const item = reader.result as IExportEntry
        if (overview) collect(() => ({ kind: 'export', name: bytesToString(item.field), type: externalKinds[item.kind] ?? 'unknown',
          ...item.kind === ExternalKind.Function ? { functionIndex: item.index } : { index: item.index } }))
        break
      }
      case State.FUNCTION_SECTION_ENTRY:
        types.push((reader.result as IFunctionEntry).typeIndex)
        break
      case State.BEGIN_FUNCTION_BODY:
        bodyIndex++
        codeOffset = reader.position
        if (functionIndex !== importedFunctions + bodyIndex) reader.skipFunctionBody()
        break
      case State.END_FUNCTION_BODY: {
        const typeIndex = types[bodyIndex]
        if (typeIndex === undefined) throw new HarnessError('Missing type for WebAssembly function body.', 'UNSUPPORTED_WASM')
        if (functions) collect(() => ({ functionIndex: importedFunctions + bodyIndex, bodyIndex, typeIndex,
          codeOffset, codeBytes: reader.position - codeOffset }))
        break
      }
      case State.CODE_OPERATOR: {
        const op = reader.result as IOperatorInformation
        const operator = OperatorCodeNames[op.code]
        if (!operator) throw new HarnessError('Unsupported WebAssembly instruction at byte ' + String(start), 'UNSUPPORTED_WASM')
        if (request.operation === 'wasm.instructions' || calls.has(operator))
          collect(() => instruction(op, operator, start, reader.position - start))
        break
      }
      default: break // Section boundaries and non-code records do not describe functions or calls.
    }
  }
  if (functionIndex !== undefined && (functionIndex < importedFunctions || functionIndex >= importedFunctions + types.length))
    throw new HarnessError('No defined body for this functionIndex. Select a functionIndex from wasm.functions. Imports have no body.', 'INVALID_ARGS')
  if (offset > total) throw new HarnessError('The offset exceeds the number of matching rows (' + String(total) + ').', 'INVALID_ARGS')
  return { entries, incomplete: false, coverage: { importedFunctions, definedFunctions: types.length, offset, total } }
}
