import { useCallback, useEffect, useRef, useState } from 'react'

// How long a single reveal lasts. One constant, used by every card, the
// cash & bank column and the chart.
export const REVEAL_MS = 5000

// Everything re-blurs after this much inactivity, even mid-reveal.
export const IDLE_MS = 60000

// localStorage key holding only the switch state - never the revealed
// state, so a reload always comes back hidden.
export const STORAGE_KEY = 'dashboard_hide_details'

export function readHiddenPreference() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    // Default is ON: only an explicit "false" shows figures.
    if (stored === null) return true
    return stored !== 'false'
  } catch {
    return true
  }
}

export function writeHiddenPreference(hidden) {
  try {
    localStorage.setItem(STORAGE_KEY, hidden ? 'true' : 'false')
  } catch {
    // Storage blocked (private mode, quota). The switch still works for
    // this page view; it just will not be remembered.
  }
}

/**
 * Master switch plus per-key reveal timers for the dashboard.
 *
 * `hidden` is the switch. While it is on, every figure is masked; a key
 * (a card, the cash column, the chart) can ask for a short reveal.
 *
 * Reveals are stored as a *deadline*, not a countdown, so a throttled
 * background tab cannot drift and re-mask late. One timer per key, always
 * cleared before a new one starts, so repeated clicks cannot stack.
 */
export function useAutoHide() {
  const [hidden, setHidden] = useState(readHiddenPreference)
  const [revealedUntil, setRevealedUntil] = useState({})
  const timers = useRef({})
  const idleTimer = useRef(null)

  const clearTimer = useCallback((key) => {
    const existing = timers.current[key]
    if (existing) {
      clearTimeout(existing)
      delete timers.current[key]
    }
  }, [])

  const clearAllTimers = useCallback(() => {
    Object.keys(timers.current).forEach((key) => {
      clearTimeout(timers.current[key])
    })
    timers.current = {}
  }, [])

  const hideEverything = useCallback(() => {
    clearAllTimers()
    setRevealedUntil({})
  }, [clearAllTimers])

  const hideKey = useCallback((key) => {
    clearTimer(key)
    setRevealedUntil((current) => {
      if (!(key in current)) return current
      const next = { ...current }
      delete next[key]
      return next
    })
  }, [clearTimer])

  // Reveal one key for REVEAL_MS. Calling it again restarts that key's
  // window from now, so a second click never stacks two timers.
  const reveal = useCallback((key, duration = REVEAL_MS) => {
    clearTimer(key)

    const deadline = Date.now() + duration
    setRevealedUntil((current) => ({ ...current, [key]: deadline }))

    timers.current[key] = setTimeout(() => {
      delete timers.current[key]
      setRevealedUntil((current) => {
        if (!(key in current)) return current
        const next = { ...current }
        delete next[key]
        return next
      })
    }, duration)
  }, [clearTimer])

  const isRevealed = useCallback(
    (key) => Boolean(revealedUntil[key] && revealedUntil[key] > Date.now()),
    [revealedUntil]
  )

  // Turning the switch on blurs everything at once. Done inside the
  // setter rather than an effect so the reveals are cleared in the same
  // update that flips the switch (no cascading render).
  const setSwitch = useCallback((next) => {
    clearAllTimers()
    setRevealedUntil({})
    setHidden(next)
    writeHiddenPreference(next)
  }, [clearAllTimers])

  // Re-blur when the tab loses focus or the page is hidden.
  useEffect(() => {
    function handleVisibility() {
      if (document.visibilityState !== 'visible') hideEverything()
    }

    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('blur', hideEverything)

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('blur', hideEverything)
    }
  }, [hideEverything])

  // Re-blur after a minute of no input.
  useEffect(() => {
    function restartIdleTimer() {
      if (idleTimer.current) clearTimeout(idleTimer.current)
      idleTimer.current = setTimeout(hideEverything, IDLE_MS)
    }

    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart']
    events.forEach((name) => window.addEventListener(name, restartIdleTimer, { passive: true }))
    restartIdleTimer()

    return () => {
      events.forEach((name) => window.removeEventListener(name, restartIdleTimer))
      if (idleTimer.current) clearTimeout(idleTimer.current)
    }
  }, [hideEverything])

  // Every timer is cleared when the dashboard unmounts.
  useEffect(() => clearAllTimers, [clearAllTimers])

  return {
    hidden,
    setHidden: setSwitch,
    reveal,
    hideKey,
    isRevealed,
    hideEverything,
    revealedUntil,
  }
}

export default useAutoHide
