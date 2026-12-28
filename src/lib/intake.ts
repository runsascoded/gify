// Ways videos arrive other than the picker / drop / paste: the PWA share target (see public/sw.js)
// and desktop file handlers ("Open with" an installed app).
const CACHE = 'gify-share'

/** If opened by the share target (`?shared=<count>`), take the shared videos out of Cache Storage. */
export async function takeSharedFiles(): Promise<File[]> {
  const count = Number(new URLSearchParams(location.search).get('shared'))
  if (!count) return []
  history.replaceState(null, '', location.pathname)
  const cache = await caches.open(CACHE)
  const files: File[] = []
  for (let i = 0; i < count; i++) {
    const key = `/shared/${i}`
    const res = await cache.match(key)
    if (!res) continue
    await cache.delete(key)
    const blob = await res.blob()
    const name = decodeURIComponent(res.headers.get('x-filename') ?? 'video')
    files.push(new File([blob], name, { type: blob.type || res.headers.get('content-type') || '' }))
  }
  return files
}

type LaunchParams = { files: FileSystemFileHandle[] }
type LaunchQueue = { setConsumer: (cb: (p: LaunchParams) => void) => void }

/** Files the installed app was launched with via `file_handlers` (Chromium desktop). */
export function onLaunchFiles(cb: (files: File[]) => void) {
  const queue = (window as unknown as { launchQueue?: LaunchQueue }).launchQueue
  queue?.setConsumer(async ({ files }) => {
    if (files.length) cb(await Promise.all(files.map(f => f.getFile())))
  })
}
