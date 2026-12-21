/** Non-authoritative checks on comparable visible rows of a single completed measurement. @module */

function measurement(line: string, group: string | undefined): [string, string] | undefined {
  if (line.startsWith('{') && line.endsWith('}')) {
    let row: unknown
    try { row = JSON.parse(line) }
    catch (_invalidJson) { return /* Ordinary console text need not be JSON. */ }
    if (row && typeof row === 'object' && Object.hasOwn(row, 'input') && Object.hasOwn(row, 'output')) {
      const { input, output, context } = row as Record<string, unknown>
      const comparableContext = Object.hasOwn(row, 'context') ? context : group
      return ['json:' + JSON.stringify([comparableContext, input]), JSON.stringify(output)]
    }
    return
  }
  const separator = /\s(?:=>|->|→)\s/u.exec(line)
  if (!separator) return
  const label = line.slice(0, separator.index).trim()
  const result = line.slice(separator.index + separator[0].length).trim()
  if (label && result) return [JSON.stringify([group, separator[0].trim(), label]), result]
}

function comparisonGroup(line: string): string | undefined {
  return /^={3,}\s*(\S(?:.*?\S)?)\s*={3,}$/u.exec(line)?.[1]
}

/**
 * Locate a repeated input label with differing output in one explicit comparison context. A `=== group ===` heading
 * scopes following plain rows, while JSON rows may carry a `context` field. Other JSON fields remain diagnostic only.
 * @param stdout Complete text from one successful foreground run.
 * @returns One-based row numbers only. No untrusted labels or results enter the reminder.
 */
export function differingRows(stdout: string): [number, number] | undefined {
  const seen = new Map<string, { line: number; output: string }>()
  let group: string | undefined
  for (const [index, line] of stdout.split('\n').entries()) {
    const content = line.trim()
    const heading = comparisonGroup(content)
    if (heading !== undefined) {
      group = heading
      continue
    }
    const pair = measurement(content, group)
    if (!pair) continue
    const [input, output] = pair
    const earlier = seen.get(input)
    if (earlier && earlier.output !== output) return [earlier.line, index + 1]
    if (!earlier) seen.set(input, { line: index + 1, output })
  }
}
