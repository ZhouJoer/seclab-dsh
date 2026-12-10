/** Dependency traversal for project records whose premises can change. @module */

/** Include each root and all transitive dependents, once per identity.
 * @param roots - invalidated record IDs.
 * @param edges - project-local pairs of record ID and prerequisite IDs.
 * @returns IDs requiring reconsideration, including the roots.
 */
export function dependentIds(roots: Iterable<string>, edges: Iterable<readonly [string, readonly string[]]>): Set<string> {
  const children = new Map<string, string[]>()
  for (const [id, parents] of edges) {
    for (const parent of parents) {
      const list = children.get(parent) ?? []
      list.push(id)
      children.set(parent, list)
    }
  }
  const affected = new Set(roots)
  for (const parent of affected) {
    for (const child of children.get(parent) ?? []) affected.add(child)
  }
  return affected
}
