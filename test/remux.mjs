// Remux (copy) with mediabunny's MP4 muxer, which interleaves in 0.5s chunks, like phone recorders (~1s).
import { writeFileSync } from 'node:fs'
import { ALL_FORMATS, BufferTarget, Conversion, FilePathSource, Input, Mp4OutputFormat, Output } from 'mediabunny'
const [src, dst] = process.argv.slice(2)
const input = new Input({ source: new FilePathSource(src), formats: ALL_FORMATS })
const target = new BufferTarget()
const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target })
const c = await Conversion.init({ input, output })
await c.execute()
writeFileSync(dst, new Uint8Array(target.buffer))
