// Keyframed crops: `tk-keyframes` tracks whose values are `Crop`s. From `tk-keyframes/core`, which has no DOM, so the
// encoder's Worker imports this too.
import { rect, valueAt, type Key as TrackKey } from 'tk-keyframes/core'
import type { Crop } from './geometry'

export { keyAt, removeKey, reshape, setKey, widest } from 'tk-keyframes/core'

/**
 * The crop at a moment of the source video (seconds, on the `<video>`'s timeline), and how it moves on to the next
 * keyframe's (unused on the last keyframe).
 */
export type Key = TrackKey<Crop>

/**
 * The crop at time `t`: between two keyframes, the center moves in a straight line and the size scales geometrically
 * (a steady zoom), at the pace of the earlier one's ease. `keys` must be non-empty, in time order, and share an aspect
 * ratio.
 */
export const cropAt = (keys: readonly Key[], t: number): Crop => valueAt(keys, t, rect)
