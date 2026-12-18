import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url))

describe('security-mining package independence', () => {
  it('does not import the legacy security-analysis workbench', () => {
    const files = [
      'package.json', 'src/domain.ts', 'src/error.ts', 'src/index.ts', 'src/journal.ts', 'src/snapshot.ts', 'src/types.ts',
    ]
    for (const file of files) {
      expect(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')).not.toContain('dsh-experimental-security-analysis')
    }
    expect(PACKAGE_ROOT).toContain('security-mining')
  })
})
