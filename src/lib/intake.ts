// Ways a video arrives other than the picker / drop / paste: the PWA share target (see public/sw.js)
// and desktop file handlers ("Open with" an installed app).
const CACHE = 'gify-share'
const KEY = '/shared-video'

/** If opened by the share target (`?shared=1`), take the shared video out of Cache Storage. */
export async function takeSharedFile(): Promise<File | null> {
  const params = new URLSearchParams(location.search)
  if (!params.has('shared')) return null
  history.replaceState(null, '', location.pathname)
  const cache = await caches.open(CACHE)
  const res = await cache.match(KEY)
  if (!res) return null
  await cache.delete(KEY)
  const blob = await res.blob()
  const name = decodeURIComponent(res.headers.get('x-filename') ?? 'video')
  return new File([blob], name, { type: blob.type || res.headers.get('content-type') || '' })
}

type LaunchParams = { files: FileSystemFileHandle[] }
type LaunchQueue = { setConsumer: (cb: (p: LaunchParams) => void) => void }

/** Files the installed app was launched with via `file_handlers` (Chromium desktop). */
export function onLaunchFile(cb: (f: File) => void) {
  const queue = (window as unknown as { launchQueue?: LaunchQueue }).launchQueue
  queue?.setConsumer(async ({ files }) => {
    if (files[0]) cb(await files[0].getFile())
  })
}
