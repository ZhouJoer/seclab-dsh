/** Immutable host-owned evidence files and measured sample imports. @module */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, realpath, stat, link, unlink, rm } from 'node:fs/promises'
import { isAbsolute, join, relative, sep, dirname, resolve } from 'node:path'
import type { Artifact, FileAsset, SecurityRecord } from './model.ts'

/** Observes one imported file's bytes while they are in memory. */
export type ArtifactInspector<T> = (bytes: Buffer) => T

/** Host-owned evidence storage; filenames are SHA-256 digests, never model paths. */
export class ArtifactStore {
  constructor(
    private readonly root: string,
    private readonly maxBytes: number,
  ) {}
  /**
   * Save complete bytes before publishing their evidence reference.
   * @param bytes - original bytes.
   * @param mediaType - content type.
   * @returns immutable content metadata.
   */
  async put(bytes: Uint8Array, mediaType: string): Promise<Artifact> {
    if (bytes.byteLength > this.maxBytes) throw new Error('Artifact exceeds the configured byte limit')
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const directory = join(this.root, 'artifacts')
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const path = join(directory, sha256)
    const temporary = join(directory, '.' + randomUUID())
    const handle = await open(temporary, 'wx', 0o600)
    try {
      try {
        await handle.writeFile(bytes)
        await handle.sync()
      } finally {
        await handle.close()
      }
      try {
        await link(temporary, path)
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
        const existing = await readFile(path)
        if (createHash('sha256').update(existing).digest('hex') !== sha256)
          throw new Error('Stored artifact is corrupt')
      }
    } finally {
      await unlink(temporary)
    }
    return { sha256, size: bytes.byteLength, mediaType }
  }
  /**
   * Read verified content without interpreting it as instructions.
   * @param artifact - committed metadata.
   * @returns bytes matching the recorded digest and size.
   */
  async read(artifact: Artifact): Promise<Buffer> {
    if (!/^[a-f0-9]{64}$/u.test(artifact.sha256)) throw new Error('Invalid artifact digest')
    const bytes = await readFile(join(this.root, 'artifacts', artifact.sha256))
    if (bytes.byteLength !== artifact.size || createHash('sha256').update(bytes).digest('hex') !== artifact.sha256) {
      throw new Error('Artifact identity mismatch')
    }
    return bytes
  }
  /** Remove an unshared artifact from a durable deletion plan.
   * @param sha256 - validated content digest owned by the artifact store.
   * @returns completion after unlinking; a missing file is already cleaned up. */
  async remove(sha256: string): Promise<void> {
    if (!/^[a-f0-9]{64}$/u.test(sha256)) throw new Error('Invalid artifact digest')
    try { await unlink(join(this.root, 'artifacts', sha256)) } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
  }
  /**
   * Import a regular file inside an operator-approved root.
   * @param path - absolute selected sample path.
   * @param roots - deployment-owned import roots.
   * @returns measured bytes and detected format.
   */
  async import(path: string, roots: readonly string[]): Promise<{ artifact: Artifact; format: FileAsset['format'] }> {
    if (!isAbsolute(path)) throw new Error('Select an absolute sample path')
    const resolved = await realpath(path)
    const approved = await Promise.all(roots.map(root => realpath(root)))
    if (
      !approved.some((root) => {
        const tail = relative(root, resolved)
        return tail !== '..' && !tail.startsWith('..' + sep) && !isAbsolute(tail)
      })
    )
      throw new Error('Sample is outside the configured import roots')
    const handle = await open(resolved, 'r')
    try {
      const before = await handle.stat()
      if (!before.isFile() || before.size > this.maxBytes)
        throw new Error('Sample must be a regular file within the byte limit')
      const bytes = Buffer.alloc(before.size)
      let offset = 0
      while (offset < bytes.length) {
        const read = await handle.read(bytes, offset, bytes.length - offset, offset)
        if (read.bytesRead === 0) throw new Error('Sample changed during import')
        offset += read.bytesRead
      }
      const after = await handle.stat()
      const current = await stat(resolved)
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== current.ino) {
        throw new Error('Sample changed during import')
      }
      const format = detectFileFormat(bytes, path)
      return { artifact: await this.put(bytes, 'application/octet-stream'), format }
    } finally {
      await handle.close()
    }
  }
  /**
   * Import many files of one source tree with bounded concurrency and without per-file flushing.
   * Source snapshots are re-importable from their origin and never serve as evidence, so they skip the
   * durability cost that `put` applies to evidence. Each member still gets a content-addressed, verified artifact.
   * @param files - absolute regular files inside `root`.
   * @param root - the single approved root every file must resolve into.
   * @param concurrency - maximum files in flight.
   * @param inspect - observes each file's bytes while they are in memory, so nothing is retained after a member is stored.
   * @returns one artifact and its inspect result per input, in input order.
   */
  async importSweep<T>(
    files: readonly string[], root: string, inspect: ArtifactInspector<T>, concurrency: number = 16,
  ): Promise<{ artifact: Artifact; inspected: T }[]> {
    if (!isAbsolute(root)) throw new Error('Select an absolute source directory')
    const approved = await realpath(root)
    const results = new Map<number, { artifact: Artifact; inspected: T }>()
    // Each queued item carries its position, so a worker never indexes the queue.
    const queue = files.map((file, index) => ({ file, index }))
    const directory = join(this.root, 'artifacts')
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const worker = async (): Promise<void> => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
        const resolved = await realpath(item.file)
        const tail = relative(approved, resolved)
        if (tail === '..' || tail.startsWith('..' + sep) || isAbsolute(tail)) throw new Error('Sample is outside the configured import roots')
        const bytes = await readFile(resolved)
        if (bytes.byteLength > this.maxBytes) throw new Error('Sample must be a regular file within the byte limit')
        const inspected = inspect(bytes)
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        const path = join(directory, sha256)
        const temporary = join(directory, '.' + randomUUID())
        const handle = await open(temporary, 'wx', 0o600)
        try {
          await handle.writeFile(bytes)
        } finally {
          await handle.close()
        }
        try {
          await link(temporary, path)
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
          const existing = await readFile(path)
          if (createHash('sha256').update(existing).digest('hex') !== sha256) throw new Error('Stored artifact is corrupt')
        } finally {
          await unlink(temporary)
        }
        results.set(item.index, { artifact: { sha256, size: bytes.byteLength, mediaType: 'application/octet-stream' }, inspected })
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, () => worker()))
    return files.map((_, index) => {
      const result = results.get(index)
      if (!result) throw new Error('Source sweep left a member unimported')
      return result
    })
  }
  /**
   * Materialize a verified artifact for a provider into a private run directory.
   * @param artifact - content to materialize.
   * @returns path whose parent directory belongs to this provider invocation.
   */
  async materialize(artifact: Artifact): Promise<string> {
    const directory = join(this.root, 'runs', randomUUID())
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const path = join(directory, 'input')
    const handle = await open(path, 'wx', 0o600)
    try {
      await handle.writeFile(await this.read(artifact))
    } finally {
      await handle.close()
    }
    return path
  }
  /**
   * Remove one owned provider directory after checking its resolved location.
   * @param path - input path returned by materialize.
   * @returns completion after its private run directory is removed.
   */
  async release(path: string): Promise<void> {
    const runs = await realpath(join(this.root, 'runs'))
    const directory = await realpath(dirname(path))
    const tail = relative(runs, directory)
    if (
      isAbsolute(tail) ||
      tail.includes(sep) ||
      !/^[a-f0-9-]{36}$/u.test(tail) ||
      resolve(directory) === resolve(runs)
    ) {
      throw new Error('Refusing cleanup outside an owned run directory')
    }
    await rm(directory, { recursive: true, force: true })
  }
}

