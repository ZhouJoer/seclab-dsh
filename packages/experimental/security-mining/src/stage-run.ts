/** Snapshot access and slot-output checks for mining extension attempts. */

import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { MiningError } from './error.ts'
import type {
  MiningExtensionOutput,
  MiningExtensionSlot,
  MiningExtensionSnapshotReader,
  MiningSnapshot,
} from './types.ts'

/**
 * Reject output kinds that the fixed slot cannot contribute.
 * @param slot - Locked extension slot.
 * @param output - Schema-validated extension output.
 */
export function assertMiningExtensionOutput(slot: MiningExtensionSlot, output: MiningExtensionOutput): void {
  const expected = slot === 'analysis'
    ? 'analysis-lead'
    : slot === 'validation'
      ? 'validation-result'
      : slot === 'before-review'
        ? 'review-decision'
        : 'supplemental-artifact'
  if (output.kind !== expected) {
    throw new MiningError(
      'MINING_EXTENSION_OUTPUT_INVALID',
      `Mining extension slot '${slot}' cannot emit '${output.kind}'.`,
    )
  }
  if (output.kind === 'supplemental-artifact' && !/^[0-9a-f]{64}$/.test(output.contentDigest)) {
    throw new MiningError('MINING_EXTENSION_OUTPUT_INVALID', 'Mining extension artifact digests must be SHA-256 hex.')
  }
}

/**
 * Create a reader limited to exact files in an immutable snapshot manifest.
 * @param snapshot - Durable immutable snapshot and manifest.
 * @param contentRoot - Optional verified disposable-copy root.
 * @returns reader that validates path, size and digest on every access.
 */
export async function createMiningSnapshotReader(
  snapshot: MiningSnapshot,
  contentRoot?: string,
): Promise<MiningExtensionSnapshotReader> {
  const root = await realpath(contentRoot ?? join(snapshot.directory, 'content'))
  const files = new Map(snapshot.files.map(file => [file.path, file]))
  return {
    id: snapshot.id,
    files: snapshot.files.map(file => ({ ...file })),
    async read(path): Promise<Uint8Array> {
      const expected = files.get(path)
      if (expected === undefined || !safeManifestPath(path)) {
        throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', `Snapshot path '${path}' is not in the verified manifest.`)
      }
      const target = join(root, ...path.split('/'))
      if (!contains(root, target)) {
        throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', `Snapshot path '${path}' escapes the verified root.`)
      }
      const parent = await realpath(dirname(target))
      if (!contains(root, parent)) {
        throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', `Snapshot path '${path}' has an unsafe parent.`)
      }
      const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const data = await handle.readFile()
        const digest = createHash('sha256').update(data).digest('hex')
        if (data.byteLength !== expected.bytes || digest !== expected.sha256) {
          throw new MiningError('MINING_SNAPSHOT_INTEGRITY_FAILED', `Snapshot file '${path}' no longer matches its manifest.`)
        }
        return data
      } finally {
        await handle.close()
      }
    },
  }
}

function safeManifestPath(path: string): boolean {
  const segments = path.split('/')
  return segments.length > 0 && segments.every(segment => segment !== '' && segment !== '.' && segment !== '..')
}

function contains(root: string, target: string): boolean {
  const path = relative(root, target)
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !path.startsWith(sep))
}
