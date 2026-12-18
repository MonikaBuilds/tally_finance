const SELECTED_COMPANY_KEY = 'selected_company'
const CHAT_USER_KEY = 'chat_user'

/**
 * Normalize a company name, treating the development/all-company wildcard "*"
 * and blank strings as unset.
 */
export function normalizeCompanyName(company) {
  if (typeof company !== 'string') {
    return null
  }
  const trimmed = company.trim()
  return trimmed && trimmed !== '*' ? trimmed : null
}

/**
 * Return real company names from a user's company list, excluding "*".
 */
export function filterAssignedCompanies(companies) {
  if (!Array.isArray(companies)) {
    return []
  }
  return companies
    .map((company) => normalizeCompanyName(company))
    .filter(Boolean)
}

/**
 * Read the selected company from storage, ignoring and clearing "*".
 */
export function getStoredSelectedCompany(storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null) {
  if (!storage) {
    return null
  }
  try {
    const raw = storage.getItem(SELECTED_COMPANY_KEY)
    const normalized = normalizeCompanyName(raw)
    if (raw && !normalized) {
      storage.removeItem(SELECTED_COMPANY_KEY)
    }
    return normalized
  } catch {
    return null
  }
}

/**
 * Persist a valid selected company in storage, or clear it if blank / "*".
 */
export function setStoredSelectedCompany(company, storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null) {
  if (!storage) {
    return null
  }
  const normalized = normalizeCompanyName(company)
  try {
    if (normalized) {
      storage.setItem(SELECTED_COMPANY_KEY, normalized)
    } else {
      storage.removeItem(SELECTED_COMPANY_KEY)
    }
  } catch {
    // Storage may be unavailable; return the normalized company anyway.
  }
  return normalized
}

/**
 * Resolve the active company for the Chatbot page.
 * Wildcard users (companies containing "*") must explicitly select a company
 * rather than locking onto "*".
 */
export function resolveChatbotSelectedCompany(storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null) {
  const existing = getStoredSelectedCompany(storage)
  if (existing) {
    return existing
  }
  if (!storage) {
    return null
  }

  try {
    const storedUser = storage.getItem(CHAT_USER_KEY)
    if (!storedUser) {
      return null
    }
    const user = JSON.parse(storedUser)
    const rawCompanies = Array.isArray(user?.companies) ? user.companies : []
    if (rawCompanies.some((company) => typeof company === 'string' && company.trim() === '*')) {
      return null
    }
    const realCompanies = filterAssignedCompanies(rawCompanies)
    if (realCompanies.length === 1) {
      return setStoredSelectedCompany(realCompanies[0], storage)
    }
  } catch {
    return null
  }

  return null
}