/** Find the artifacts named directly by a record, excluding source-manifest members.
 * @param record - one record within the caller's scope.
 * @returns direct file, evidence, script or report references.
 */
export function recordArtifacts(record: SecurityRecord): Artifact[] {
  if ((record.kind === 'asset' || record.kind === 'evidence' || record.kind === 'legacy') && 'artifact' in record.value)
    return [record.value.artifact]
  if (record.kind === 'plan' && record.value.operation.script) return [record.value.operation.script]
  if (record.kind !== 'report') return []
  const { markdown, findingsMarkdown, recommendationsMarkdown, json } = record.value
  return [markdown, findingsMarkdown, recommendationsMarkdown, json].filter(artifact => artifact !== undefined)
}

/** Recognize supported binary headers without executing the selected content.
 * @param bytes - original file bytes.
 * @param name - selected filename, used to distinguish APK and JAR archives.
 * @returns supported format or other for unidentified content.
 */
export function detectFileFormat(bytes: Buffer, name: string): FileAsset['format'] {
  if (bytes.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) return 'elf'
  if (bytes.subarray(0, 2).toString() === 'MZ') return 'pe'
  if (bytes.subarray(0, 4).toString() === 'dex\n') return 'dex'
  if (bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && name.toLowerCase().endsWith('.apk')) return 'apk'
  if ([0x04034b50, 0x06054b50].some(signature => bytes.length >= 4 && bytes.readUInt32LE(0) === signature)
    && name.toLowerCase().endsWith('.jar')) return 'jar'
  return 'other'
}

/** Identify classic PCAP or PCAPNG container signatures without decoding packets.
 * @param bytes - original file bytes.
 * @returns whether a capture header is present; validity still requires the decoder.
 */
export function isPacketCapture(bytes: Uint8Array): boolean {
  return ['d4c3b2a1', 'a1b2c3d4', '4d3cb2a1', 'a1b23c4d', '0a0d0d0a'].includes(Buffer.from(bytes.subarray(0, 4)).toString('hex'))
}
