import { useSyncExternalStore } from 'react'
import Tooltip from './Tooltip'

/** Chromium's install prompt (not in TypeScript's DOM types). */
type InstallPrompt = Event & {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const ua = navigator.userAgent
const touch = navigator.maxTouchPoints > 1
const android = /Android/.test(ua)
/** iPhone / iPad: iPadOS Safari reports a Mac user agent, so it's told apart by its touch screen. */
const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch)
const macSafari = /Macintosh/.test(ua) && !touch && /Safari\//.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(ua)
const standalone = matchMedia('(display-mode: standalone)').matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true

const TIP = 'Install this page as an app, in its own window.'
/** Browsers without an install prompt: how to install by hand. */
const STEPS = ios
  ? 'To install: tap Share, then Add to Home Screen. It then opens full screen, like an app.'
  : macSafari ? 'To install: in Safari’s menu bar, File → Add to Dock.' : null

// Module-level, so a prompt the browser offers before the app renders isn't missed.
type State = { prompt: InstallPrompt | null, installed: boolean }
let state: State = { prompt: null, installed: standalone }
const listeners = new Set<() => void>()
const set = (next: Partial<State>) => {
  state = { ...state, ...next }
  listeners.forEach(l => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
window.addEventListener('beforeinstallprompt', e => {
  // Show our button instead of the browser's own banner.
  e.preventDefault()
  set({ prompt: e as InstallPrompt })
})
window.addEventListener('appinstalled', () => set({ prompt: null, installed: true }))

async function install(prompt: InstallPrompt) {
  // A prompt works once; if it's dismissed, the browser may offer a new one later.
  set({ prompt: null })
  await prompt.prompt()
  const { outcome } = await prompt.userChoice
  if (outcome === 'accepted') set({ installed: true })
}

const useInstall = () => useSyncExternalStore(subscribe, () => state)

/** "Install": the browser's install prompt where it has one (Chromium), else how to install by hand (Safari). */
export default function Install() {
  const { prompt, installed } = useInstall()
  if (installed) return null
  if (prompt) {
    return (
      <Tooltip label={TIP}>
        <button type="button" className="install" onClick={() => install(prompt)}>Install</button>
      </Tooltip>
    )
  }
  if (!STEPS) return null
  return (
    <Tooltip label={STEPS} openOnClick>
      <button type="button" className="install">Install</button>
    </Tooltip>
  )
}

/**
 * Why to install, on Android: the share target. A tap there opens the install dialog at once, with no hover to
 * show the header button's tooltip, so the reason goes in the page.
 */
export function InstallPitch() {
  const { prompt, installed } = useInstall()
  if (!android || installed || !prompt) return null
  return (
    <p className="install-pitch">
      <button type="button" className="link" onClick={() => install(prompt)}>Install this page as an app</button>
      , then share videos to it from Google Photos or your gallery.
    </p>
  )
}
