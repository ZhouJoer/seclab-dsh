/** Data-driven selection, disclosure limits and invalid package resources. @module */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { ExperienceLibrary } from '../src/experience.ts'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-guidance-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  return pathToFileURL(root + sep)
}

it('adds a method with one data file and refuses unknown triggers or oversized records', () => {
  const directory = fixture()
  const file = new URL('book-edition.json', directory)
  const detail = { summary: 'Distinguish editions.', conditions: 'An imprint is present.',
    actions: ['Read the publication date.'], pitfalls: ['印刷年份不代表出版年份。'] }
  const item = JSON.stringify({ ...detail, when: { operations: ['imprint'] } })
  writeFileSync(file, item)
  const limit = Buffer.byteLength(item)
  const catalog = new ExperienceLibrary(limit, directory)
  const request = catalog.forRequest()
  request.observe({ operation: 'imprint' })
  expect(request.take(false)).toBe('Distinguish editions. Optional details via security_help(experience="book-edition").')
  expect(catalog.read('book-edition')).toEqual(detail)
  expect(catalog.read('../book-edition')).toBeUndefined()
  expect(() => new ExperienceLibrary(limit - 1, directory)).toThrow('book-edition.json')
  for (const when of [{}, { signals: ['other'] }, { linePrefixes: [' '] }, { lineContains: [' '] }, { miningActions: [' '] }, { run: 'anything' }]) {
    writeFileSync(file, JSON.stringify({ ...detail, when }))
    expect(() => new ExperienceLibrary(1024, directory)).toThrow('book-edition.json')
  }
})

it('routes mining actions and guard text to the reviewed exclusion experiences', () => {
  const catalog = new ExperienceLibrary(1024)
  const triage = catalog.forRequest()
  triage.observe({ miningAction: 'register-queue' })
  triage.observe({ text: 'an ordinary line with no guard vocabulary' })
  expect(triage.take(false)).toContain('exclusion-evidence')
  triage.observe({ text: '12:  if (offset > UINT32_MAX - width) return;' })
  expect(triage.take(false)).toContain('guard-coverage')
  expect(triage.take(false)).toBeUndefined()
  const neighbor = catalog.forRequest()
  neighbor.observe({ text: '12:  value = clip(value, 0, len);' })
  expect(neighbor.take(false)).toContain('guard-coverage')
  // The shared guard vocabulary delivers the second lesson on the next observed guard line, one summary per batch.
  neighbor.observe({ text: '13:  if (i > max_value) return;' })
  expect(neighbor.take(false)).toContain('guard-neighborhood')
  expect(neighbor.take(false)).toBeUndefined()
  const laterBatch = catalog.forRequest()
  laterBatch.observe({ miningAction: 'record-queue' })
  expect(laterBatch.take(false)).toBeUndefined()
  const detail = catalog.read('guard-coverage')
  expect(detail?.actions.join(' ')).toContain('minimum, maximum and zero')
})

it('prefers scope limitations, repeats no tip in a request and offers no extra action during closing', () => {
  const catalog = new ExperienceLibrary(1024)
  const request = catalog.forRequest()
  request.observe({ text: 'A note mentioning .assembly extern in passing' })
  expect(request.take(false)).toBeUndefined()
  request.observe({ text: '4:  .assembly extern Library' })
  request.observe({ signal: 'incomplete' })
  expect(request.take(false)).toContain('partial-result')
  expect(request.take(false)).toBeUndefined()
  request.observe({ operation: 'decompile' })
  expect(request.take(false)).toContain('static-evidence')
  request.observe({ text: 'TargetFrameworkAttribute' })
  request.observe({ operation: 'callgraph' })
  expect(request.take(false)).toContain('managed-runtime')
  expect(request.take(false)).toBeUndefined()
  const another = catalog.forRequest()
  another.observe({ text: '12: [assembly: Sample]' })
  expect(another.take(true)).toBe(catalog.read('managed-runtime')?.summary)
})

it('routes managed metadata and reconstruction diagnostics to separate reviewed methods', () => {
  const catalog = new ExperienceLibrary(4096)
  const managed = catalog.forRequest()
  managed.observe({ text: '12: TargetFrameworkAttribute' })
  expect(managed.take(false)).toContain('managed-runtime')
  expect(catalog.read('managed-runtime')?.actions).toContain(
    'Treat unmanaged pointers, fixed buffers and by-reference lengths as interface clues. Verify which side reads and writes them.',
  )

  const reconstructed = catalog.forRequest()
  reconstructed.observe({ text: 'candidate 3 printable ratio: 0.41' })
  expect(reconstructed.take(false)).toContain('reconstructed-bytes')
  const disassembly = catalog.forRequest()
  disassembly.observe({ text: 'Decoder: CANNOT DISASSEMBLE candidate' })
  expect(disassembly.take(false)).toContain('reconstructed-bytes')
  reconstructed.observe({ text: 'ordinary output' })
  expect(reconstructed.take(false)).toBeUndefined()
})
