/** Reversible machine-review workers and bounded concurrent task dispatch. */

import { MiningError } from './error.ts'
import type {
  MiningFinding, MiningReviewTaskResult, MiningReviewWorkerAdapter, MiningReviewWorkerDescriptor,
  MiningReviewWorkerId,
} from './types.ts'

/** Reversible review-worker catalog that rejects ambiguous identities. */
export class MiningReviewWorkerRegistry {
  private readonly adapters = new Map<MiningReviewWorkerId, MiningReviewWorkerAdapter>()

  /**
   * Register one review worker for the calling plugin's activation.
   * @param adapter - Unique worker implementation.
   * @returns disposer removing exactly this contribution.
   */
  register(adapter: MiningReviewWorkerAdapter): () => void {
    if (this.adapters.has(adapter.id)) {
      throw new MiningError('MINING_REVIEW_WORKER_DUPLICATE', `Mining review worker '${adapter.id}' is already registered.`)
    }
    this.adapters.set(adapter.id, adapter)
    return () => {
      if (this.adapters.get(adapter.id) === adapter) this.adapters.delete(adapter.id)
    }
  }

  /**
   * List registered worker metadata in stable identity order.
   * @returns detached review-worker descriptors.
   */
  descriptors(): MiningReviewWorkerDescriptor[] {
    return [...this.adapters.values()]
      .map(adapter => ({ id: adapter.id, title: adapter.title }))
      .sort((left, right) => left.id.localeCompare(right.id))
  }

  /**
   * Require one registered review worker.
   * @param id - Exact worker identity.
   * @returns the active adapter.
   */
  get(id: MiningReviewWorkerId): MiningReviewWorkerAdapter {
    const adapter = this.adapters.get(id)
    if (adapter === undefined) {
      throw new MiningError('MINING_REVIEW_WORKER_NOT_FOUND', `Mining review worker '${id}' is not registered.`)
    }
    return adapter
  }
}

/**
 * Run review tasks with a fixed worker count and preserve input order.
 * @param findings - Exact ordered review targets.
 * @param concurrency - Maximum tasks in flight.
 * @param signal - Batch cancellation.
 * @param run - One contained review operation that always returns a task result.
 * @returns one settled result for every target in input order.
 */
export async function runMiningReviewPool(
  findings: readonly MiningFinding[],
  concurrency: number,
  signal: AbortSignal,
  run: (finding: MiningFinding) => Promise<MiningReviewTaskResult>,
): Promise<MiningReviewTaskResult[]> {
  let next = 0
  const settled: { readonly index: number; readonly result: MiningReviewTaskResult }[] = []
  const worker = async (): Promise<void> => {
    while (next < findings.length) {
      const index = next
      next += 1
      const finding = findings[index]
      if (finding === undefined) continue
      if (signal.aborted) {
        settled.push({ index, result: { kind: 'cancelled', findingId: finding.id, execution: { kind: 'not-started' } } })
        continue
      }
      settled.push({ index, result: await run(finding) })
    }
  }
  const workerCount = Math.min(concurrency, findings.length)
  await Promise.all(Array.from({ length: workerCount }, worker))
  return settled.sort((left, right) => left.index - right.index).map(entry => entry.result)
}
