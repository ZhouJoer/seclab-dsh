/** Card lanes and connectors for the investigation canvas. @module */
import type { InvestigationCard, InvestigationEdge } from './investigation.ts'

/** Card dimensions shared by layout and React Flow. */
export const cardSize = { width: 224, height: 112 }
const rowStride = cardSize.height + 36
const columnStride = cardSize.width + 88
const maxColumnRows = 5

/** Keep replacements and progress in reference order even when updating an older record changed its position. */
function ordered(ids: string[], edges: readonly InvestigationEdge[]) {
  const incoming = new Map(ids.map(id => [id, 0]))
  const outgoing = new Map<string, string[]>()
  for (const { source, target } of edges) {
    if (!incoming.has(source) || !incoming.has(target)) continue
    incoming.set(target, (incoming.get(target) ?? 0) + 1)
    const group = outgoing.get(source) ?? []
    group.push(target)
    outgoing.set(source, group)
  }
  const queue = ids.filter(id => incoming.get(id) === 0)
  for (const source of queue) {
    for (const target of outgoing.get(source) ?? []) {
      const count = (incoming.get(target) ?? 0) - 1
      incoming.set(target, count)
      if (!count) queue.push(target)
    }
  }
  return queue.length === ids.length ? queue : ids
}

/** Place each kind in its own lane, wrapping long lists without covering the next lane.
 * @param cards - visible project cards.
 * @param edges - visible directed references.
 * @returns positions on a common grid, leaving corridors between rows.
 */
export function investigationPositions(cards: readonly InvestigationCard[], edges: readonly InvestigationEdge[]): Map<string, Point> {
  const lanes = ['asset', 'evidence', 'assessment', 'validation', 'finding', 'checkpoint', 'judgment', 'engagement']
  const positions = new Map<string, Point>()
  let column = 0
  for (const lane of lanes) {
    const ids = cards.filter(card => (card.record.kind === 'check' ? card.stage : card.record.kind) === lane).map(card => card.id)
    if (!ids.length) continue
    const rows = Math.min(maxColumnRows, ids.length)
    for (const [index, id] of ordered(ids, edges).entries()) {
      positions.set(id, {
        x: (column + Math.floor(index / rows)) * columnStride,
        y: (index % rows - Math.floor((rows - 1) / 2)) * rowStride,
      })
    }
    column += Math.ceil(ids.length / rows)
  }
  return positions
}

type Point = { x: number; y: number }

/** Choose the sides facing the other card. Skip intermediate cards along the gaps in the grid.
 * @param from - origin of the source card.
 * @param to - origin of the destination card.
 * @returns handle IDs and the edge renderer for React Flow.
 */
export function connector(from: Point, to: Point): { sourceHandle: string; targetHandle: string; type: string } {
  const dx = to.x - from.x
  const dy = to.y - from.y
  if (!dx && Math.abs(dy) === rowStride) return dy > 0
    ? { sourceHandle: 'bottom', targetHandle: 'top', type: 'straight' }
    : { sourceHandle: 'top', targetHandle: 'bottom', type: 'straight' }
  if (!dx) return { sourceHandle: 'right', targetHandle: 'right', type: 'smoothstep' }
  return { sourceHandle: dx > 0 ? 'right' : 'left', targetHandle: dx > 0 ? 'left' : 'right',
    type: Math.abs(dx) > columnStride ? 'corridor' : 'default' }
}

/** Route a long link through the gap adjoining its target row, clear of intermediate cards.
 * @param source - source side midpoint.
 * @param target - target side midpoint.
 * @returns SVG path in flow coordinates.
 */
export function corridorPath(source: Point, target: Point): string {
  const inset = Math.sign(target.x - source.x) * (columnStride - cardSize.width) / 3
  const offset = cardSize.height / 2 + (rowStride - cardSize.height) / 3
  const y = target.y + (source.y > target.y ? 1 : -1) * offset
  return `M ${source.x} ${source.y} H ${source.x + inset} V ${y} H ${target.x - inset} V ${target.y} H ${target.x}`
}
