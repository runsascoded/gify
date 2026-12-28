import type { CustomSource } from 'mediabunny'

const BLOCK = 2 ** 14
const KEEP = 4

/**
 * A mediabunny source for sparse access (audio packets, ~1% of a phone video; probing; seeking to a few key frames):
 * mediabunny sees exact-range reads, each of which fetches the 16 KiB-aligned blocks around it, keeping the last few,
 * so consecutive packets (one chunk) cost one underlying read.
 *
 * `BlobSource` pads each read by 64 KiB either side and streams ahead from each new position. Extracting 2.8 MB of
 * audio from a 2-minute, 650 MiB, 45 Mb/s clip, bytes read:
 *
 * | interleave                        | `BlobSource` | this    |
 * | --------------------------------- | ------------ | ------- |
 * | audio after every video frame     | 646 MiB      | 197 MiB |
 * | 0.5s chunks (phones: ~1s)         | 77 MiB       | 9 MiB   |
 *
 * (Most of the 197 MiB is mediabunny reading through gaps under 128 KiB.) `BlobSource` remains better for dense,
 * sequential reads, like decoding every video frame.
 *
 * Takes the class, so callers can keep mediabunny in a lazy chunk.
 */
export function exactSource(Source: typeof CustomSource, file: Blob) {
  const size = file.size
  // Most recently fetched spans, newest last.
  const spans: { start: number, data: Uint8Array }[] = []
  return new Source({
    getSize: () => size,
    read: async (start, end) => {
      const hit = spans.find(s => start >= s.start && end <= s.start + s.data.length)
      if (hit) return hit.data.subarray(start - hit.start, end - hit.start)
      const s = Math.floor(start / BLOCK) * BLOCK
      const e = Math.min(size, Math.ceil(end / BLOCK) * BLOCK)
      const data = new Uint8Array(await file.slice(s, e).arrayBuffer())
      spans.push({ start: s, data })
      if (spans.length > KEEP) spans.shift()
      return data.subarray(start - s, end - s)
    },
    prefetchProfile: 'none',
  })
}
