import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { AlertCircle, ArrowDownLeft, ArrowUpRight, RefreshCw } from 'lucide-react'

import { useFetch } from '../hooks/useFetch'
import PageHeader from '../components/layout/PageHeader'
import Loader from '../components/common/Loader'
import ErrorMessage from '../components/common/ErrorMessage'
import Card from '../components/common/Card'
import StatCard from '../components/common/StatCard'
import BillsOutstandingTable from '../components/common/BillsOutstandingTable'
import ExportButtons from '../components/common/ExportButtons'
import FinancialYearPresets from '../components/common/FinancialYearPresets'
import { useCompanyFinancialYear } from './trialBalance/useCompanyFinancialYear'
import { formatDate } from '../utils/format'

const TYPE_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'receivable', label: 'Receivable' },
  { value: 'payable', label: 'Payable' },
]

/*
 * Pending Invoices - laid out like Tally's "Bills Receivable" report:
 *
 *   Date | Ref. No. | Party's Name | Pending Amount | Due on | Overdue by days
 *
 * Double-click a bill to see the vouchers behind it (Purchase / Sales /
 * Payment / Receipt ... with amount Cr/Dr); double-click a voucher to open
 * it. Receivable and payable bills are listed together; the Type column and
 * the filter above the table tell them apart.
 *
 * Period: the From Date / To Date live in the URL
 * (?from_date=...&to_date=...), like Profit & Loss. They are sent to Tally
 * as SVFROMDATE / SVTODATE - the same period you set with F2 in Tally - so
 * the bills, their pending amounts and the overdue days describe that
 * period, and the drilldown lists vouchers up to the To Date. With no dates
 * in the URL the company's own financial year (from Tally's company data)
 * is used; if Tally gives none, Tally's active period applies.
 *
 * Nothing here is hardcoded: every figure comes from /reports/pending-invoices,
 * which reads Tally's Bills Receivable, Bills Payable and bill allocations.
 * The page always asks for a live read (force_refresh) so it bypasses both
 * the server and browser caches; "Refresh" re-reads Tally on demand.
 */
function PendingInvoices() {
  const [searchParams, setSearchParams] = useSearchParams()
  const financialYear = useCompanyFinancialYear()

  const [typeFilter, setTypeFilter] = useState('all')
  const [refreshToken, setRefreshToken] = useState(0)

  // Edits made in the date inputs but not applied yet.
  const [draft, setDraft] = useState({ from: null, to: null })
  const [dateError, setDateError] = useState(null)

  const urlFrom = searchParams.get('from_date') || ''
  const urlTo = searchParams.get('to_date') || ''
  const hasUrlDates = Boolean(urlFrom || urlTo)

  const fromDate = urlFrom || financialYear.from
  const toDate = urlTo || financialYear.to

  const inputFrom = draft.from ?? fromDate
  const inputTo = draft.to ?? toDate

  const datesReady = hasUrlDates || financialYear.ready

  const dates = { from_date: fromDate, to_date: toDate }

  const query = new URLSearchParams({ force_refresh: 'true' })
  if (fromDate) query.set('from_date', fromDate)
  if (toDate) query.set('to_date', toDate)
  if (refreshToken) query.set('refresh', String(refreshToken))
  const path = datesReady ? `/reports/pending-invoices?${query.toString()}` : null

  const { data: response, loading, error } = useFetch(path)

  function applyDates(event) {
    event.preventDefault()

    if (!inputFrom || !inputTo) {
      setDateError('Select both a From Date and a To Date.')
      return
    }

    if (inputFrom > inputTo) {
      setDateError('From Date cannot be later than To Date.')
      return
    }

    setDateError(null)
    setDraft({ from: null, to: null })
    setSearchParams({ from_date: inputFrom, to_date: inputTo }, { replace: true })
  }

  function resetDates() {
    setDateError(null)
    setDraft({ from: null, to: null })
    setSearchParams({}, { replace: true })
  }

  function applyPreset({ from, to }) {
    setDateError(null)
    setDraft({ from: null, to: null })
    setSearchParams({ from_date: from, to_date: to }, { replace: true })
  }

  const dateFilter = (
    <Card title="Period">
      <form className="ledger-filters" onSubmit={applyDates}>
        <div className="form-field form-field--date">
          <label htmlFor="pending-from">From Date</label>
          <input
            id="pending-from"
            type="date"
            value={inputFrom}
            onChange={(event) => setDraft((d) => ({ ...d, from: event.target.value }))}
          />
        </div>

        <div className="form-field form-field--date">
          <label htmlFor="pending-to">To Date</label>
          <input
            id="pending-to"
            type="date"
            value={inputTo}
            onChange={(event) => setDraft((d) => ({ ...d, to: event.target.value }))}
          />
        </div>

        <button type="submit" className="btn">
          Apply
        </button>

        <FinancialYearPresets from={fromDate} to={toDate} onSelect={applyPreset} />

        {financialYear.from && financialYear.to && (
          <button type="button" className="btn btn-secondary" onClick={resetDates}>
            Company financial year
          </button>
        )}
      </form>

      {dateError && (
        <p className="selection-error">
          <AlertCircle size={16} />
          {dateError}
        </p>
      )}
    </Card>
  )

  const subtitle =
    fromDate && toDate
      ? `Period ${formatDate(fromDate)} to ${formatDate(toDate)}`
      : undefined

  const header = (
    <PageHeader
      title="Pending Invoices"
      subtitle={subtitle}
      actions={
        <>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setRefreshToken(Date.now())}
            disabled={loading || !datesReady}
            title="Read the latest data from Tally"
          >
            <RefreshCw size={14} /> Refresh from Tally
          </button>
          <ExportButtons
            basePath="/reports/pending-invoices/export"
            filenameBase="pending_invoices"
            params={dates}
            disabled={!datesReady}
          />
        </>
      }
    />
  )

  // `!response && !error` covers the one render right after the dates
  // become ready, before useFetch has flagged the request as loading.
  if (!datesReady || loading || (!response && !error)) {
    return <>{header}{dateFilter}<Loader /></>
  }

  if (error) return <>{header}{dateFilter}<ErrorMessage message={error} /></>

  if (!response.success) {
    return <>{header}{dateFilter}<ErrorMessage message={response.error || response.message} /></>
  }

  const { invoices = [], total_receivable, total_payable } = response.data || {}
  const visible =
    typeFilter === 'all' ? invoices : invoices.filter((invoice) => invoice.type === typeFilter)

  return (
    <>
      {header}
      {dateFilter}

      <div className="stat-grid">
        <StatCard label="Total Receivable" value={total_receivable} tone="info" icon={ArrowDownLeft} />
        <StatCard label="Total Payable" value={total_payable} tone="warning" icon={ArrowUpRight} />
      </div>

      <Card
        title="Pending Bills"
        actions={
          <div className="segmented" role="group" aria-label="Filter by type">
            {TYPE_FILTERS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`segmented-option${typeFilter === option.value ? ' segmented-option--active' : ''}`}
                aria-pressed={typeFilter === option.value}
                onClick={() => setTypeFilter(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        }
      >
        {/* key resets the open drilldown when the filter changes */}
        <BillsOutstandingTable key={typeFilter} bills={visible} showType />
      </Card>
    </>
  )
}

export default PendingInvoices
