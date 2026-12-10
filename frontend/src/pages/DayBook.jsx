import { Fragment, useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AlertCircle, CheckCircle2, Inbox, MessageSquare } from 'lucide-react'
import { useFetch } from '../hooks/useFetch'
import PageHeader from '../components/layout/PageHeader'
import Loader from '../components/common/Loader'
import ErrorMessage from '../components/common/ErrorMessage'
import Card from '../components/common/Card'
import ExportButtons from '../components/common/ExportButtons'
import DayBookReviewDrawer from '../components/daybook/DayBookReviewDrawer'
import SavedFiltersMenu from '../components/daybook/SavedFiltersMenu'
import { getSelectedCompany } from '../api/client'
import {
  addDayBookComment,
  deleteDayBookComment,
  deleteSavedFilter,
  fetchDayBookNotes,
  fetchSavedFilters,
  saveDayBookFilter,
  saveDayBookReview,
  voucherKey,
} from './daybook/dayBookNotes'
import { formatDate } from '../utils/format'
import { buildQuery } from './trialBalance/tbRouting'
import { useCompanyFinancialYear } from './trialBalance/useCompanyFinancialYear'
import FinancialYearPresets from '../components/common/FinancialYearPresets'

// Tally prints Day Book amounts to the paisa, without a currency sign.
const amountFormat = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const formatAmount = (value) =>
  value === null || value === undefined || value === ''
    ? ''
    : amountFormat.format(Number(value))

// Tally's exception lists (Ctrl+J) plus the regular list.
const VIEW_OPTIONS = [
  { value: 'regular', label: 'Regular vouchers' },
  { value: 'optional', label: 'Optional vouchers', count: 'optional' },
  { value: 'cancelled', label: 'Cancelled vouchers', count: 'cancelled' },
  { value: 'postdated', label: 'Post-dated vouchers', count: 'postdated' },
  { value: 'all', label: 'All vouchers (incl. optional)' },
]

// Tally's Basis of Values > Type of Voucher Entries (Ctrl+B).
const BASIS_OPTIONS = [
  { value: 'all', label: 'All vouchers' },
  { value: 'accounting', label: 'Accounting entries only' },
  { value: 'inventory', label: 'Inventory entries only' },
]

// Where a Day Book row opens. Accounting vouchers (Journal, Sales,
// Purchase, Credit / Debit Note, Payment, Receipt, Contra ...) open the
// app's one Voucher page; stock-only vouchers (Delivery / Receipt Note,
// Stock Journal ...) open the Inventory Voucher page - the same pages
// every other report opens, no extra routes.
function voucherPath(row) {
  if (!row?.voucher_type || !row?.voucher_number) return null

  if (row.drill === 'inventory') {
    return `/reports/inventory-voucher${buildQuery({
      voucher_type: row.voucher_type,
      voucher_number: row.voucher_number,
      date: row.date,
    })}`
  }

  return `/reports/voucher${buildQuery({
    voucher_type: row.voucher_type,
    voucher_number: row.voucher_number,
    date: row.date,
    ledger_name: row.ledger_name,
  })}`
}

// The lines under a voucher in the Detailed view (Alt+F5): each ledger
// with its Dr / Cr amount, each stock item with its quantity.
function DetailLines({ row }) {
  return (row.lines || []).map((line, index) => {
    const isStock = line.kind === 'stock'

    return (
      <tr key={`${row.guid}-line-${index}`} className="daybook-line">
        <td />
        <td className="daybook-line__name">{line.name}</td>
        <td />
        <td />
        <td className="is-numeric">
          {isStock
            ? line.inward ? line.quantity : ''
            : formatAmount(line.debit)}
        </td>
        <td className="is-numeric">
          {isStock
            ? line.inward === false ? line.quantity : ''
            : formatAmount(line.credit)}
        </td>
        <td />
      </tr>
    )
  })
}

/*
 * Day Book - the vouchers of a period, as TallyPrime's Day Book lists them:
 *
 *   Date | Particulars | Vch Type | Vch No. | Debit Amount | Credit Amount
 *
 * The period is a From Date and a To Date (Tally's F2). Like Tally, it
 * opens on ONE day - the company's current date, held inside the
 * financial year. The server picks that day (the page sends no dates
 * until the user chooses a period) and tells the page which day it
 * chose. Every voucher whose date falls from the From Date to the To
 * Date, both included, is listed. Everything else follows Tally:
 *
 *   - Voucher type (F4), with the vouchers of that type totalled
 *   - Search (Ctrl+F)
 *   - Show: regular vouchers or the optional / cancelled / post-dated
 *     exception lists (Ctrl+J)
 *   - Basis of values: accounting / inventory entries (Ctrl+B)
 *   - Detailed view (Alt+F5): every ledger / stock line and the narration
 *
 * The period and every filter live in the page URL, so a view can be
 * shared, bookmarked and returned to with Back. The server fetches the
 * day from Tally once and applies the filters to it.
 */
