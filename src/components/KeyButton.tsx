import type { RefObject } from 'react'
import { keyAt, type Key } from '../lib/keyframes'
import { usePlayhead } from '../lib/usePlayhead'
import Tooltip from './Tooltip'

/** Adds a keyframe at the playhead, or removes the one there. */
export default function KeyButton({ videoRef, keys, toggle }: {
  videoRef: RefObject<HTMLVideoElement | null>
  keys: Key[]
  toggle: () => void
}) {
  const on = keyAt(keys, usePlayhead(videoRef)) >= 0
  const tip = on ? 'Remove the keyframe at the playhead (k)'
    : 'Keyframe the crop at the playhead (k). Then move the playhead and the crop box: the GIF pans and zooms between keyframes.'
  return (
    <Tooltip label={tip}>
      <button type="button" className={`key${on ? ' on' : ''}`} onClick={toggle}>{on ? '◆ Remove keyframe' : '◇ Add keyframe'}</button>
    </Tooltip>
  )
}
