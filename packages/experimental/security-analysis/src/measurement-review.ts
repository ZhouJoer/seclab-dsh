/** Non-authoritative checks on the visible rows of a single completed measurement. @module */

function measurement(line: string): [string, string] | undefined {
  if (line.startsWith('{') && line.endsWith('}')) {
    let row: unknown
    try { row = JSON.parse(line) }
    catch (_invalidJson) { return /* Ordinary console text need not be JSON. */ }
    if (row && typeof row === 'object' && Object.hasOwn(row, 'input') && Object.hasOwn(row, 'output')) {
      const { input, output } = row as Record<string, unknown>
      return ['json:' + JSON.stringify(input), JSON.stringify(output)]
    }
    return
  }
  const separator = /\s(?:=>|->|→)\s/u.exec(line)
  if (!separator) return
  const label = line.slice(0, separator.index).trim()
  const result = line.slice(separator.index + separator[0].length).trim()
  if (label && result) return [separator[0].trim() + label, result]
}

/**
 * Locate a repeated input label with differing output. Labels cannot establish equivalent experimental conditions.
 * @param stdout Complete text from one successful foreground run.
 * @returns One-based row numbers only. No untrusted labels or results enter the reminder.
 */
export function differingRows(stdout: string): [number, number] | undefined {
  const seen = new Map<string, { line: number; output: string }>()
  for (const [index, line] of stdout.split('\n').entries()) {
    const pair = measurement(line.trim())
    if (!pair) continue
    const [input, output] = pair
    const earlier = seen.get(input)
    if (earlier && earlier.output !== output) return [earlier.line, index + 1]
    if (!earlier) seen.set(input, { line: index + 1, output })
  }
}
