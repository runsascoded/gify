// Google Photos Picker API (https://developers.google.com/photos/picker): pick videos from your whole library, in a
// Google-hosted picker window, then download them here. One popup does both: sign-in (OAuth implicit grant, landing on
// public/oauth.html), then the picker. The two talk over a BroadcastChannel, which survives the popup's trip through
// accounts.google.com (whose opener policy can sever `window.opener` and our handle on the popup).

/** OAuth web client (public; not a secret). `VITE_GOOGLE_CLIENT_ID` overrides it (e.g. a fork's own client). */
const CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID
  || '502779975172-krtgejvi96bi427diidh1g8esenl7hbr.apps.googleusercontent.com'
/**
 * Whether to offer Google Photos: not without a client, and not on Android, whose own photo picker ("Choose videos")
 * already browses the whole Google Photos library.
 */
export const enabled = CLIENT_ID !== '' && !/Android/i.test(navigator.userAgent)

const SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly'
const API = 'https://photospicker.googleapis.com/v1'
/** Shared with public/oauth.html. */
const CHANNEL = 'gify-gphotos'
const WINDOW = 'gify-gphotos'
/** Same-origin proxy for media bytes: Google's media host doesn't allow the cross-origin `Authorization` header. */
export const MEDIA_PROXY = '/api/gphotos-media'

export type Status =
  | { step: 'auth' }
  | { step: 'pick' }
  | { step: 'download', i: number, n: number, loaded: number, total: number | null }

export type Picked = {
  files: File[]
  /** Picked items that aren't usable videos: photos, or videos Google hasn't finished processing. */
  skipped: number
}

type Session = {
  id: string
  pickerUri: string
  mediaItemsSet?: boolean
  pollingConfig?: { pollInterval?: string, timeoutIn?: string }
}

type MediaItem = {
  id: string
  type: 'PHOTO' | 'VIDEO' | 'TYPE_UNSPECIFIED'
  mediaFile: {
    baseUrl: string
    mimeType: string
    filename: string
    mediaFileMetadata?: { videoMetadata?: { processingStatus?: string } }
  }
}

type Msg =
  | { type: 'token', state: string, token: string, expiresIn: number }
  | { type: 'error', state: string, error: string }
  | { type: 'go', state: string, url: string }
  | { type: 'close', state: string }

let token: { value: string, expires: number } | null = null

/** Protobuf JSON duration ("5s", "0.5s") → ms. */
const ms = (d: string | undefined, fallback: number) => d ? parseFloat(d) * 1000 : fallback

function sleep(t: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const id = setTimeout(resolve, t)
    signal.addEventListener('abort', () => {
      clearTimeout(id)
      reject(signal.reason)
    }, { once: true })
  })
}

function openPopup(url: string): Window | null {
  const w = 720, h = 760
  const left = Math.round(screenX + (outerWidth - w) / 2)
  const top = Math.round(screenY + (outerHeight - h) / 2)
  return window.open(url, WINDOW, `popup,width=${w},height=${h},left=${left},top=${top}`)
}

function authUrl(state: string) {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: `${location.origin}/oauth.html`,
    response_type: 'token',
    scope: SCOPE,
    state,
    include_granted_scopes: 'true',
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`
}

async function api<T>(path: string, signal: AbortSignal, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    signal,
    headers: { Authorization: `Bearer ${token!.value}`, ...init.body ? { 'Content-Type': 'application/json' } : {} },
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { error?: { message?: string } } | null
    if (res.status === 401) token = null
    throw new Error(`Google Photos: ${body?.error?.message ?? `HTTP ${res.status}`}`)
  }
  return res.status === 204 ? undefined as T : await res.json() as T
}

/** Download one media item's bytes (videos: Google's high-quality transcode, `=dv`), reporting progress. */
async function download(item: MediaItem, signal: AbortSignal, progress: (loaded: number, total: number | null) => void): Promise<File> {
  const { baseUrl, filename, mimeType } = item.mediaFile
  const url = `${MEDIA_PROXY}?url=${encodeURIComponent(`${baseUrl}=dv`)}`
  const res = await fetch(url, { signal, headers: { Authorization: `Bearer ${token!.value}` } })
  if (!res.ok || !res.body) throw new Error(`Couldn't download ${filename} from Google Photos (HTTP ${res.status})`)
  const total = Number(res.headers.get('content-length')) || null
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let loaded = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    loaded += value.length
    progress(loaded, total)
  }
  return new File(chunks, filename, { type: res.headers.get('content-type') || mimeType })
}

/**
 * Pick videos in Google Photos and download them. Call it straight from a click handler: it opens its window before
 * awaiting anything, while the click still allows popups.
 */
export async function pickFromGooglePhotos(onStatus: (s: Status) => void, signal: AbortSignal): Promise<Picked> {
  const state = crypto.randomUUID()
  const fresh = token !== null && token.expires > Date.now() + 10 * 60_000
  const popup = openPopup(fresh ? 'about:blank' : authUrl(state))
  if (!popup) throw new Error('The browser blocked the Google Photos window: allow popups for this site, then try again.')
  const channel = new BroadcastChannel(CHANNEL)
  const post = (m: Msg) => channel.postMessage(m)
  let session: Session | null = null
  try {
    if (!fresh) {
      onStatus({ step: 'auth' })
      token = await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        channel.onmessage = ({ data }: MessageEvent<Msg>) => {
          if (data.state !== state) return
          if (data.type === 'token') resolve({ value: data.token, expires: Date.now() + data.expiresIn * 1000 })
          else if (data.type === 'error') reject(new Error(`Google sign-in: ${data.error}`))
        }
      })
    }
    session = await api<Session>('/sessions', signal, { method: 'POST', body: '{}' })
    const picker = `${session.pickerUri}/autoclose`
    // A fresh popup is still ours (about:blank); one that went through sign-in navigates itself on our message.
    if (fresh) popup.location.replace(picker)
    else post({ type: 'go', state, url: picker })
    onStatus({ step: 'pick' })

    const deadline = Date.now() + ms(session.pollingConfig?.timeoutIn, 30 * 60_000)
    while (!session.mediaItemsSet) {
      await sleep(ms(session.pollingConfig?.pollInterval, 3000), signal)
      if (Date.now() > deadline) throw new Error('Timed out waiting for a pick in Google Photos')
      session = await api<Session>(`/sessions/${session.id}`, signal)
    }

    const items: MediaItem[] = []
    let pageToken = ''
    do {
      const q = new URLSearchParams({ sessionId: session.id, pageSize: '100', ...pageToken && { pageToken } })
      const page = await api<{ mediaItems?: MediaItem[], nextPageToken?: string }>(`/mediaItems?${q}`, signal)
      items.push(...page.mediaItems ?? [])
      pageToken = page.nextPageToken ?? ''
    } while (pageToken)

    const videos = items.filter(it => it.type === 'VIDEO' && (it.mediaFile.mediaFileMetadata?.videoMetadata?.processingStatus ?? 'READY') === 'READY')
    const files: File[] = []
    for (const [i, item] of videos.entries()) {
      onStatus({ step: 'download', i, n: videos.length, loaded: 0, total: null })
      files.push(await download(item, signal, (loaded, total) => onStatus({ step: 'download', i, n: videos.length, loaded, total })))
    }
    return { files, skipped: items.length - videos.length }
  } finally {
    // Done, failed or cancelled: the window has no more use (the picker closes itself, except on phones).
    post({ type: 'close', state })
    popup.close()
    channel.close()
    if (session) void api(`/sessions/${session.id}`, new AbortController().signal, { method: 'DELETE' }).catch(() => {})
  }
}
