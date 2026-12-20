/** Host reminder that keeps mining process documents in use across context resets. @module */

/** Appended to a mining task's continuation and compaction-recovery deliveries. */
export const MINING_PROCESS_REMINDER = 'This mining task keeps its decisions in per-phase documents under analysisDirectory/process/. Before further reading, reread and update the current phase document in this turn. Derive queue state, completion counts and checkpoint coverage only from those documents; the conversation is not durable storage.'
