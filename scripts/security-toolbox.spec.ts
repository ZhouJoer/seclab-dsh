/** The toolbox convenience entry never invokes a container build without a reviewed plan. @module */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { bootstrapMiningToolbox, previewSecurityToolbox } from './security-toolbox.ts'
import type { ToolboxCommandRunner } from './security-toolbox.ts'

function fakeRunner(imageId = 'sha256:' + 'a'.repeat(64)): { runner: ToolboxCommandRunner; calls: Array<{ command: string; args: readonly string[] }> } {
  const calls: Array<{ command: string; args: readonly string[] }> = []
  return { calls, runner: { async run(command, args) {
    calls.push({ command, args })
    return { stdout: args[0] === 'image' ? imageId + '\n' : '' }
  } } }
}

it('requires a configured environment and rejects unknown package groups before installation management', async () => {
  await expect(previewSecurityToolbox([])).rejects.toThrow('--environment')
  await expect(previewSecurityToolbox(['--environment', 'test', '--group', 'arbitrary-package'])).rejects.toThrow('registered Kali group')
})

it('documents preview, shared root and explicit digest-confirmed application', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    await previewSecurityToolbox(['--help'])
    expect(log.mock.calls[0]?.[0]).toMatchInlineSnapshot(`
      "pnpm security:toolbox --environment ID [--group kali-web|kali-reverse|kali-firmware|kali-network] [--environments FILE] [--config FILE] [--base kalilinux/kali-last-release] [--limits FILE]
      Preview the selected Kali package group. Choose the shared root with security:tools install-root DIRECTORY, then apply the returned plan with security:tools install-apply PLAN --digest DIGEST --request-id ID [--confirm ID]. This command does not install packages or switch the selected image.

      pnpm security:toolbox bootstrap-mining --help
      Build, verify and select the project C source mining image with an existing Docker installation."
    `)
  } finally { log.mockRestore() }
})

it('documents the configurable mining workspace', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    await bootstrapMiningToolbox(['--help'])
    expect(log.mock.calls[0]?.[0]).toMatchInlineSnapshot(`
      "pnpm security:toolbox bootstrap-mining [--docker COMMAND] [--tag IMAGE] [--base IMAGE@sha256:DIGEST] [--platform PLATFORM] [--workspace DIRECTORY] [--environments FILE]
      Build and self-test the project C source mining image, then save its immutable image ID and workspace as the mining environment. The workspace defaults to the repository root and must already exist. Docker must already be installed and running."
    `)
  } finally { log.mockRestore() }
})

it('builds and checks the mining image before preserving other project environments', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-toolbox-'))
  const environments = join(directory, 'security-environments.json')
  const original = {
    environments: [{ id: 'local', kind: 'local', label: 'Local', cwd: '.', tools: [] }],
    defaultEnvironmentIds: ['local'],
    httpEnvironmentId: 'local',
  }
  await writeFile(environments, JSON.stringify(original, null, 2) + '\n')
  const { runner, calls } = fakeRunner()
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    await bootstrapMiningToolbox(['--docker', 'docker-test', '--tag', 'dsh-test:mining', '--workspace', directory,
      '--environments', environments], runner)
    expect(calls.map(call => call.args[0])).toEqual(['build', 'run', 'image'])
    expect(calls[0]).toMatchObject({ command: 'docker-test' })
    expect(calls[0]?.args).toContain('TOOLBOX_MODE=mining')
    expect(calls[1]?.args).toContain('--network=none')
    expect(calls[1]?.args).toContain('--tmpfs=/tmp:rw,exec,nosuid,size=64m')
    const saved = JSON.parse(await readFile(environments, 'utf8')) as typeof original & { environments: Array<Record<string, unknown>> }
    expect(saved.defaultEnvironmentIds).toEqual(['local'])
    expect(saved.httpEnvironmentId).toBe('local')
    expect(saved.environments[0]?.cwd).toBe('.')
    expect(saved.environments[1]).toMatchObject({ id: 'mining', kind: 'docker', cwd: directory,
      image: 'sha256:' + 'a'.repeat(64) })
    expect((saved.environments[1]?.tools as Array<{ id: string }>).map(tool => tool.id))
      .toEqual(['docker', 'python', 'git', 'cmake', 'make', 'gcc', 'clang', 'pkg-config', 'cppcheck', 'sh'])
  } finally {
    log.mockRestore()
    await rm(directory, { recursive: true, force: true })
  }
})

it('rejects an unavailable mining workspace before building or changing configuration', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-toolbox-'))
  const environments = join(directory, 'security-environments.json')
  const original = '{"environments":[]}\n'
  await writeFile(environments, original)
  const { runner, calls } = fakeRunner()
  try {
    await expect(bootstrapMiningToolbox(['--workspace', join(directory, 'missing'), '--environments', environments], runner))
      .rejects.toThrow('--workspace directory is unavailable')
    expect(calls).toEqual([])
    expect(await readFile(environments, 'utf8')).toBe(original)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('does not change the environment file when Docker returns an invalid image ID', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-toolbox-'))
  const environments = join(directory, 'security-environments.json')
  const original = '{"environments":[]}\n'
  await writeFile(environments, original)
  const { runner } = fakeRunner('dsh-test:mining')
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    await expect(bootstrapMiningToolbox(['--environments', environments], runner)).rejects.toThrow('invalid image ID')
    expect(await readFile(environments, 'utf8')).toBe(original)
  } finally {
    log.mockRestore()
    await rm(directory, { recursive: true, force: true })
  }
})

it('does not inspect or save an image when its capability check fails', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-toolbox-'))
  const environments = join(directory, 'security-environments.json')
  const original = '{"environments":[]}\n'
  await writeFile(environments, original)
  const calls: string[] = []
  const runner: ToolboxCommandRunner = { async run(_command, args) {
    calls.push(args[0] ?? '')
    if (args[0] === 'run') throw new Error('Cppcheck analysis probe failed')
    return { stdout: '' }
  } }
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    await expect(bootstrapMiningToolbox(['--workspace', directory, '--environments', environments], runner))
      .rejects.toThrow('Cppcheck analysis probe failed')
    expect(calls).toEqual(['build', 'run'])
    expect(await readFile(environments, 'utf8')).toBe(original)
  } finally {
    log.mockRestore()
    await rm(directory, { recursive: true, force: true })
  }
})
