/**
 * Day Book review notes, comments and saved filters - API client.
 *
 * These endpoints live under /api/v1/day-book (NOT /reports), so the
 * browser response cache never stores them: they are mutable, per-user
 * data that must always be read fresh.
 */

import { apiDelete, apiGet, apiPost } from '../../api/client'
import { buildQuery } from '../trialBalance/tbRouting'

/**
 * Stable identity of a Day Book voucher, matching the backend
 * make_voucher_key(): voucher_type | voucher_number | date | ledger,
 * lower-cased and trimmed.
 *
 * @param {object} row a Day Book row or a review/comment target
 * @returns {string}
 */
export function voucherKey(row) {
  const parts = [
    row?.voucher_type,
    row?.voucher_number,
    row?.date ?? row?.voucher_date,
    row?.ledger_name,
  ]

  return parts
    .map((part) => String(part ?? '').trim().toLowerCase())
    .join('|')
}

function companyParam(companyName) {
  return companyName ? { company_name: companyName } : {}
}

/**
 * Review ticks and comment threads for the shown period.
 * @returns {Promise<{reviews: object, comments: object}>}
 */
export async function fetchDayBookNotes({ companyName, fromDate, toDate, signal }) {
  const path = `/day-book/notes${buildQuery({
    ...companyParam(companyName),
    from_date: fromDate,
    to_date: toDate,
  })}`

  const data = await apiGet(path, { signal })

  return {
    reviews: data?.reviews || {},
    comments: data?.comments || {},
  }
}

/** Mark a voucher Reviewed ('reviewed') or back to Open ('open'). */
export function saveDayBookReview({ companyName, row, status }) {
  return apiPost('/day-book/reviews', {
    company_name: companyName,
    voucher_type: row?.voucher_type || '',
    voucher_number: row?.voucher_number || '',
    voucher_date: row?.date || null,
    ledger_name: row?.ledger_name || '',
    status,
  })
}

/** Append a comment to a voucher's thread. */
export function addDayBookComment({ companyName, row, comment }) {
  return apiPost('/day-book/comments', {
    company_name: companyName,
    voucher_type: row?.voucher_type || '',
    voucher_number: row?.voucher_number || '',
    voucher_date: row?.date || null,
    ledger_name: row?.ledger_name || '',
    comment,
  })
}

/** Delete one of the caller's own comments. */
export function deleteDayBookComment(commentId) {
  return apiDelete(`/day-book/comments/${encodeURIComponent(commentId)}`)
}

/** The caller's saved Day Book filters for the current company. */
export async function fetchSavedFilters({ companyName, signal }) {
  const path = `/day-book/saved-filters${buildQuery(companyParam(companyName))}`
  const data = await apiGet(path, { signal })
  return data?.filters || []
}

/** Save the current filter set under a name. */
export function saveDayBookFilter({ name, companyName, params }) {
  return apiPost('/day-book/saved-filters', {
    name,
    company_name: companyName || null,
    params: params || {},
  })
}

/** Delete one of the caller's saved filters. */
export function deleteSavedFilter(filterId) {
  return apiDelete(`/day-book/saved-filters/${encodeURIComponent(filterId)}`)
}