function DayBook() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  // A link with only one date means that single day.
  const urlFrom = searchParams.get('from_date') || searchParams.get('to_date') || ''
  const urlTo = searchParams.get('to_date') || searchParams.get('from_date') || ''

  const voucherType = searchParams.get('voucher_type') || ''
  const view = searchParams.get('view') || 'regular'
  const basis = searchParams.get('basis') || 'all'
  const urlSearch = searchParams.get('search') || ''
  const detailed = searchParams.get('detailed') === '1'

  const filters = {
    voucher_type: voucherType,
    view: view === 'regular' ? '' : view,
    basis: basis === 'all' ? '' : basis,
    search: urlSearch,
  }

  const path = `/reports/day-book${buildQuery({
    from_date: urlFrom,
    to_date: urlTo,
    ...filters,
  })}`
  const { data: response, loading, error } = useFetch(path)

  // The period actually shown (the opening day when none is chosen yet).
  const shownFrom = response?.from_date || urlFrom
  const shownTo = response?.to_date || urlTo

  const query = { from_date: shownFrom, to_date: shownTo, ...filters }

  // The company's own financial year, from Tally.
  const financialYear = useCompanyFinancialYear()

  // The company the notes/filters belong to (same source the API client
  // attaches to every report request).
  const companyName = getSelectedCompany()

  // ---- Review notes (TFI-only: Reviewed tick + comment thread) ----
  const [notes, setNotes] = useState({ reviews: {}, comments: {} })
  const [notesError, setNotesError] = useState(null)
  const [activeRow, setActiveRow] = useState(null)
  const [savingReview, setSavingReview] = useState(false)
  const [savingComment, setSavingComment] = useState(false)

  // ---- Saved filters ----
  const [savedFilters, setSavedFilters] = useState([])
  const [savedFiltersError, setSavedFiltersError] = useState(null)
  const [savingFilter, setSavingFilter] = useState(false)

  // Dates typed into the fields but not applied yet.
  const [draft, setDraft] = useState({ from: null, to: null })
  const [dateError, setDateError] = useState(null)

  const inputFrom = draft.from ?? shownFrom
  const inputTo = draft.to ?? shownTo

  // Change some of the URL parameters; an empty value removes one.
  const updateParams = useCallback(
    (patch) => {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous)

          Object.entries(patch).forEach(([key, value]) => {
            if (value === '' || value === null || value === undefined || value === false) {
              next.delete(key)
            } else {
              next.set(key, value === true ? '1' : value)
            }
          })

          return next
        },
        { replace: true }
      )
    },
    [setSearchParams]
  )

  // Ctrl+F: the search box applies shortly after typing stops.
  const [searchText, setSearchText] = useState(urlSearch)

  useEffect(() => {
    if (searchText === urlSearch) return undefined

    const timer = window.setTimeout(() => updateParams({ search: searchText.trim() }), 350)
    return () => window.clearTimeout(timer)
  }, [searchText, urlSearch, updateParams])

  // Load the review ticks / comments for the shown period. Keyed on the
  // company and the period actually shown (the opening day when the URL
  // has no dates yet), so switching day or company reloads the notes.
  useEffect(() => {
    if (!companyName || !shownFrom) return undefined

    const controller = new AbortController()

    fetchDayBookNotes({
      companyName,
      fromDate: shownFrom,
      toDate: shownTo,
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) {
          setNotes(data)
          setNotesError(null)
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError' && !controller.signal.aborted) {
          setNotesError(err.message)
        }
      })

    return () => controller.abort()
  }, [companyName, shownFrom, shownTo])

  // Load the caller's saved filters for this company once.
  useEffect(() => {
    if (!companyName) return undefined

    const controller = new AbortController()

    fetchSavedFilters({ companyName, signal: controller.signal })
      .then((filters) => {
        if (!controller.signal.aborted) {
          setSavedFilters(filters)
          setSavedFiltersError(null)
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError' && !controller.signal.aborted) {
          setSavedFiltersError(err.message)
        }
      })

    return () => controller.abort()
  }, [companyName])

  // Apply a review tick or comment result to the in-memory notes so the
  // row updates without another round trip.
  function mergeReview(targetRow, review) {
    const key = voucherKey(targetRow)

    setNotes((previous) => {
      const reviews = { ...previous.reviews }

      if (!review || review.status === 'open') {
        delete reviews[key]
      } else {
        reviews[key] = review
      }

      return { ...previous, reviews }
    })
  }

  async function handleToggleReview(status) {
    if (!activeRow || !companyName) return

    setSavingReview(true)
    setNotesError(null)

    try {
      const result = await saveDayBookReview({
        companyName,
        row: activeRow,
        status,
      })
      mergeReview(activeRow, result?.review)
    } catch (err) {
      setNotesError(err.message)
    } finally {
      setSavingReview(false)
    }
  }

  async function handleAddComment(text) {
    if (!activeRow || !companyName) return false

    setSavingComment(true)
    setNotesError(null)

    try {
      const result = await addDayBookComment({
        companyName,
        row: activeRow,
        comment: text,
      })

      const saved = result?.comment

      if (saved) {
        const key = voucherKey(activeRow)
        setNotes((previous) => ({
          ...previous,
          comments: {
            ...previous.comments,
            [key]: [...(previous.comments[key] || []), { ...saved, can_delete: true }],
          },
        }))
      }

      return true
    } catch (err) {
      setNotesError(err.message)
      return false
    } finally {
      setSavingComment(false)
    }
  }

  async function handleDeleteComment(commentId) {
    if (!activeRow) return

    setSavingComment(true)
    setNotesError(null)

    try {
      await deleteDayBookComment(commentId)

      const key = voucherKey(activeRow)
      setNotes((previous) => ({
        ...previous,
        comments: {
          ...previous.comments,
          [key]: (previous.comments[key] || []).filter(
            (item) => item.comment_id !== commentId
          ),
        },
      }))
    } catch (err) {
      setNotesError(err.message)
    } finally {
      setSavingComment(false)
    }
  }

  async function handleSaveFilter(name) {
    if (!companyName) return false

    setSavingFilter(true)
    setSavedFiltersError(null)

    try {
      const params = {
        from_date: urlFrom,
        to_date: urlTo,
        voucher_type: voucherType,
        view,
        basis,
        search: urlSearch,
        detailed: detailed ? '1' : '',
      }

      const result = await saveDayBookFilter({ name, companyName, params })

      if (result?.filter) {
        setSavedFilters((previous) => [result.filter, ...previous])
      }

      return true
    } catch (err) {
      setSavedFiltersError(err.message)
      return false
    } finally {
      setSavingFilter(false)
    }
  }

  async function handleDeleteFilter(filterId) {
    setSavingFilter(true)
    setSavedFiltersError(null)

    try {
      await deleteSavedFilter(filterId)
      setSavedFilters((previous) =>
        previous.filter((filter) => filter.filter_id !== filterId)
      )
    } catch (err) {
      setSavedFiltersError(err.message)
    } finally {
      setSavingFilter(false)
    }
  }

  // Apply a saved filter by rewriting the URL parameters - the URL stays
  // the single source of truth for the whole page.
  function handleApplyFilter(params) {
    setDateError(null)
    setDraft({ from: null, to: null })
    setSearchText(params.search || '')

    updateParams({
      from_date: params.from_date || '',
      to_date: params.to_date || '',
      voucher_type: params.voucher_type || '',
      view: params.view && params.view !== 'regular' ? params.view : '',
      basis: params.basis && params.basis !== 'all' ? params.basis : '',
      search: params.search || '',
      detailed: params.detailed === '1' || params.detailed === true,
    })
  }

  function showPeriod(from, to) {
    setDateError(null)
    setDraft({ from: null, to: null })
    updateParams({ from_date: from, to_date: to })
  }

  function applyPeriod(event) {
    event.preventDefault()

    if (!inputFrom || !inputTo) {
      setDateError('Select both a From Date and a To Date.')
      return
    }

    if (inputFrom > inputTo) {
      setDateError('From Date cannot be later than To Date.')
      return
    }

    showPeriod(inputFrom, inputTo)
  }

  // Back to Tally's opening state: the current date.
  function showCurrentDate() {
    showPeriod('', '')
  }

  const rows = response?.success ? response.report || [] : []
  const voucherTypes = response?.success ? response.voucher_types || [] : []
  const exceptions = response?.exceptions || {}

  // Keep the chosen type selectable even when this period has none.
  const typeOptions = voucherTypes.some((t) => t.name === voucherType) || !voucherType
    ? voucherTypes
    : [...voucherTypes, { name: voucherType, count: 0 }]

  const filterCard = (
    <Card title="Period">
      <form className="ledger-filters" onSubmit={applyPeriod}>
        <div className="form-field form-field--date">
          <label htmlFor="db-from">From Date</label>
          <input
            id="db-from"
            type="date"
            value={inputFrom}
            min="1900-01-01"
            max="2999-12-31"
            onChange={(event) => setDraft((d) => ({ ...d, from: event.target.value }))}
          />
        </div>

        <div className="form-field form-field--date">
          <label htmlFor="db-to">To Date</label>
          <input
            id="db-to"
            type="date"
            value={inputTo}
            min="1900-01-01"
            max="2999-12-31"
            onChange={(event) => setDraft((d) => ({ ...d, to: event.target.value }))}
          />
        </div>

        <div className="daybook-nav">
          <button type="submit" className="btn">
            Apply
          </button>

          <button type="button" className="btn btn-secondary" onClick={showCurrentDate}>
            Current date
          </button>

          <FinancialYearPresets
            from={urlFrom}
            to={urlTo}
            className="daybook-nav"
            onSelect={({ from, to }) => showPeriod(from, to)}
          />

          {financialYear.from && financialYear.to && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => showPeriod(financialYear.from, financialYear.to)}
            >
              Whole financial year
            </button>
          )}

          <SavedFiltersMenu
            savedFilters={savedFilters}
            canSave={Boolean(companyName) && Boolean(urlFrom || voucherType || urlSearch || detailed || view !== 'regular' || basis !== 'all')}
            saving={savingFilter}
            error={savedFiltersError}
            onApply={handleApplyFilter}
            onSave={handleSaveFilter}
            onDelete={handleDeleteFilter}
          />
        </div>
      </form>

      {dateError && (
        <p className="selection-error">
          <AlertCircle size={16} />
          {dateError}
        </p>
      )}

      <div className="ledger-filters daybook-filters">
        <div className="form-field form-field--compact">
          <label htmlFor="db-type">Voucher Type</label>
          <select
            id="db-type"
            value={voucherType}
            onChange={(event) => updateParams({ voucher_type: event.target.value })}
          >
            <option value="">All Vouchers</option>
            {typeOptions.map((type) => (
              <option key={type.name} value={type.name}>
                {type.name} ({type.count})
              </option>
            ))}
          </select>
        </div>

        <div className="form-field form-field--compact">
          <label htmlFor="db-view">Show</label>
          <select
            id="db-view"
            value={view}
            onChange={(event) =>
              updateParams({ view: event.target.value === 'regular' ? '' : event.target.value })
            }
          >
            {VIEW_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
                {option.count && exceptions[option.count] ? ` (${exceptions[option.count]})` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="form-field form-field--compact">
          <label htmlFor="db-basis">Type of Voucher Entries</label>
          <select
            id="db-basis"
            value={basis}
            onChange={(event) =>
              updateParams({ basis: event.target.value === 'all' ? '' : event.target.value })
            }
          >
            {BASIS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="form-field">
          <label htmlFor="db-search">Search</label>
          <input
            id="db-search"
            type="search"
            placeholder="Party, ledger, narration, voucher no."
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>

        <div className="daybook-toggles">
          <label className="daybook-toggle">
            <input
              type="checkbox"
              checked={detailed}
              onChange={(event) => updateParams({ detailed: event.target.checked })}
            />
            Detailed
          </label>
        </div>
      </div>
    </Card>
  )

  const header = (
    <PageHeader
      title="Day Book"
      subtitle={
        shownFrom && shownTo && shownFrom !== shownTo
          ? `${formatDate(shownFrom)} to ${formatDate(shownTo)}`
          : shownFrom
            ? formatDate(shownFrom)
            : undefined
      }
      actions={
        <ExportButtons
          basePath="/reports/day-book/export"
          params={query}
          filenameBase="day_book"
          disabled={!response?.success}
        />
      }
    />
  )

  if (loading || (!response && !error)) {
    return <>{header}{filterCard}<Loader /></>
  }

  if (error) return <>{header}{filterCard}<ErrorMessage message={error} /></>

  if (!response.success) {
    return <>{header}{filterCard}<ErrorMessage message={response.error || response.message} /></>
  }

  return (
    <>
      {header}

      {filterCard}

      <Card>
        {rows.length === 0 ? (
          <div className="empty-state">
            <Inbox size={28} strokeWidth={1.5} />
            <span>No vouchers found for this period and selection.</span>
          </div>
        ) : (
          <div className="data-table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Particulars</th>
                  <th>Vch Type</th>
                  <th className="is-numeric">Vch No.</th>
                  <th className="is-numeric">
                    Debit Amount
                    <span className="daybook-qty">Inwards Qty</span>
                  </th>
                  <th className="is-numeric">
                    Credit Amount
                    <span className="daybook-qty">Outwards Qty</span>
                  </th>
                  <th className="daybook-review-col" title="Review and comments">
                    Review
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const target = voucherPath(row)
                  const open = target ? () => navigate(target) : undefined

                  const key = voucherKey(row)
                  const review = notes.reviews[key]
                  const isReviewed = review?.status === 'reviewed'
                  const commentCount = (notes.comments[key] || []).length

                  return (
                    <Fragment key={`${row.guid}-${index}`}>
                      <tr
                        className={target ? 'data-table-row--clickable' : undefined}
                        onClick={open}
                        onKeyDown={
                          target
                            ? (event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                  event.preventDefault()
                                  open()
                                }
                              }
                            : undefined
                        }
                        tabIndex={target ? 0 : undefined}
                        role={target ? 'button' : undefined}
                      >
                        <td>{formatDate(row.date)}</td>
                        <td>
                          <strong>{row.particulars}</strong>
                          {row.is_cancelled && <span className="status-cancelled"> (Cancelled)</span>}
                          {row.is_optional && <em> (Optional)</em>}
                          {row.is_postdated && <em> (Post-dated)</em>}
                          {detailed && row.narration && (
                            <span className="daybook-narration">{row.narration}</span>
                          )}
                        </td>
                        <td>{row.voucher_type}</td>
                        <td className="is-numeric">{row.voucher_number}</td>
                        <td className="is-numeric">
                          {formatAmount(row.debit)}
                          {row.inwards_qty && <em className="daybook-qty">{row.inwards_qty}</em>}
                        </td>
                        <td className="is-numeric">
                          {formatAmount(row.credit)}
                          {row.outwards_qty && <em className="daybook-qty">{row.outwards_qty}</em>}
                        </td>
                        <td className="daybook-review-col">
                          <button
                            type="button"
                            className={
                              isReviewed
                                ? 'daybook-review-btn daybook-review-btn--done'
                                : 'daybook-review-btn'
                            }
                            onClick={(event) => {
                              event.stopPropagation()
                              setActiveRow(row)
                            }}
                            onKeyDown={(event) => event.stopPropagation()}
                            disabled={!companyName}
                            title={
                              !companyName
                                ? 'Select a company to add notes'
                                : isReviewed
                                  ? 'Reviewed — open notes'
                                  : 'Add a comment or mark reviewed'
                            }
                            aria-label={
                              isReviewed
                                ? `Reviewed${commentCount ? `, ${commentCount} comment${commentCount === 1 ? '' : 's'}` : ''} — open notes`
                                : 'Add a comment or mark reviewed'
                            }
                          >
                            {isReviewed ? (
                              <CheckCircle2 size={17} />
                            ) : (
                              <MessageSquare size={16} />
                            )}
                            {commentCount > 0 && (
                              <span className="daybook-review-count">{commentCount}</span>
                            )}
                          </button>
                        </td>
                      </tr>
                      {detailed && <DetailLines row={row} />}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="table-footer">
          <span className="daybook-count">
            {response.count ?? rows.length} voucher{(response.count ?? rows.length) === 1 ? '' : 's'}
          </span>
          <span>Grand Total</span>
          <span>Debit: {amountFormat.format(Number(response.total_debit) || 0)}</span>
          <span>Credit: {amountFormat.format(Number(response.total_credit) || 0)}</span>
        </div>
      </Card>

      {notesError && !activeRow && (
        <p className="selection-error">
          <AlertCircle size={16} />
          {notesError}
        </p>
      )}

      <DayBookReviewDrawer
        key={activeRow ? voucherKey(activeRow) : 'none'}
        row={activeRow}
        review={activeRow ? notes.reviews[voucherKey(activeRow)] : null}
        comments={activeRow ? notes.comments[voucherKey(activeRow)] || [] : []}
        savingReview={savingReview}
        savingComment={savingComment}
        error={activeRow ? notesError : null}
        onClose={() => {
          setActiveRow(null)
          setNotesError(null)
        }}
        onToggleReview={handleToggleReview}
        onAddComment={handleAddComment}
        onDeleteComment={handleDeleteComment}
      />
    </>
  )
}

export default DayBook
