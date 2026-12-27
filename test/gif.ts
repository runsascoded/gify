/** Minimal GIF structure parser, for asserting on encoder output. */
export type GifFrame = {
  /** Centiseconds. */
  delay: number
  dispose: number
  transparentIndex: number | null
  rect: [x: number, y: number, w: number, h: number]
  localPalette: boolean
}

export type Gif = {
  width: number
  height: number
  globalColors: number
  /** NETSCAPE loop count (0 = forever), or null if absent (play once). */
  loop: number | null
  frames: GifFrame[]
}

export function parseGif(b: Uint8Array): Gif {
  const sig = String.fromCharCode(...b.subarray(0, 6))
  if (sig !== 'GIF89a' && sig !== 'GIF87a') throw new Error(`Not a GIF: ${sig}`)
  const u16 = (o: number) => b[o] | (b[o + 1] << 8)
  let o = 6
  const width = u16(o), height = u16(o + 2), packed = b[o + 4]
  o += 7
  const globalColors = packed & 0x80 ? 1 << ((packed & 7) + 1) : 0
  o += globalColors * 3
  const skipSubBlocks = () => {
    while (b[o] !== 0) o += b[o] + 1
    o++
  }
  let loop: number | null = null
  const frames: GifFrame[] = []
  let gce: { delay: number, dispose: number, transparentIndex: number | null } | null = null
  for (;;) {
    const tag = b[o++]
    if (tag === 0x3b) break
    if (tag === 0x21) {
      const label = b[o++]
      if (label === 0xf9) {
        const p = b[o + 1]
        gce = { delay: u16(o + 2), dispose: (p >> 2) & 7, transparentIndex: p & 1 ? b[o + 4] : null }
        o += b[o] + 1
        skipSubBlocks()
      } else if (label === 0xff) {
        const app = String.fromCharCode(...b.subarray(o + 1, o + 12))
        o += b[o] + 1
        if (app === 'NETSCAPE2.0' && b[o] === 3 && b[o + 1] === 1) loop = u16(o + 2)
        skipSubBlocks()
      } else {
        skipSubBlocks()
      }
    } else if (tag === 0x2c) {
      const rect: GifFrame['rect'] = [u16(o), u16(o + 2), u16(o + 4), u16(o + 6)]
      const p = b[o + 8]
      o += 9
      if (p & 0x80) o += (1 << ((p & 7) + 1)) * 3
      o++ // LZW minimum code size
      skipSubBlocks()
      frames.push({ delay: gce?.delay ?? 0, dispose: gce?.dispose ?? 0, transparentIndex: gce?.transparentIndex ?? null, rect, localPalette: Boolean(p & 0x80) })
      gce = null
    } else {
      throw new Error(`Unexpected block 0x${tag.toString(16)} at ${o - 1}`)
    }
  }
  return { width, height, globalColors, loop, frames }
}
