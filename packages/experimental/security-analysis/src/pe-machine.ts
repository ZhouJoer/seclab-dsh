/** Bounded PE identity checks without loading an executable. @module */
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

/**
 * Read the DOS and COFF headers of a local file. Bare launcher names and
 * unrecognized headers leave the architecture unverified.
 * @param path - resolved local image path or configured launcher.
 * @returns known machine or undefined when no supported machine is recorded.
 */
export async function peMachine(path: string): Promise<'x86' | 'x64' | 'arm64' | undefined> {
  if (!isAbsolute(path)) return
  const file = await open(path, 'r')
  try {
    const header = Buffer.alloc(64)
    if ((await file.read(header, 0, 64, 0)).bytesRead !== 64 || header.readUInt16LE() !== 0x5a4d) return
    const offset = header.readUInt32LE(60)
    if (offset < 64 || (await file.read(header, 0, 6, offset)).bytesRead !== 6 || header.readUInt32LE() !== 0x4550) return
    switch (header.readUInt16LE(4)) {
      case 0x014c: return 'x86'
      case 0x8664: return 'x64'
      case 0xaa64: return 'arm64'
      default: return
    }
  } finally {
    await file.close()
  }
}
