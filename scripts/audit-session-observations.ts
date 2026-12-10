/** Compare visible observations, saved checkpoints and delivered text in a local Session log. */
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { zstdDecompressSync } from 'node:zlib'
import { scanLog } from '../packages/session/session-persistence-jsonl/src/format.ts'
import { auditSessionObservations } from './session-observation-audit.ts'

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  literal: { type: 'string', multiple: true },
  'through-seq': { type: 'string' },
  help: { type: 'boolean' },
} })
const usage = 'Usage: pnpm exec tsx scripts/audit-session-observations.ts [--literal TEXT ...] [--through-seq N] SESSION_FILE ...'
if (values.help) {
  console.log(usage)
} else {
  if (!positionals.length) throw new Error(usage)
  const literals = values.literal ?? []
  if (literals.some(value => !value.length)) throw new Error('--literal requires nonempty text')
  const through = values['through-seq']
  if (through !== undefined && (!/^\d+$/u.test(through) || !Number.isSafeInteger(Number(through))))
    throw new Error('--through-seq requires a nonnegative integer')
  const reports = []
  for (const file of positionals) {
    const saved = await readFile(file)
    const bytes = file.endsWith('.zstd') ? zstdDecompressSync(saved) : saved
    const log = scanLog(bytes)
    if (log.committedBytes !== bytes.length) throw new Error('Incomplete Session log: ' + file)
    const local = log.events.filter(event => event.seq >= log.inheritedEventCount)
    const turns = auditSessionObservations(local, literals, through === undefined ? undefined : Number(through))
    reports.push({ sessionId: log.meta.id, turns })
  }
  console.log(JSON.stringify(reports, null, 2))
}
