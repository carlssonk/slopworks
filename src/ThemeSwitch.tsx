import { Moon, Sun } from 'lucide-react'
import { useState } from 'react'

export function ThemeSwitch() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  function toggle() {
    const next = !dark
    document.documentElement.classList.toggle('dark', next)
    setDark(next)
    try {
      localStorage.setItem('slopworks.theme', next ? 'dark' : 'light')
    } catch {
      // In private browsing the switch can still work for this page.
    }
  }
  return (
    <button
      role="switch"
      aria-label="Dark mode"
      aria-checked={dark}
      className="theme-toggle"
      onClick={toggle}
    >
      {dark ? <Moon /> : <Sun />}
      <span>Dark mode</span>
      <i aria-hidden="true" />
    </button>
  )
}
