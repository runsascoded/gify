import { useEffect, useState } from 'react'

/** Dark by default; `system` follows the OS. Persisted per browser. */
export type Theme = 'light' | 'dark' | 'system'

// Also read by the inline script in index.html, which applies the theme before first paint.
const KEY = 'gify:theme'

function read(): Theme {
  const t = localStorage.getItem(KEY)
  return t === 'light' || t === 'system' ? t : 'dark'
}

/** Point the browser chrome (Android status bar, installed-app title bar) at the page background. */
function syncChrome() {
  const bg = getComputedStyle(document.body).backgroundColor
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg)
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(read)
  useEffect(() => {
    if (theme === 'dark') {
      delete document.documentElement.dataset.theme
      localStorage.removeItem(KEY)
    } else {
      document.documentElement.dataset.theme = theme
      localStorage.setItem(KEY, theme)
    }
    syncChrome()
    if (theme !== 'system') return
    const os = matchMedia('(prefers-color-scheme: dark)')
    os.addEventListener('change', syncChrome)
    return () => os.removeEventListener('change', syncChrome)
  }, [theme])
  return [theme, setTheme]
}
