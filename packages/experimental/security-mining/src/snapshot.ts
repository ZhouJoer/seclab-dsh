/** Immutable source copying with bounded local reads and inert HTTPS Git checkout. */

import { createHash } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { isIP } from 'node:net'
import { devNull } from 'node:os'
import { access, lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SubprocessHandle, SubprocessOutcome, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { MiningError } from './error.ts'
import type {
  MiningCoverageGap, MiningSnapshot, MiningSnapshotFile, MiningSnapshotGitState, MiningSnapshotId, MiningSource,
} from './types.ts'

/** Deployment limits and storage location for immutable source snapshots. */
export interface MiningSnapshotOptions {
  readonly snapshotRoot: string
  readonly allowedGitHosts: readonly string[]
  readonly maxFiles: number
  readonly maxTotalBytes: number
  readonly maxFileBytes: number
  readonly gitCommand: string
  readonly gitTimeoutMs: number
  readonly processOutputBytes: number
  readonly processGraceMs: number
}

/** Process dependency used for inert Git commands. */
export interface MiningSnapshotContext {
  readonly subprocess: SubprocessRuntime
}

interface PreparedSource {
  readonly directory: string
  readonly git?: MiningSnapshotGitState
  readonly gaps: readonly MiningCoverageGap[]
  readonly cleanup?: () => Promise<void>
}

/** Copies selected source into content-addressed immutable directories. */
export class MiningSnapshotter {
  private readonly root: string

  /**
   * @param ctx - Host process service used for Git without a shell.
   * @param options - Snapshot storage, Git allowlist and resource limits.
   */
  constructor(private readonly ctx: MiningSnapshotContext, private readonly options: MiningSnapshotOptions) {
    this.root = resolve(options.snapshotRoot)
    if (!isAbsolute(this.root)) throw new MiningError('MINING_SOURCE_INVALID', 'The snapshot root must be absolute.')
  }

  /**
   * Copy one local directory or allowed HTTPS Git revision into immutable storage.
   * @param source - Source declaration.
   * @param signal - Optional caller cancellation.
   * @returns content-addressed snapshot and explicit coverage gaps.
   */
  async capture(source: MiningSource, signal?: AbortSignal): Promise<MiningSnapshot> {
    signal?.throwIfAborted()
    await mkdir(this.root, { recursive: true })
    const work = await mkdtemp(join(this.root, '.capture-'))
    try {
      const prepared = source.kind === 'git'
        ? await this.prepareGit(source, work, signal)
        : await this.prepareLocal(source, signal)
      try {
        const content = join(work, 'content')
        await mkdir(content)
        const copied = await this.copyTree(prepared.directory, content, signal)
        const gaps = [...prepared.gaps, ...copied.gaps].sort(compareGap)
        const files = copied.files.sort((left, right) => left.path.localeCompare(right.path))
        const id = snapshotId(source, files, gaps, prepared.git)
        const directory = join(this.root, id)
        const snapshot: MiningSnapshot = {
          id,
          source: { ...source },
          directory,
          files,
          coverageGaps: gaps,
          totalBytes: files.reduce((total, file) => total + file.bytes, 0),
          ...prepared.git === undefined ? {} : { git: prepared.git },
          createdAt: Date.now(),
        }
        await writeFile(join(work, 'manifest.json'), JSON.stringify(snapshot, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' })
        await prepared.cleanup?.()
        if (await exists(directory)) {
          await this.removeWork(work)
          return snapshot
        }
        await rename(work, directory)
        return snapshot
      } finally {
        await prepared.cleanup?.()
      }
    } catch (error) {
      await this.removeWork(work)
      throw error
    }
  }

  private async prepareLocal(source: Extract<MiningSource, { kind: 'local-directory' }>, signal?: AbortSignal): Promise<PreparedSource> {
    signal?.throwIfAborted()
    const directory = await realpath(resolve(source.path))
    if (!(await lstat(directory)).isDirectory()) {
      throw new MiningError('MINING_SOURCE_INVALID', `Local mining source '${source.path}' is not a directory.`)
    }
    if (contains(directory, this.root) || contains(this.root, directory)) {
      throw new MiningError('MINING_SNAPSHOT_ROOT_OVERLAP', 'The local source and snapshot root must not contain each other.')
    }
    const git = await this.localGitState(directory, signal)
    return {
      directory,
      ...git === undefined ? {} : { git },
      gaps: [{ kind: 'non-atomic-local-copy', detail: 'The local directory was copied file by file and may have changed during capture.' }],
    }
  }

  private async prepareGit(
    source: Extract<MiningSource, { kind: 'git' }>,
    work: string,
    signal?: AbortSignal,
  ): Promise<PreparedSource> {
    validateGitSource(source, this.options.allowedGitHosts)
    const checkout = join(work, 'checkout')
    const git = await this.ctx.subprocess.resolveExecutable(this.options.gitCommand, undefined, signal)
    await this.git(git, work, ['init', checkout], signal)
    await this.git(git, checkout, ['remote', 'add', 'origin', source.url], signal)
    await this.git(git, checkout, ['fetch', '--depth=1', '--no-tags', 'origin', source.revision], signal)
    await this.git(git, checkout, ['checkout', '--detach', '--no-recurse-submodules', 'FETCH_HEAD'], signal)
    const commit = (await this.git(git, checkout, ['rev-parse', 'HEAD'], signal)).trim()
    const stage = await this.git(git, checkout, ['ls-files', '--stage', '-z'], signal)
    const gaps = stage.split('\0').flatMap((record): MiningCoverageGap[] => {
      if (!record.startsWith('160000 ')) return []
      const tab = record.indexOf('\t')
      const path = tab < 0 ? undefined : record.slice(tab + 1)
      return [{ kind: 'git-submodule', ...path === undefined ? {} : { path }, detail: 'Git submodule contents were not fetched.' }]
    })
    return {
      directory: checkout,
      git: { commit, dirty: false },
      gaps,
      cleanup: async () => { await rm(checkout, { recursive: true, force: true }) },
    }
  }

  private async localGitState(directory: string, signal?: AbortSignal): Promise<MiningSnapshotGitState | undefined> {
    try {
      const marker = await lstat(join(directory, '.git'))
      if (marker.isDirectory()) await lstat(join(directory, '.git', 'HEAD'))
      else if (!marker.isFile()) return undefined
    } catch (_notRepositoryRoot) {
      signal?.throwIfAborted()
      return undefined
    }
    const git = await this.ctx.subprocess.resolveExecutable(this.options.gitCommand, undefined, signal)
    const commit = (await this.git(git, directory, ['rev-parse', 'HEAD'], signal)).trim()
    const status = await this.git(git, directory, ['status', '--porcelain=v1', '--untracked-files=all'], signal)
    return { commit, dirty: status.length > 0 }
  }

  private async git(executable: string, cwd: string, args: readonly string[], signal?: AbortSignal): Promise<string> {
    const deadline = AbortSignal.timeout(this.options.gitTimeoutMs)
    const combined = signal === undefined ? deadline : AbortSignal.any([signal, deadline])
    const safety = [
      '-c', 'core.askPass=', '-c', 'core.hooksPath=', '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false',
      '-c', `safe.directory=${cwd}`,
      '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'http.followRedirects=false',
      '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.required=false',
    ]
    let handle: SubprocessHandle
    try {
      handle = this.ctx.subprocess.spawn({
        argv: [executable, ...safety, ...args],
        cwd,
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: this.options.processOutputBytes },
          stderr: { maxBytes: this.options.processOutputBytes },
        },
        graceMs: this.options.processGraceMs,
        signal: combined,
        env: gitEnvironment(),
      })
    } catch (error) {
      throw new MiningError('MINING_GIT_COMMAND_FAILED', `Git ${args[0] ?? 'command'} could not start.`, { cause: error })
    }
    let outcome: SubprocessOutcome
    try {
      outcome = await handle.done
    } catch (error) {
      signal?.throwIfAborted()
      if (deadline.aborted) {
        throw new MiningError('MINING_GIT_COMMAND_FAILED', `Git ${args[0] ?? 'command'} exceeded ${this.options.gitTimeoutMs}ms.`, { cause: error })
      }
      throw new MiningError('MINING_GIT_COMMAND_FAILED', `Git ${args[0] ?? 'command'} did not produce an exit status.`, { cause: error })
    }
    await handle.waitForExit()
    combined.throwIfAborted()
    const stdout = handle.collected.stdout?.readFrom(0)
    const stderr = handle.collected.stderr?.readFrom(0)
    if (stdout?.lossy || stderr?.lossy) {
      throw new MiningError('MINING_GIT_COMMAND_FAILED', `Git output exceeded ${this.options.processOutputBytes} bytes.`)
    }
    if (outcome.exitCode !== 0) {
      const diagnostic = stderr?.text.trim() || `exit ${String(outcome.exitCode)} (${String(outcome.signal)})`
      throw new MiningError('MINING_GIT_COMMAND_FAILED', `Git ${args[0] ?? 'command'} failed: ${diagnostic}`)
    }
    return stdout?.text ?? ''
  }

  private async copyTree(source: string, destination: string, signal?: AbortSignal): Promise<{
    files: MiningSnapshotFile[]
    gaps: MiningCoverageGap[]
  }> {
    const files: MiningSnapshotFile[] = []
    const gaps: MiningCoverageGap[] = []
    let totalBytes = 0
    const visit = async (directory: string, prefix: string): Promise<void> => {
      signal?.throwIfAborted()
      let entries
      try {
        const canonical = await realpath(directory)
        if (!contains(source, canonical)) {
          gaps.push({ kind: 'symbolic-link', ...prefix === '' ? {} : { path: prefix }, detail: 'A directory escaped the selected source during capture.' })
          return
        }
        entries = (await readdir(directory, { withFileTypes: true })).sort((left, right) => left.name.localeCompare(right.name))
      } catch (error) {
        gaps.push({ kind: 'unreadable-entry', ...prefix === '' ? {} : { path: prefix }, detail: String(error) })
        return
      }
      for (const entry of entries) {
        signal?.throwIfAborted()
        const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
        if (entry.name === '.git') {
          gaps.push({ kind: 'vcs-metadata', path, detail: 'Git administrative data is excluded from source review.' })
          continue
        }
        const absolute = join(directory, entry.name)
        let info
        try {
          info = await lstat(absolute)
        } catch (error) {
          gaps.push({ kind: 'unreadable-entry', path, detail: String(error) })
          continue
        }
        if (info.isSymbolicLink()) {
          gaps.push({ kind: 'symbolic-link', path, detail: 'Symbolic links are recorded but not followed.' })
          continue
        }
        if (info.isDirectory()) {
          await mkdir(join(destination, ...path.split('/')), { recursive: true })
          await visit(absolute, path)
          continue
        }
        if (!info.isFile()) {
          gaps.push({ kind: 'special-file', path, detail: 'Only regular files are copied into a source snapshot.' })
          continue
        }
        if (files.length >= this.options.maxFiles) {
          gaps.push({ kind: 'file-count-limit', path, detail: `Snapshot file limit ${this.options.maxFiles} was reached.` })
          continue
        }
        if (info.size > this.options.maxFileBytes) {
          gaps.push({ kind: 'file-too-large', path, detail: `File has ${info.size} bytes; limit is ${this.options.maxFileBytes}.` })
          continue
        }
        if (totalBytes + info.size > this.options.maxTotalBytes) {
          gaps.push({ kind: 'total-size-limit', path, detail: `Snapshot byte limit ${this.options.maxTotalBytes} was reached.` })
          continue
        }
        try {
          const sourceFile = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW)
          let data: Buffer
          let opened: Stats
          try {
            opened = await sourceFile.stat()
            if (!opened.isFile()) {
              gaps.push({ kind: 'special-file', path, detail: 'The entry stopped being a regular file during capture.' })
              continue
            }
            data = await sourceFile.readFile()
          } finally {
            await sourceFile.close()
          }
          if (data.byteLength > this.options.maxFileBytes) {
            gaps.push({ kind: 'file-too-large', path, detail: `File grew to ${data.byteLength} bytes; limit is ${this.options.maxFileBytes}.` })
            continue
          }
          if (totalBytes + data.byteLength > this.options.maxTotalBytes) {
            gaps.push({ kind: 'total-size-limit', path, detail: `Snapshot byte limit ${this.options.maxTotalBytes} was reached.` })
            continue
          }
          const target = join(destination, ...path.split('/'))
          await mkdir(dirname(target), { recursive: true })
          await writeFile(target, data, { flag: 'wx', mode: opened.mode })
          const file = {
            path,
            bytes: data.byteLength,
            sha256: createHash('sha256').update(data).digest('hex'),
            executable: (opened.mode & 0o111) !== 0,
          }
          files.push(file)
          totalBytes += data.byteLength
          if (data.subarray(0, 120).toString('utf8').startsWith('version https://git-lfs.github.com/spec/v1\n')) {
            gaps.push({ kind: 'git-lfs-pointer', path, detail: 'Git LFS object content was not downloaded.' })
          }
        } catch (error) {
          gaps.push({ kind: 'unreadable-entry', path, detail: String(error) })
        }
      }
    }
    await visit(source, '')
    return { files, gaps }
  }

  private async removeWork(work: string): Promise<void> {
    if (!contains(this.root, work) || work === this.root) {
      throw new MiningError('MINING_SOURCE_INVALID', 'Refusing to remove a snapshot staging path outside its root.')
    }
    await rm(work, { recursive: true, force: true })
  }
}

