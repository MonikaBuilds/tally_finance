import { Fragment, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AlertCircle, RefreshCw, Scale } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import FinancialYearPresets from '../../components/common/FinancialYearPresets'
import { useCompanyFinancialYear } from '../trialBalance/useCompanyFinancialYear'
import { formatDate } from '../../utils/format'
import './ratioAnalysis.css'

// Tally prints amounts with paise and no currency symbol, e.g.
// "1,04,80,946.53 Dr". Keep that exact presentation here.
const amountFormat = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function formatAmount(row) {
  if (row.amount === null || row.amount === undefined || Number(row.amount) === 0) {
    return ''
  }

  return `${amountFormat.format(row.amount)}${row.side ? ` ${row.side}` : ''}`
}

/*
 * Where a Ratio Analysis row leads. Every target is an existing report,
 * so the drill-down never duplicates a route:
 *
 *   Working Capital      -> /reports/funds-flow
 *   Cash-in-Hand / Bank / Debtors / Creditors / Sales / Purchases
 *                        -> /reports/group-summary
 *                           (then a ledger opens /reports/ledger?view=monthly,
 *                            a month opens /reports/ledger/month, and a
 *                            voucher opens /reports/voucher)
 *   Stock-in-Hand        -> /reports/closing-stock
 *   Nett Profit / Loss   -> /reports/profit-loss
 *
 * The selected From / To dates travel in the URL so the routed report
 * opens on exactly the same period.
 */
function drillPath(drill, dates) {
  if (!drill) return null

  const params = new URLSearchParams()
  if (dates.from_date) params.set('from_date', dates.from_date)
  if (dates.to_date) params.set('to_date', dates.to_date)

  if (drill.kind === 'funds_flow') {
    return `/reports/funds-flow?${params.toString()}`
  }

  if (drill.kind === 'group_summary') {
    params.set('group', drill.group)
    return `/reports/group-summary?${params.toString()}`
  }

  if (drill.kind === 'closing_stock') {
    return `/reports/closing-stock?${params.toString()}`
  }

  if (drill.kind === 'profit_loss') {
    return `/reports/profit-loss?${params.toString()}`
  }

  if (drill.kind === 'balance_sheet') {
    return `/reports/balance-sheet?${params.toString()}`
  }

  if (drill.kind === 'payment_performance') {
    params.set('group', drill.group || 'Sundry Debtors')
    return `/reports/ratio-analysis/payment-performance?${params.toString()}`
  }

  return null
}

function RatioAnalysis() {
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

  const { data: response, loading, error } = useFetch(
    datesReady ? `/reports/ratio-analysis?${query.toString()}` : null,
    { timeoutMs: 60000 },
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
          <label htmlFor="ratio-from">From Date</label>
          <input
            id="ratio-from"
            type="date"
            value={inputFrom}
            onChange={(event) => setDraft((d) => ({ ...d, from: event.target.value }))}
          />
        </div>

        <div className="form-field form-field--date">
          <label htmlFor="ratio-to">To Date</label>
          <input
            id="ratio-to"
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

  const companyName = sessionStorage.getItem('selected_company') || ''
  const subtitleParts = []
  if (companyName) subtitleParts.push(companyName)
  if (resolvedFrom && resolvedTo) {
    subtitleParts.push(`Period ${formatDate(resolvedFrom)} to ${formatDate(resolvedTo)}`)
  }

  const header = (
    <PageHeader
      title="Ratio Analysis"
      subtitle={subtitleParts.length ? subtitleParts.join(' · ') : undefined}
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
    return (
      <>
        {header}
        {periodCard}
        <ErrorMessage
          message={response?.error || response?.message || 'Ratio Analysis could not be loaded.'}
        />
      </>
    )
  }

  const data = response.data || {}
  const groups = Array.isArray(data.principal_groups) ? data.principal_groups : []
  const ratios = Array.isArray(data.principal_ratios) ? data.principal_ratios : []
  const dates = { from_date: resolvedFrom, to_date: resolvedTo }

  function openRow(row) {
    const path = drillPath(row.drill, dates)
    if (path) navigate(path)
  }

  return (
    <>
      {header}
      {periodCard}

      <div className="ra-grid">
        <Card title="Principal Groups">
          {groups.length === 0 ? (
            <p className="ra-empty"><Scale size={24} /> No principal groups were returned by Tally.</p>
          ) : (
            <div className="data-table-scroll">
              <table className="data-table ra-table">
                <thead>
                  <tr>
                    <th>Particulars</th>
                    <th className="is-numeric">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((row) => {
                    const path = drillPath(row.drill, dates)

                    return (
                      <Fragment key={row.key}>
                        <tr
                          className={path ? 'data-table-row--clickable' : undefined}
                          onClick={path ? () => openRow(row) : undefined}
                          onKeyDown={path ? (event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault()
                              openRow(row)
                            }
                          } : undefined}
                          tabIndex={path ? 0 : undefined}
                          title={path ? `Open ${row.label}` : undefined}
                        >
                          <td>
                            <span className="ra-label">{row.label}</span>
                            {row.hint && <span className="ra-hint">{row.hint}</span>}
                          </td>
                          <td className="is-numeric ra-value">
                            {row.kind === 'ratio'
                              ? (row.display || '')
                              : formatAmount(row)}
                          </td>
                        </tr>

                        {(row.children || []).map((child) => (
                          <tr key={child.key} className="ra-row--sub">
                            <td>
                              <span className="ra-label">{child.label}</span>
                            </td>
                            <td className="is-numeric ra-value">{formatAmount(child)}</td>
                          </tr>
                        ))}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Principal Ratios">
          {ratios.length === 0 ? (
            <p className="ra-empty"><Scale size={24} /> No principal ratios were returned by Tally.</p>
          ) : (
            <div className="data-table-scroll">
              <table className="data-table ra-table">
                <thead>
                  <tr>
                    <th>Particulars</th>
                    <th className="is-numeric">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {ratios.map((row) => {
                    const path = drillPath(row.drill, dates)

                    return (
                      <tr
                        key={row.key}
                        className={path ? 'data-table-row--clickable' : undefined}
                        onClick={path ? () => navigate(path) : undefined}
                        onKeyDown={path ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            navigate(path)
                          }
                        } : undefined}
                        tabIndex={path ? 0 : undefined}
                        title={path ? `Open ${row.label}` : undefined}
                      >
                        <td>
                          <span className="ra-label">{row.label}</span>
                          {row.hint && <span className="ra-hint">{row.hint}</span>}
                        </td>
                        <td className="is-numeric ra-value">{row.display || ''}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <p className="ra-note">
        Working Capital opens Funds Flow. Cash-in-Hand, Bank, Debtors, Creditors,
        Sales and Purchases open their Group Summary, then a ledger&apos;s Monthly
        Summary and its vouchers. Current, Quick, Debt/Equity, Return on Investment
        and Return on Working Capital open the Balance Sheet; Gross Profit, Nett
        Profit, Operating Cost and the turnover figures open the Profit &amp; Loss;
        Recv. Turnover opens Tally&apos;s Group Payment Performance, and a debtor
        there opens its Ledger Payment Performance — each on the same From/To
        dates. Every figure is read live from Tally for the selected period.
      </p>
    </>
  )
}

export default RatioAnalysis
