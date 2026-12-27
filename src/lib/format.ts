const { floor } = Math

/** `m:ss.cc`, e.g. `0:04.27`. */
export function fmtTime(t: number): string {
  const cs = floor(t * 100 + 0.5)
  const m = floor(cs / 6000)
  const s = (cs % 6000) / 100
  return `${m}:${s.toFixed(2).padStart(5, '0')}`
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 2 : 1)} MB`
}
