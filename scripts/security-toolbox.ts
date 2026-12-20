/** Preview reviewed toolbox changes or bootstrap the project mining environment. @module */
import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { execa } from 'execa'
import { withFileLock, writeFileAtomic } from '../packages/util/atomic-write/src/index.ts'
import { validateSecurityEnvironments } from '../packages/experimental/security-analysis/src/security-environment-config.ts'
import type { SecurityEnvironment } from '../packages/experimental/security-analysis/src/workbench/providers.ts'
import { manageSecurityTools } from './security-tools.ts'
import { readSecurityEnvironments } from './security-tools-config.ts'

const DEFAULT_MINING_BASE = 'kalilinux/kali-last-release@sha256:e52af877764829e76fb27a3e1ff986e3359e73da70e2fd357a83c0eb4566fd12'
const DEFAULT_MINING_TAG = 'dsh-security-toolbox:mining'
const MINING_PACKAGES = 'python3 git build-essential cmake clang llvm cppcheck pkg-config autoconf automake libtool ca-certificates'
const IMAGE_ID = /^sha256:[a-f0-9]{64}$/u

interface ToolboxCommandResult { stdout: string }
interface ToolboxCommandOptions { capture?: boolean }

/** Process adapter used by the bootstrap and its command-level tests. */
export interface ToolboxCommandRunner {
  /** Run one command without a shell and reject when it fails. */
  run(command: string, args: readonly string[], options?: ToolboxCommandOptions): Promise<ToolboxCommandResult>
}

const commandRunner: ToolboxCommandRunner = {
  async run(command, args, options) {
    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([name]) => !/(?:KEY|SECRET|TOKEN|PASSWORD)/iu.test(name)))
    if (options?.capture) {
      const result = await execa(command, args, { cwd: resolve(import.meta.dirname, '..'), env, extendEnv: false })
      return { stdout: result.stdout }
    }
    await execa(command, args, { cwd: resolve(import.meta.dirname, '..'), env, extendEnv: false, stdio: 'inherit' })
    return { stdout: '' }
  },
}

function miningTools(docker: string): SecurityEnvironment['tools'] {
  const source = 'Project mining bootstrap; image self-check passed'
  return [
    { id: 'docker', command: docker, versionArgs: ['--version'], source: 'Operator-installed Docker' },
    { id: 'python', command: '/usr/bin/python3', versionArgs: ['--version'], source },
    { id: 'git', command: '/usr/bin/git', versionArgs: ['--version'], source },
    { id: 'cmake', command: '/usr/bin/cmake', versionArgs: ['--version'], source },
    { id: 'make', command: '/usr/bin/make', versionArgs: ['--version'], source },
    { id: 'gcc', command: '/usr/bin/gcc', versionArgs: ['--version'], source },
    { id: 'clang', command: '/usr/bin/clang', versionArgs: ['--version'], source },
    { id: 'pkg-config', command: '/usr/bin/pkg-config', versionArgs: ['--version'], source },
    { id: 'cppcheck', command: '/usr/bin/cppcheck', versionArgs: ['--version'], source },
    { id: 'sh', command: '/usr/bin/sh', versionArgs: ['-c', 'echo ready'], source },
  ]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

async function saveMiningEnvironment(path: string, environment: SecurityEnvironment): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await withFileLock(path, async () => {
    let text: string | undefined
    try { text = await readFile(path, 'utf8') } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const parsed: unknown = text === undefined ? { environments: [] } : JSON.parse(text)
    if (!isRecord(parsed) || !isUnknownArray(parsed.environments))
      throw new Error(`${path}: expected an object with an environments array`)
    const current = text === undefined ? { environments: [] } : readSecurityEnvironments(path)
    const environments = current.environments.filter(item => item.id !== environment.id)
    validateSecurityEnvironments([...environments, environment])
    const declared = parsed.environments.filter((item: unknown) => !isRecord(item) || item.id !== environment.id)
    const next = { ...parsed, environments: [...declared, environment] }
    await writeFileAtomic(path, JSON.stringify(next, null, 2) + '\n', { mode: 0o600, dirMode: 0o700 })
  })
}

/** Build, verify and select the project-owned C source mining image.
 * The workspace defaults to the repository root and must be an existing directory.
 * @param args - optional Docker command, image/base selections, platform, workspace and environment file.
 * @param runner - shell-free command adapter; tests supply a deterministic implementation.
 * @returns completion after the immutable image ID is saved to the project environment file.
 */
