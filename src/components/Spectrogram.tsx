import { useEffect, useRef } from 'react'
import type { SpectrogramImage } from '../lib/useSpectrogram'

/** A spectrogram image, stretched to fill its container (time across, log frequency up). */
export default function Spectrogram({ image }: { image: SpectrogramImage }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    ctx.putImageData(new ImageData(new Uint8ClampedArray(image.rgba), image.cols, image.rows), 0, 0)
  }, [image])
  return <canvas ref={canvas} className="spectrogram" width={image.cols} height={image.rows} aria-label="Spectrogram" data-done={image.done || undefined} data-ms={image.done ? Math.round(image.ms) : undefined} />
}
