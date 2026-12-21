import { getStoredSelectedCompany } from './companySelection.js'

/**
 * Check whether the active company changed compared to the last company recorded
 * for a page-specific date parameter. Updates the recorded company in storage
 * and returns true when a stale URL date parameter should be cleared.
 */
export function shouldResetDateOnCompanySwitch(
  storageKey,
  currentCompany = getStoredSelectedCompany(),
  storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null
) {
  if (!storage || !storageKey) {
    return false
  }
  const normalizedCurrent = currentCompany ? String(currentCompany).trim() : ''
  if (!normalizedCurrent) {
    return false
  }
  try {
    const previous = storage.getItem(storageKey)
    storage.setItem(storageKey, normalizedCurrent)
    return Boolean(previous && previous !== normalizedCurrent)
  } catch {
    return false
  }
}
