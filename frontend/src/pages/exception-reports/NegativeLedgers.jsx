import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AlertCircle } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import FinancialYearPresets from '../../components/common/FinancialYearPresets'
import { useCompanyFinancialYear } from '../trialBalance/useCompanyFinancialYear'
import { formatCurrencyExact, formatDate, financialYearRange } from '../../utils/format'
import { canOpen, readCurrentUser } from '../../utils/permissions'
import ExceptionReportTabs from './ExceptionReportTabs'

// Tally's Exception Reports > Negative Ledgers. Each row opens the existing
// Ledger Monthly Summary (then month -> vouchers -> accounting voucher).
function NegativeLedgers() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const financialYear = useCompanyFinancialYear()

  const [draft, setDraft] = useState({ from: null, to: null })
  const [dateError, setDateError] = useState(null)

  const urlFrom = searchParams.get('from_date') || ''
  const urlTo = searchParams.get('to_date') || ''

  const fallbackYear = financialYearRange(0)
  const fromDate = urlFrom || financialYear.from || fallbackYear.from
  const toDate = urlTo || financialYear.to || fallbackYear.to
  const inputFrom = draft.from ?? fromDate ?? ''
  const inputTo = draft.to ?? toDate ?? ''

  const query = new URLSearchParams()
  if (fromDate) query.set('from_date', fromDate)
  if (toDate) query.set('to_date', toDate)

  const { data: response, loading, error } = useFetch(
    fromDate && toDate ? `/reports/exception-reports/negative-ledgers?${query.toString()}` : null,
  )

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

  function applyPreset({ from, to }) {
    setDateError(null)
    setDraft({ from: null, to: null })
    setSearchParams({ from_date: from, to_date: to }, { replace: true })
  }

  function resetDates() {
    setDateError(null)
    setDraft({ from: null, to: null })
    setSearchParams({}, { replace: true })
  }

  const periodCard = (
    <Card title="Period">
      <form className="ledger-filters" onSubmit={applyDates}>
        <div className="form-field form-field--date">
          <label htmlFor="negative-ledgers-from">From Date</label>
          <input
            id="negative-ledgers-from"
            type="date"
            value={inputFrom}
            onChange={(event) => setDraft((d) => ({ ...d, from: event.target.value }))}
          />
        </div>
        <div className="form-field form-field--date">
          <label htmlFor="negative-ledgers-to">To Date</label>
          <input
            id="negative-ledgers-to"
            type="date"
            value={inputTo}
            onChange={(event) => setDraft((d) => ({ ...d, to: event.target.value }))}
          />
        </div>
        <button type="submit" className="btn">Apply</button>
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

  const header = (
    <PageHeader
      title="Negative Ledgers"
      subtitle={
        fromDate && toDate
          ? `List of negative ledger accounts — ${formatDate(fromDate)} to ${formatDate(toDate)}`
          : 'List of negative ledger accounts'
      }
      backFallback="/reports"
    />
  )

  const tabs = <ExceptionReportTabs />

  if (!fromDate || !toDate || loading || (!response && !error)) {
    return <>{header}{tabs}{periodCard}<Loader /></>
  }

  if (error) return <>{header}{tabs}{periodCard}<ErrorMessage message={error} /></>

  if (!response?.success) {
    return <>{header}{tabs}{periodCard}<ErrorMessage message={response?.error || response?.message || 'Unable to fetch Negative Ledgers.'} /></>
  }

  const rows = Array.isArray(response.report) ? response.report : []

  const canOpenLedger = canOpen(readCurrentUser(), '/reports/ledger')

  function openLedger(name) {
    if (!canOpenLedger) return
    const params = new URLSearchParams({ ledger: name })
    if (fromDate) params.set('from_date', fromDate)
    if (toDate) params.set('to_date', toDate)
    navigate(`/reports/ledger?${params.toString()}`)
  }

  return (
    <>
      {header}
      {tabs}
      {periodCard}

      <Card title={`List of Negative Ledger A/cs (${rows.length})`}>
        <div className="data-table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Particulars</th>
                <th className="is-numeric">Closing Balance — Debit</th>
                <th className="is-numeric">Closing Balance — Credit</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={3}>
                    <div className="empty-state">
                      <span>No negative ledgers as on {formatDate(toDate)}.</span>
                    </div>
                  </td>
                </tr>
              ) : rows.map((row, index) => (
                <tr
                  key={`${row.name}-${index}`}
                  className={canOpenLedger ? 'data-table-row--clickable' : undefined}
                  onClick={canOpenLedger ? () => openLedger(row.name) : undefined}
                  onKeyDown={
                    canOpenLedger
                      ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            openLedger(row.name)
                          }
                        }
                      : undefined
                  }
                  tabIndex={canOpenLedger ? 0 : undefined}
                  title={canOpenLedger ? `Open ledger summary for ${row.name}` : undefined}
                >
                  <td>{row.name}</td>
                  <td className="is-numeric">{row.debit ? formatCurrencyExact(row.debit) : ''}</td>
                  <td className="is-numeric">{row.credit ? formatCurrencyExact(row.credit) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  )
}

export default NegativeLedgers
