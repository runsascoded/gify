/** A crop rectangle in normalized (0–1) display coordinates. */
export type Crop = { x: number, y: number, w: number, h: number }

export const FULL: Crop = { x: 0, y: 0, w: 1, h: 1 }

export type Rect = { left: number, top: number, width: number, height: number }

/** Crop rectangle in display pixels of a `W`×`H` video. */
export function cropPx(c: Crop, W: number, H: number): Rect {
  const left = Math.round(c.x * W)
  const top = Math.round(c.y * H)
  const width = Math.max(1, Math.min(W - left, Math.round(c.w * W)))
  const height = Math.max(1, Math.min(H - top, Math.round(c.h * H)))
  return { left, top, width, height }
}

/** Output dimensions: scale the crop so its long side is at most `size` (0 = original). Never upscales. */
export function outputSize(width: number, height: number, size: number): { width: number, height: number } {
  const scale = size > 0 ? Math.min(1, size / Math.max(width, height)) : 1
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** Largest centered crop of aspect ratio `ar` (width / height, in pixels) in a `W`×`H` video. */
export function centeredCrop(ar: number, W: number, H: number): Crop {
  const videoAr = W / H
  if (ar >= videoAr) {
    const h = videoAr / ar
    return { x: 0, y: (1 - h) / 2, w: 1, h }
  }
  const w = ar / videoAr
  return { x: (1 - w) / 2, y: 0, w, h: 1 }
}
