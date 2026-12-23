/** Live mining-v2 project resource backed by the generated follow Remote. */
import type { Context } from '@deepseek-ai/cordis'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, remoteErrorOf, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { MiningListValue, MiningPreflightValue, MiningProjectView } from '@deepseek-ai/dsh-security-mining-controller/types'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-security-mining-controller/remote'

/** Project view plus the implementations currently available to its locked plan. */
export interface MiningProjectResource {
  readonly view: MiningProjectView
  readonly catalog: MiningPreflightValue | null
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    /** Live mining-v2 project selected through its dedicated Session. */
    'security-mining-project': MiningProjectResource
    /** Complete live list of Mining-v2 projects with dedicated Sessions. */
    'security-mining-list': MiningListValue
  }
}

const PREFIX = 'dsh-resource://security-mining-project/'
const LIST_PREFIX = 'dsh-resource://security-mining-list'

/**
 * Address one mining-v2 project by its dedicated Session.
 * @param sessionId - Session bound one-to-one to the project.
 * @param retry - caller-owned resource retry generation.
 * @returns resource address for the live project.
 */
export function miningProjectAddress(sessionId: SessionId, retry = 0): string {
  return `${PREFIX}${encodeURIComponent(sessionId)}?retry=${retry}`
}

function sessionFromAddress(address: string): SessionId | undefined {
  if (!address.startsWith(PREFIX)) return undefined
  const segment = address.slice(PREFIX.length).split(/[/?#]/u, 1)[0]
  if (!segment) return undefined
  try { return decodeURIComponent(segment) as SessionId } catch (_malformedEscape) { return undefined }
}

type MiningRemote = Pick<Context['remote']['securityMining'], 'follow' | 'preflight'>
type MiningListRemote = Pick<Context['remote']['securityMining'], 'followList'>

/**
 * Address the complete Mining-v2 task list.
 * @param retry - caller-owned resource retry generation.
 * @returns resource address for the live list.
 */
export function miningListAddress(retry = 0): string {
  return `${LIST_PREFIX}?retry=${retry}`
}

/**
 * Serve complete list replacements and reopen active streams after a connection reset.
 * @param remote - generated mining-v2 Remote namespace.
 * @returns provider and active-stream refresh action.
 */
export function miningListResource(remote: MiningListRemote): {
  readonly provider: ResourceProvider<'security-mining-list'>
  readonly refresh: () => void
} {
  const active = new Set<() => void>()
  const provider: ResourceProvider<'security-mining-list'> = {
    protocol: 'security-mining-list',
    async *open(address, { signal }): AsyncIterable<RemoteResult<MiningListValue>> {
      if (!address.startsWith(LIST_PREFIX)) {
        yield { ok: false, error: new RemoteError('gateway/bad-request', 'Invalid mining list resource address.', {}) }
        return
      }
      let wake = Promise.withResolvers<undefined>()
      let attempt = new AbortController()
      const reconnect = (): void => { attempt.abort(); wake.resolve(undefined) }
      active.add(reconnect)
      signal.addEventListener('abort', reconnect, { once: true })
      try {
        while (!signal.aborted) {
          wake = Promise.withResolvers<undefined>()
          attempt = new AbortController()
          try {
            for await (const frame of remote.followList({}, attempt.signal)) {
              if (signal.aborted) return
              yield { ok: true, value: frame.value }
            }
            if (signal.aborted) return
            if (attempt.signal.aborted) continue
          } catch (error) {
            if (signal.aborted) return
            if (attempt.signal.aborted) continue
            yield { ok: false, error: remoteErrorOf(error)
              ?? new RemoteError('gateway/internal', `Could not load mining tasks: ${String(error)}`, {}) }
          }
          await wake.promise
        }
      } finally {
        attempt.abort()
        active.delete(reconnect)
        signal.removeEventListener('abort', reconnect)
      }
    },
  }
  return { provider, refresh: () => { for (const reconnect of [...active]) reconnect() } }
}

/**
 * Serve live project frames and reopen active streams after a connection reset.
 * @param remote - generated mining-v2 Remote namespace.
 * @returns provider and active-stream refresh action.
 */
export function miningProjectResource(remote: MiningRemote): {
  readonly provider: ResourceProvider<'security-mining-project'>
  readonly refresh: () => void
} {
  const active = new Set<() => void>()
  const provider: ResourceProvider<'security-mining-project'> = {
    protocol: 'security-mining-project',
    async *open(address, { signal }): AsyncIterable<RemoteResult<MiningProjectResource>> {
      const sessionId = sessionFromAddress(address)
      if (sessionId === undefined) {
        yield { ok: false, error: new RemoteError('gateway/bad-request', 'Invalid mining project resource address.', {}) }
        return
      }
      let wake = Promise.withResolvers<undefined>()
      let attempt = new AbortController()
      const reconnect = (): void => { attempt.abort(); wake.resolve(undefined) }
      active.add(reconnect)
      signal.addEventListener('abort', reconnect, { once: true })
      try {
        while (!signal.aborted) {
          wake = Promise.withResolvers<undefined>()
          attempt = new AbortController()
          try {
            let catalog: MiningPreflightValue | null = null
            for await (const frame of remote.follow({ sessionId }, attempt.signal)) {
              if (signal.aborted) return
              yield { ok: true, value: { view: frame.value, catalog } }
              if (catalog === null) {
                const activations = frame.value.project.extensionPlan?.entries.map(entry => ({ id: entry.id, config: entry.config })) ?? []
                const result = await remote.preflight({ source: frame.value.project.source, extensions: activations })
                if (!result.ok) { yield { ok: false, error: result.error }; continue }
                catalog = result.value
                yield { ok: true, value: { view: frame.value, catalog } }
              }
            }
            if (signal.aborted) return
            if (attempt.signal.aborted) continue
          } catch (error) {
            if (signal.aborted) return
            if (attempt.signal.aborted) continue
            yield { ok: false, error: remoteErrorOf(error)
              ?? new RemoteError('gateway/internal', `Could not load mining project: ${String(error)}`, {}) }
          }
          await wake.promise
        }
      } finally {
        attempt.abort()
        active.delete(reconnect)
        signal.removeEventListener('abort', reconnect)
      }
    },
  }
  return { provider, refresh: () => { for (const reconnect of [...active]) reconnect() } }
}