export async function bootstrapMiningToolbox(args: string[], runner: ToolboxCommandRunner = commandRunner): Promise<void> {
  const { values } = parseArgs({ args, options: {
    tag: { type: 'string', default: DEFAULT_MINING_TAG },
    base: { type: 'string', default: DEFAULT_MINING_BASE },
    docker: { type: 'string', default: 'docker' }, environments: { type: 'string' },
    platform: { type: 'string' }, workspace: { type: 'string' }, help: { type: 'boolean' },
  } })
  if (values.help) {
    console.log('pnpm security:toolbox bootstrap-mining [--docker COMMAND] [--tag IMAGE] [--base IMAGE@sha256:DIGEST] [--platform PLATFORM] [--workspace DIRECTORY] [--environments FILE]\nBuild and self-test the project C source mining image, then save its immutable image ID and workspace as the mining environment. The workspace defaults to the repository root and must already exist. Docker must already be installed and running.')
    return
  }
  if (!values.docker.trim()) throw new Error('--docker requires a command or absolute executable path')
  if (!values.tag.trim()) throw new Error('--tag requires a local image tag')
  if (!values.base.includes('@sha256:')) throw new Error('--base requires an immutable image digest')
  const root = resolve(import.meta.dirname, '..')
  const context = join(root, 'packages/experimental/security-analysis/resources/toolbox')
  const environments = resolve(values.environments ?? join(root, '.dsh/security-environments.json'))
  if (values.workspace !== undefined && !values.workspace.trim()) throw new Error('--workspace requires a directory')
  const workspace = resolve(values.workspace ?? root)
  const workspaceEntry = await stat(workspace).catch((error: unknown) => {
    throw new Error(`--workspace directory is unavailable: ${workspace}`, { cause: error })
  })
  if (!workspaceEntry.isDirectory()) throw new Error(`--workspace requires a directory: ${workspace}`)
  const buildArgs = ['build', '--build-arg', `BASE_IMAGE=${values.base}`, '--build-arg', 'TOOLBOX_MODE=mining',
    '--build-arg', `TOOLBOX_PACKAGES=${MINING_PACKAGES}`, '--tag', values.tag]
  if (values.platform) buildArgs.push('--platform', values.platform)
  buildArgs.push(context)
  console.log(`Building mining image ${values.tag} from ${values.base}.`)
  await runner.run(values.docker, buildArgs)
  console.log('Running the mining image capability check.')
  await runner.run(values.docker, ['run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--tmpfs=/tmp:rw,exec,nosuid,size=64m', '--entrypoint=/usr/bin/python3',
    values.tag, '/opt/dsh-toolbox/inspect-mining.py', '120'])
  const inspected = await runner.run(values.docker,
    ['image', 'inspect', '--format={{.Id}}', values.tag], { capture: true })
  const image = inspected.stdout.trim()
  if (!IMAGE_ID.test(image)) throw new Error(`Docker returned an invalid image ID for ${values.tag}; no environment changes were saved`)
  await saveMiningEnvironment(environments, { id: 'mining', kind: 'docker', label: 'C source audit', cwd: workspace,
    image, tools: miningTools(values.docker) })
  console.log(`Saved self-tested mining image ${image} to ${environments}. Restart the security profile to apply it.`)
}

/** Resolve the toolbox convenience command without building or selecting an image.
 * @param args - configured Docker environment, package group and optional project files.
 * @returns completion after printing the immutable reviewed installation plan.
 */
export async function previewSecurityToolbox(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: {
    group: { type: 'string', default: 'kali-web' }, environment: { type: 'string' },
    environments: { type: 'string' }, config: { type: 'string' }, base: { type: 'string' },
    limits: { type: 'string' }, help: { type: 'boolean' },
  } })
  if (values.help) {
    console.log('pnpm security:toolbox --environment ID [--group kali-web|kali-reverse|kali-firmware|kali-network] [--environments FILE] [--config FILE] [--base kalilinux/kali-last-release] [--limits FILE]\nPreview the selected Kali package group. Choose the shared root with security:tools install-root DIRECTORY, then apply the returned plan with security:tools install-apply PLAN --digest DIGEST --request-id ID [--confirm ID]. This command does not install packages or switch the selected image.\n\npnpm security:toolbox bootstrap-mining --help\nBuild, verify and select the project C source mining image with an existing Docker installation.')
    return
  }
  if (!['kali-web', 'kali-reverse', 'kali-firmware', 'kali-network'].includes(values.group)) throw new Error('Select a registered Kali group with --group; use --help.')
  if (!values.environment) throw new Error('Select a configured Docker environment with --environment ID; use --help.')
  const forwarded = ['install-preview', values.group, '--environment', values.environment]
  for (const name of ['environments', 'config', 'limits'] as const) if (values[name]) forwarded.push('--' + name, values[name])
  if (values.base) forwarded.push('--option', 'base=' + values.base)
  await manageSecurityTools(forwarded)
}

/** Dispatch the toolbox preview or the explicit project mining bootstrap. */
export async function manageSecurityToolbox(args: string[]): Promise<void> {
  if (args[0] === 'bootstrap-mining') {
    await bootstrapMiningToolbox(args.slice(1))
    return
  }
  await previewSecurityToolbox(args)
}

if (import.meta.main) {
  try { await manageSecurityToolbox(process.argv.slice(2)) } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
