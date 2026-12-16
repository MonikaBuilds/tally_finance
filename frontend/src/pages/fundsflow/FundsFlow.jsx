import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AlertCircle, ArrowDownLeft, ArrowUpRight, Info, RefreshCw, Wallet } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import StatCard from '../../components/common/StatCard'
import FinancialYearPresets from '../../components/common/FinancialYearPresets'
import { useCompanyFinancialYear } from '../trialBalance/useCompanyFinancialYear'
import { formatCurrencyExact, formatDate } from '../../utils/format'
import { formatFlow, isNegative } from './fundsFlowFormat'
import '../cashflow/cashflow.css'
import './fundsflow.css'

// Tally Prime's Funds Flow screen: one row per month with the Working
// Capital Opening / Closing and the Funds Flow (the change), plus the Grand
// Total. Clicking a month opens the Funds Flow Summary for that month.
function FundsFlow() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const financialYear = useCompanyFinancialYear()

  const [refreshToken, setRefreshToken] = useState(0)
  const [draft, setDraft] = useState({ from: null, to: null })
  const [dateError, setDateError] = useState(null)

  const urlFrom = searchParams.get('from_date') || ''
  const urlTo = searchParams.get('to_date') || ''
  const hasUrlDates = Boolean(urlFrom && urlTo)

  const fromDate = urlFrom || financialYear.from
  const toDate = urlTo || financialYear.to
  const datesReady = hasUrlDates || financialYear.ready

  const query = new URLSearchParams()
  if (fromDate) query.set('from_date', fromDate)
  if (toDate) query.set('to_date', toDate)
  if (refreshToken) query.set('refresh', String(refreshToken))

  const qs = query.toString()
  const { data: response, loading, error } = useFetch(
    datesReady ? `/reports/funds-flow${qs ? `?${qs}` : ''}` : null,
  )

  const resolvedFrom = fromDate || response?.data?.from_date || ''
  const resolvedTo = toDate || response?.data?.to_date || ''
  const inputFrom = draft.from ?? resolvedFrom
  const inputTo = draft.to ?? resolvedTo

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
          <label htmlFor="fundsflow-from">From Date</label>
          <input
            id="fundsflow-from"
            type="date"
            value={inputFrom}
            onChange={(event) => setDraft((d) => ({ ...d, from: event.target.value }))}
          />
        </div>

        <div className="form-field form-field--date">
          <label htmlFor="fundsflow-to">To Date</label>
          <input
            id="fundsflow-to"
            type="date"
            value={inputTo}
            onChange={(event) => setDraft((d) => ({ ...d, to: event.target.value }))}
          />
        </div>

        <button type="submit" className="btn">Apply</button>

        <FinancialYearPresets from={resolvedFrom} to={resolvedTo} onSelect={applyPreset} />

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
      title="Funds Flow"
      subtitle={resolvedFrom && resolvedTo ? `Period ${formatDate(resolvedFrom)} to ${formatDate(resolvedTo)}` : undefined}
      actions={
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setRefreshToken(Date.now())}
          disabled={loading || !datesReady}
          title="Read the latest figures from Tally"
        >
          <RefreshCw size={14} /> Refresh from Tally
        </button>
      }
    />
  )

  if (!datesReady || loading || (!response && !error)) {
    return <>{header}{periodCard}<Loader /></>
  }

  if (error) return <>{header}{periodCard}<ErrorMessage message={error} /></>

  if (!response?.success) {
    return <>{header}{periodCard}<ErrorMessage message={response?.error || response?.message || 'Funds Flow could not be loaded.'} /></>
  }

  const data = response.data || {}
  const months = Array.isArray(data.months) ? data.months : []
  const totals = data.totals || {}

  function openSummary(row) {
    const params = new URLSearchParams({
      from_date: row.from_date,
      to_date: row.to_date,
      month: row.label,
    })
    navigate(`/reports/funds-flow/summary?${params.toString()}`)
  }

  return (
    <>
      {header}
      {periodCard}

      {data.opening_source === 'derived' && (
        <p className="ff-note">
          <Info size={16} />
          The first month starts with the company's books, so its opening working
          capital is derived from that month's sources and applications.
        </p>
      )}

      <div className="stat-grid">
        <StatCard label="Opening Working Capital" value={totals.opening} tone="info" icon={ArrowDownLeft} />
        <StatCard label="Closing Working Capital" value={totals.closing} tone="warning" icon={ArrowUpRight} />
        <StatCard label="Funds Flow" value={totals.funds_flow} tone="default" icon={Wallet} />
      </div>

      <Card title="Funds Flow">
        {months.length === 0 ? (
          <p className="empty-state"><Wallet size={24} /> No months in this period.</p>
        ) : (
          <div className="data-table-scroll">
            <table className="data-table cf-months">
              <thead>
                <tr>
                  <th rowSpan={2}>Particulars</th>
                  <th className="is-numeric" colSpan={2}>Working Capital</th>
                  <th className="is-numeric" rowSpan={2}>Funds Flow</th>
                </tr>
                <tr>
                  <th className="is-numeric">Opening</th>
                  <th className="is-numeric">Closing</th>
                </tr>
              </thead>
              <tbody>
                {months.map((row) => (
                  <tr
                    key={row.month_key}
                    className="data-table-row--clickable"
                    onClick={() => openSummary(row)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        openSummary(row)
                      }
                    }}
                    tabIndex={0}
                    title={`Open Funds Flow Summary for ${row.label}`}
                  >
                    <td>{row.month}</td>
                    <td className="is-numeric">{formatCurrencyExact(row.opening)}</td>
                    <td className="is-numeric">{formatCurrencyExact(row.closing)}</td>
                    <td className={`is-numeric${isNegative(row.funds_flow) ? ' ff-negative' : ''}`}>
                      {Math.abs(row.funds_flow) < 0.005 ? '' : formatFlow(row.funds_flow)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>Grand Total</td>
                  <td className="is-numeric">{formatCurrencyExact(totals.opening || 0)}</td>
                  <td className="is-numeric">{formatCurrencyExact(totals.closing || 0)}</td>
                  <td className={`is-numeric${isNegative(totals.funds_flow) ? ' ff-negative' : ''}`}>
                    {formatFlow(totals.funds_flow || 0)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}

export default FundsFlow
