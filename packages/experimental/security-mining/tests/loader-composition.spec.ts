import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import SecurityMining from '../src/index.ts'
import { MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
})

describe('SecurityMining Loader composition', () => {
  it('activates the real service after its storage-domain dependency appears', async () => {
    const ctx = new Context()
    context = ctx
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

    const id = await ctx.loader.create({ name: '@deepseek-ai/dsh-security-mining' })
    expect(ctx.get('securityMining')).toBeUndefined()

    await ctx.plugin(Storage)
    ctx.storage.backend.register('memory', new MemoryStorageBackend())
    const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
    ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    await ctx.loader.await()
    await ctx.loader.resolve(id).fiber!.await()

    expect(ctx.securityMining.projects()).toEqual([])
  })
})
