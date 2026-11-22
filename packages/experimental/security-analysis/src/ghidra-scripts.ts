/** Packaged Java entry points and the phases allowed to use them. @module */

/** Registry order is part of the analysis script digest. The installation probe is independent of the imported program. */
export const ghidraScripts = {
  queries: { file: 'DshHeadless.java', phase: 'query', condition: 'each-session', writesProgram: false },
  prepare: { file: 'DshGhidraPrepare.java', phase: 'before-analysis', condition: 'fresh-import', writesProgram: true },
  repair: { file: 'DshGhidraRepair.java', phase: 'after-analysis', condition: 'fresh-import', writesProgram: true },
  mipsSoftFloat: { file: 'DshGhidraMipsSoftFloat.java', phase: 'after-analysis', condition: 'mipsSoftFloat', writesProgram: true },
  riscvAbi: { file: 'DshGhidraRiscvCallingConvention.java', phase: 'after-analysis', condition: 'riscvAbi', writesProgram: true },
  probe: { file: 'DshGhidraProbe.java', phase: 'installation', condition: 'check-jdk-and-distribution', writesProgram: false },
} as const

/** Resolve a shipped Java source from either the source module or the published bundle.
 * @param file - filename from the packaged registry.
 * @returns URL of the installed resource. */
export function ghidraScriptUrl(file: typeof ghidraScripts[keyof typeof ghidraScripts]['file']): URL {
  return new URL('../resources/ghidra/' + file, import.meta.url)
}
