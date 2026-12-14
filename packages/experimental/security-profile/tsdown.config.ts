/** The preset roster and reviewer load as separate Cordis entries. */
import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { index: 'lib/types/index.js', review: 'lib/types/review.js' },
  outDir: 'lib', format: ['esm'], platform: 'node', target: 'es2024',
  fixedExtension: false, dts: false, clean: false,
})
