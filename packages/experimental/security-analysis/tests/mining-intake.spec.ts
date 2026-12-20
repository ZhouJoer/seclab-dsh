/** Mining intake uses canonical Host paths and never widens the configured root. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it } from 'vitest'
import { preflightMining } from '../src/mining-intake.ts'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-mining-intake-'))
  roots.push(root)
  const environment = join(root, 'cases', 'libssh')
  const vulnerable = join(environment, 'vulnerable')
  const fixed = join(environment, 'fixed')
  const outside = join(root, 'outside')
  await Promise.all([mkdir(vulnerable, { recursive: true }), mkdir(fixed, { recursive: true }), mkdir(outside, { recursive: true })])
  const patch = join(outside, 'fix.patch')
  await writeFile(patch, 'diff --git a/a b/a\n')
  return { root, environment, vulnerable, fixed, outside, patch }
}

it('classifies two in-root source directories as full differential validation', async () => {
  const paths = await fixture()
  const result = await preflightMining({ environmentId: 'mining', sourcePath: paths.vulnerable,
    fixReference: paths.fixed }, paths.environment)
  expect(result).toMatchObject({ validationMode: 'all-variants', requiresStaticOnlyConfirmation: false,
    requiresNoDifferentialConfirmation: false,
    source: { kind: 'directory', insideEnvironment: true },
    fixReference: { kind: 'directory', insideEnvironment: true } })
  expect(result.suggestedEnvironmentRoot).toBeUndefined()
})

it('requires static-only confirmation without mutating an environment that excludes the source', async () => {
  const paths = await fixture()
  const result = await preflightMining({ environmentId: 'mining', sourcePath: paths.outside }, paths.environment)
  expect(result.validationMode).toBe('none')
  expect(result.requiresStaticOnlyConfirmation).toBe(true)
  expect(result.environmentRoot).not.toBe(result.suggestedEnvironmentRoot)
  expect(result.suggestedEnvironmentRoot).toBe(paths.root)
})

it('requires an explicit no-differential confirmation when only the fixed directory is excluded', async () => {
  const paths = await fixture()
  const result = await preflightMining({ environmentId: 'mining', sourcePath: paths.vulnerable,
    fixReference: paths.outside }, paths.environment)
  expect(result.validationMode).toBe('primary-only')
  expect(result.requiresNoDifferentialConfirmation).toBe(true)
  expect(result.suggestedEnvironmentRoot).toBe(paths.root)
})

it('treats a patch file as a lead without pretending it is a buildable source variant', async () => {
  const paths = await fixture()
  const result = await preflightMining({ environmentId: 'mining', sourcePath: paths.vulnerable,
    fixReference: paths.patch }, paths.environment)
  expect(result).toMatchObject({ validationMode: 'primary-only', requiresNoDifferentialConfirmation: false,
    fixReference: { kind: 'file', insideEnvironment: false } })
})

it('rejects a regular file as the primary source directory', async () => {
  const paths = await fixture()
  await expect(preflightMining({ environmentId: 'mining', sourcePath: paths.patch }, paths.environment))
    .rejects.toThrow('Mining source must be a directory')
})
