import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import SecurityMining from '../src/index.ts'
import { MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

let context: Context | undefined
let root: string | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('SecurityMining Loader composition', () => {
  it('activates the real service after its storage-domain dependency appears', async () => {
    const ctx = new Context()
    context = ctx
    root = await mkdtemp(join(tmpdir(), 'dsh-security-mining-loader-'))
    await ctx.plugin(Loader)
    Object.defineProperty(ctx.loader, 'internal', {
      configurable: true,
      value: {
        version: 'v2',
        async import(specifier: string) {
          if (specifier === '@deepseek-ai/dsh-security-mining') return SecurityMining
          throw new Error(`unexpected Loader import: ${specifier}`)
        },
      },
    })

    const id = await ctx.loader.create({
      name: '@deepseek-ai/dsh-security-mining',
      config: { snapshotRoot: root },
    })
    expect(ctx.get('securityMining')).toBeUndefined()

    await ctx.plugin(Storage)
    await ctx.plugin(LocalSubprocess)
    ctx.storage.backend.register('memory', new MemoryStorageBackend())
    const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
    ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    await ctx.loader.await()
    await ctx.loader.resolve(id).fiber!.await()

    expect(ctx.securityMining.projects()).toEqual([])
  })
})
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
