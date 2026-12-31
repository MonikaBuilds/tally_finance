import { getStoredSelectedCompany } from './companySelection.js'

function isoDatePart(value) {
  const text = String(value || '').slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : ''
}

function financialYearEndFromAnchor(booksFromISO) {
  if (!booksFromISO) return ''
  const booksFrom = new Date(booksFromISO)
  if (Number.isNaN(booksFrom.getTime())) return ''
  const month = booksFrom.getUTCMonth()
  const year = booksFrom.getUTCFullYear()
  const endYear = month >= 3 ? year + 1 : year
  return new Date(Date.UTC(endYear, 3, 0)).toISOString().slice(0, 10)
}

/**
 * Compute the live Tally server GST period for a company:
 * From = company's Starting From (or FY start)
 * To   = Tally's live current date / last voucher date, clamped to the company's FY.
 */
export function computeLiveCompanyPeriod(company) {
  if (!company) {
    return { liveFrom: '', liveTo: '' }
  }

  const startingFrom = isoDatePart(company.starting_from)
  const booksFrom = isoDatePart(company.books_from)
  const endingAt = isoDatePart(company.ending_at)
  const tallyCurrent = isoDatePart(company.tally_current_date)
  const lastVoucher = isoDatePart(company.last_voucher_date)

  const anchor = startingFrom || booksFrom
  const defaultFyEnd = financialYearEndFromAnchor(anchor)
  const fyEnd = endingAt && (!startingFrom || endingAt >= startingFrom) ? endingAt : defaultFyEnd
  const fyStart = startingFrom || (fyEnd ? `${Number(fyEnd.slice(0, 4)) - 1}-04-01` : '')

  const liveDate = tallyCurrent || lastVoucher
  let liveTo = fyEnd
  if (liveDate) {
    if (fyStart && fyEnd) {
      liveTo = liveDate < fyStart ? fyStart : liveDate > fyEnd ? fyEnd : liveDate
    } else {
      liveTo = liveDate
    }
  }

  let liveFrom = fyStart
  if (!liveFrom && liveTo) {
    const year = Number(liveTo.slice(0, 4))
    const month = Number(liveTo.slice(5, 7))
    liveFrom = `${month < 4 ? year - 1 : year}-04-01`
  }

  return { liveFrom, liveTo }
}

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
