import { useTheme, type Theme } from '../lib/theme'
import Segmented, { type Option } from './Segmented'

const THEMES: Option<Theme>[] = [
  { value: 'light', label: '☀', name: 'Light', tip: 'Light theme' },
  { value: 'dark', label: '☾', name: 'Dark', tip: 'Dark theme' },
  { value: 'system', label: '◐', name: 'System', tip: 'Follow your system’s light / dark setting' },
]

export default function ThemeToggle() {
  const [theme, setTheme] = useTheme()
  return (
    <div className="theme" aria-label="Theme" role="group">
      <Segmented value={theme} options={THEMES} onChange={setTheme} />
    </div>
  )
}
