const THEME_STORAGE_KEY = 'tfi_theme'

export function getStoredTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    return saved === 'dark' || saved === 'light' ? saved : null
  } catch {
    return null
  }
}

export function getActiveTheme() {
  const stored = getStoredTheme()
  if (stored) {
    return stored
  }
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark'
  }
  return 'light'
}

export function setTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light'
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next)
  } catch {
    // Ignore storage quota / private mode errors.
  }
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', next)
  }
  return next
}

export function initTheme() {
  const stored = getStoredTheme()
  if (stored && typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', stored)
  }
}
