import { useRef, type RefObject } from 'react'
import type { Crop } from '../lib/geometry'
import { cropAt, keyAt, setKey, type Ease, type Key } from '../lib/keyframes'
import { usePlayhead } from '../lib/usePlayhead'
import CropBox from './CropBox'

/**
 * The crop box, following the keyframes (if any) as the video plays. Moving it edits the keyframe at the playhead, or
 * adds one there; without keyframes, it edits the fixed crop.
 */
export default function KeyedCrop({ videoRef, crop, setCrop, keys, setKeys, ease, ratio }: {
  videoRef: RefObject<HTMLVideoElement | null>
  crop: Crop
  setCrop: (c: Crop) => void
  keys: Key[]
  setKeys: (f: (keys: Key[]) => Key[]) => void
  ease: Ease
  /** The aspect preset's lock (normalized `w / h`), if any. */
  ratio: number | null
}) {
  const t = usePlayhead(videoRef, keys.length > 0)
  // Where the current drag started: the keyframe it edits or adds.
  const at = useRef(0)
  const keyed = keys.length > 0
  // Keyframes share one shape (the GIF's frame); only a lone keyframe, edited at its own time, can change it.
  const lone = keys.length === 1 && keyAt(keys, t) === 0
  const lock = ratio ?? (keyed && !lone ? keys[0].crop.w / keys[0].crop.h : null)
  return (
    <CropBox
      crop={keyed ? cropAt(keys, ease, t) : crop}
      ratio={lock}
      onDragStart={() => {
        const video = videoRef.current
        if (!keyed || !video) return
        video.pause()
        at.current = video.currentTime
      }}
      setCrop={c => keyed ? setKeys(ks => setKey(ks, at.current, c)) : setCrop(c)}
    />
  )
}