function validateGitSource(source: Extract<MiningSource, { kind: 'git' }>, allowedHosts: readonly string[]): void {
  let parsed: URL
  try {
    parsed = new URL(source.url)
  } catch (error) {
    throw new MiningError('MINING_SOURCE_INVALID', `Git source URL is invalid: ${source.url}`, { cause: error })
  }
  const host = parsed.hostname.toLowerCase()
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '' || parsed.port !== ''
    || parsed.search !== '' || parsed.hash !== '' || isIP(host) !== 0 || host === 'localhost' || host.endsWith('.localhost')) {
    throw new MiningError('MINING_SOURCE_INVALID', 'Git sources require an HTTPS URL without credentials, port, query, fragment, or local/IP host.')
  }
  if (!allowedHosts.map(candidate => candidate.toLowerCase()).includes(host)) {
    throw new MiningError('MINING_SOURCE_INVALID', `Git host '${host}' is not in allowedGitHosts.`)
  }
  if (source.revision.length === 0 || source.revision.startsWith('-') || /\s/u.test(source.revision)) {
    throw new MiningError('MINING_SOURCE_INVALID', 'Git revision must be non-empty, contain no whitespace, and not begin with a dash.')
  }
}

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch (_absent) {
    return false
  }
}

function snapshotId(
  source: MiningSource,
  files: readonly MiningSnapshotFile[],
  gaps: readonly MiningCoverageGap[],
  git: MiningSnapshotGitState | undefined,
): MiningSnapshotId {
  const digest = createHash('sha256').update(JSON.stringify({ source, files, gaps, git })).digest('hex')
  return brandString<MiningSnapshotId>(`sha256-${digest}`)
}

function compareGap(left: MiningCoverageGap, right: MiningCoverageGap): number {
  return (left.path ?? '').localeCompare(right.path ?? '') || left.kind.localeCompare(right.kind)
}

function gitEnvironment(): NodeJS.ProcessEnv {
  const inherited = Object.fromEntries(
    Object.keys(process.env).filter(name => name.toUpperCase().startsWith('GIT_')).map(name => [name, undefined]),
  )
  return {
    ...inherited,
    GIT_ALLOW_PROTOCOL: 'https',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : devNull,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    SSH_ASKPASS_REQUIRE: 'never',
    GCM_INTERACTIVE: 'never',
    GIT_LFS_SKIP_SMUDGE: '1',
    GIT_LITERAL_PATHSPECS: '1',
  }
}
