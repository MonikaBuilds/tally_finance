import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AlertCircle, ArrowDownLeft, ArrowUpRight, RefreshCw, Wallet } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import StatCard from '../../components/common/StatCard'
import FinancialYearPresets from '../../components/common/FinancialYearPresets'
import { useCompanyFinancialYear } from '../trialBalance/useCompanyFinancialYear'
import { formatCurrencyExact, formatDate } from '../../utils/format'
import './cashflow.css'

// Tally Prime's Cash Flow screen: one row per month with Cash Movement
// (Inflow / Outflow) and Nett Flow, plus the Grand Total. Clicking a month
// opens the Cash Flow Summary for that month.
function CashFlow() {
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
    datesReady ? `/reports/cash-flow${qs ? `?${qs}` : ''}` : null,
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
          <label htmlFor="cashflow-from">From Date</label>
          <input
            id="cashflow-from"
            type="date"
            value={inputFrom}
            onChange={(event) => setDraft((d) => ({ ...d, from: event.target.value }))}
          />
        </div>

        <div className="form-field form-field--date">
          <label htmlFor="cashflow-to">To Date</label>
          <input
            id="cashflow-to"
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
      title="Cash Flow"
      subtitle={resolvedFrom && resolvedTo ? `Period ${formatDate(resolvedFrom)} to ${formatDate(resolvedTo)}` : undefined}
      actions={
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setRefreshToken(Date.now())}
          disabled={loading || !datesReady}
          title="Read the latest vouchers from Tally"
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
    return <>{header}{periodCard}<ErrorMessage message={response?.error || response?.message || 'Cash Flow could not be loaded.'} /></>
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
    navigate(`/reports/cash-flow/summary?${params.toString()}`)
  }

  return (
    <>
      {header}
      {periodCard}

      <div className="stat-grid">
        <StatCard label="Cash Inflow" value={totals.inflow} tone="info" icon={ArrowDownLeft} />
        <StatCard label="Cash Outflow" value={totals.outflow} tone="warning" icon={ArrowUpRight} />
        <StatCard label="Nett Cash Flow" value={totals.net} tone="default" icon={Wallet} />
      </div>

      <Card title="Cash Flow">
        {months.length === 0 ? (
          <p className="empty-state"><Wallet size={24} /> No months in this period.</p>
        ) : (
          <div className="data-table-scroll">
            <table className="data-table cf-months">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="is-numeric">Cash Inflow</th>
                  <th className="is-numeric">Cash Outflow</th>
                  <th className="is-numeric">Nett Flow</th>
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
                    title={`Open Cash Flow Summary for ${row.label}`}
                  >
                    <td>{row.month}</td>
                    <td className="is-numeric">{formatCurrencyExact(row.inflow)}</td>
                    <td className="is-numeric">{formatCurrencyExact(row.outflow)}</td>
                    <td className="is-numeric">{formatCurrencyExact(row.net)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>Grand Total</td>
                  <td className="is-numeric">{formatCurrencyExact(totals.inflow || 0)}</td>
                  <td className="is-numeric">{formatCurrencyExact(totals.outflow || 0)}</td>
                  <td className="is-numeric">{formatCurrencyExact(totals.net || 0)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}

export default CashFlow
