import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AlertCircle, ArrowDownLeft, ArrowLeft, ArrowUpRight, RefreshCw, Wallet } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import StatCard from '../../components/common/StatCard'
import { formatCurrencyExact, formatDate } from '../../utils/format'
import { formatFlow } from './fundsFlowFormat'
import '../cashflow/cashflow.css'
import './fundsflow.css'

// Tally's "Funds Flow Summary": the Sources and Applications of one month.
//  - A group (e.g. Loans (Liability)) opens its Group Funds Flow.
//  - Nett Profit / Nett Loss opens the Profit & Loss for the same period.
function FundsFlowSummary() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const [refreshToken, setRefreshToken] = useState(0)

  const fromDate = searchParams.get('from_date') || ''
  const toDate = searchParams.get('to_date') || ''
  const month = searchParams.get('month') || ''

  const query = new URLSearchParams()
  if (fromDate) query.set('from_date', fromDate)
  if (toDate) query.set('to_date', toDate)
  if (month) query.set('month', month)
  if (refreshToken) query.set('refresh', String(refreshToken))

  const { data: response, loading, error } = useFetch(
    fromDate && toDate ? `/reports/funds-flow/summary?${query.toString()}` : null,
  )

  const back = () => navigate(-1)

  const header = (
    <PageHeader
      title="Funds Flow Summary"
      subtitle={
        fromDate && toDate
          ? `${month ? `${month} · ` : ''}${formatDate(fromDate)} to ${formatDate(toDate)}`
          : undefined
      }
      actions={
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setRefreshToken(Date.now())}
            disabled={loading || !fromDate || !toDate}
            title="Read the latest figures from Tally"
          >
            <RefreshCw size={14} /> Refresh from Tally
          </button>
          <button type="button" className="btn btn-secondary" onClick={back}>
            <ArrowLeft size={14} /> Back
          </button>
        </div>
      }
    />
  )

  if (!fromDate || !toDate) {
    return <>{header}<ErrorMessage message="Open this summary from the Funds Flow report." /></>
  }

  if (loading || (!response && !error)) {
    return <>{header}<Loader /></>
  }

  if (error) return <>{header}<ErrorMessage message={error} /></>

  if (!response?.success) {
    return <>{header}<ErrorMessage message={response?.error || response?.message || 'Funds Flow Summary could not be loaded.'} /></>
  }

  const data = response.data || {}
  const sources = Array.isArray(data.sources) ? data.sources : []
  const applications = Array.isArray(data.applications) ? data.applications : []

  function openRow(row, side) {
    if (row.kind === 'profit_loss') {
      // Open Profit & Loss for the exact period of this Funds Flow Summary,
      // matching Tally's own drill-down period (e.g. 1-Jun-25 to 30-Jun-25).
      const params = new URLSearchParams({
        from_date: fromDate,
        to_date: toDate,
      })
      navigate(`/reports/profit-loss?${params.toString()}`)
      return
    }

    const params = new URLSearchParams({
      from_date: fromDate,
      to_date: toDate,
      group: row.group,
      side,
    })
    if (month) params.set('month', month)
    navigate(`/reports/funds-flow/group?${params.toString()}`)
  }

  const renderRows = (rows, side, total, emptyText) => (
    rows.length === 0 ? (
      <p className="cf-empty">{emptyText}</p>
    ) : (
      <>
        <div className="cf-group-list">
          {rows.map((row) => (
            <button
              key={`${row.kind}::${row.group}`}
              type="button"
              className="cf-group-row"
              onClick={() => openRow(row, side)}
              title={
                row.kind === 'profit_loss'
                  ? `Open Profit & Loss for ${formatDate(fromDate)} to ${formatDate(toDate)}`
                  : `Open Group Funds Flow for ${row.group}`
              }
            >
              <span className="cf-group-name">{row.group}</span>
              <span className="cf-group-amount">{formatCurrencyExact(row.amount)}</span>
            </button>
          ))}
        </div>
        <div className="ff-total-row">
          <span>Total</span>
          <span>{formatCurrencyExact(total)}</span>
        </div>
      </>
    )
  )

  return (
    <>
      {header}

      {data.profit_loss_verified === false && (
        <p className="ff-note ff-note--warning">
          <AlertCircle size={16} />
          Tally did not confirm the period it used for the Nett Profit / Nett Loss
          line, so that figure may not belong to this period.
        </p>
      )}

      {data.reconciled === false && (
        <p className="ff-note ff-note--warning">
          <AlertCircle size={16} />
          Tally's working capital changed by {formatFlow(data.working_capital_change)} in this
          period, but the sources and applications below net to {formatFlow(data.funds_flow)}.
          The difference of {formatFlow(data.difference)} comes from entries the vouchers
          do not explain (for example a change to an opening balance).
        </p>
      )}

      <div className="stat-grid">
        <StatCard label="Total Sources" value={data.total_sources} tone="info" icon={ArrowDownLeft} />
        <StatCard label="Total Applications" value={data.total_applications} tone="warning" icon={ArrowUpRight} />
        <StatCard label="Funds Flow" value={data.funds_flow} tone="default" icon={Wallet} />
      </div>

      <div className="cf-two-col">
        <Card title="Sources">
          {renderRows(sources, 'source', data.total_sources, 'No sources in this period.')}
        </Card>

        <Card title="Applications">
          {renderRows(applications, 'application', data.total_applications, 'No applications in this period.')}
        </Card>
      </div>
    </>
  )
}

export default FundsFlowSummary
