import type { RefObject } from 'react'
import { fmtTime } from '../lib/format'
import { segmentAt, setEase, type Ease, type Key } from '../lib/keyframes'
import { usePlayhead } from '../lib/usePlayhead'
import Segmented, { type Option } from './Segmented'
import Tooltip from './Tooltip'

const EASES: Option<Ease>[] = [
  { value: 'linear', label: 'Linear', tip: 'Constant speed' },
  { value: 'smooth', label: 'Smooth', tip: 'S-curve: eases out of one keyframe and into the next' },
  { value: 'in', label: 'In', tip: 'Starts slow, ends fast' },
  { value: 'out', label: 'Out', tip: 'Starts fast, ends slow' },
  { value: 'hold', label: 'Hold', tip: "No motion: holds this crop, then cuts to the next keyframe's" },
]

/**
 * How the crop moves between the keyframes around the playhead (at a keyframe, the ones leaving it). With more than
 * one such stretch, it says which, and the trim bar tints it.
 */
export default function EasePicker({ videoRef, keys, setKeys }: {
  videoRef: RefObject<HTMLVideoElement | null>
  keys: Key[]
  setKeys: (f: (keys: Key[]) => Key[]) => void
}) {
  const i = segmentAt(keys.map(k => k.t), usePlayhead(videoRef))
  if (i < 0) return null
  return (
    <>
      <Segmented value={keys[i].ease} options={EASES} onChange={e => setKeys(ks => setEase(ks, i, e))} />
      {keys.length > 2 && (
        <Tooltip label="The ease applies to this stretch, between two keyframes (tinted on the trim bar). Move the playhead to set another's.">
          <span className="seg-span">{fmtTime(keys[i].t)}–{fmtTime(keys[i + 1].t)}</span>
        </Tooltip>
      )}
    </>
  )
}
