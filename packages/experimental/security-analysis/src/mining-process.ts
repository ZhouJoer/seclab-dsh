/** Host reminder that keeps mining process documents in use across context resets. @module */

/** Appended to a mining task's continuation and compaction-recovery deliveries. */
export const MINING_PROCESS_REMINDER = 'This mining task keeps its decisions in per-phase documents under analysisDirectory/process/. Reread the current phase document before continuing, and record new decisions there in the same turn; the conversation is not durable storage.'
