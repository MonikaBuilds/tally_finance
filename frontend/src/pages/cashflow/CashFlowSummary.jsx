import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, RefreshCw, Wallet } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import StatCard from '../../components/common/StatCard'
import { formatCurrencyExact, formatDate } from '../../utils/format'
import './cashflow.css'

// Tally's "Cash Flow Summary": the groups that make up one month's inflow
// and outflow. Clicking a group opens its Group Cash Flow (the ledgers
// behind that figure).
function CashFlowSummary() {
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
    fromDate && toDate ? `/reports/cash-flow/summary?${query.toString()}` : null,
  )

  const back = () => navigate(-1)

  const header = (
    <PageHeader
      title="Cash Flow Summary"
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
            title="Read the latest vouchers from Tally"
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
    return <>{header}<ErrorMessage message="Open this summary from the Cash Flow report." /></>
  }

  if (loading || (!response && !error)) {
    return <>{header}<Loader /></>
  }

  if (error) return <>{header}<ErrorMessage message={error} /></>

  if (!response?.success) {
    return <>{header}<ErrorMessage message={response?.error || response?.message || 'Cash Flow Summary could not be loaded.'} /></>
  }

  const data = response.data || {}
  const inflow = Array.isArray(data.inflow) ? data.inflow : []
  const outflow = Array.isArray(data.outflow) ? data.outflow : []

  function openGroup(group, side) {
    const params = new URLSearchParams({
      from_date: fromDate,
      to_date: toDate,
      group,
      side,
    })
    if (month) params.set('month', month)
    navigate(`/reports/cash-flow/group?${params.toString()}`)
  }

  const renderGroups = (rows, side, emptyText) => (
    rows.length === 0 ? (
      <p className="cf-empty">{emptyText}</p>
    ) : (
      <div className="cf-group-list">
        {rows.map((row) => (
          <button
            key={row.group}
            type="button"
            className="cf-group-row"
            onClick={() => openGroup(row.group, side)}
            title={`Open Group Cash Flow for ${row.group}`}
          >
            <span className="cf-group-name">{row.group}</span>
            <span className="cf-group-amount">{formatCurrencyExact(row.amount)}</span>
          </button>
        ))}
      </div>
    )
  )

  return (
    <>
      {header}

      <div className="stat-grid">
        <StatCard label="Total Inflow" value={data.total_inflow} tone="info" icon={ArrowDownLeft} />
        <StatCard label="Total Outflow" value={data.total_outflow} tone="warning" icon={ArrowUpRight} />
        <StatCard label="Nett Flow" value={data.net} tone="default" icon={Wallet} />
      </div>

      <div className="cf-two-col">
        <Card title="Inflow">
          {renderGroups(inflow, 'inflow', 'No inflow groups in this period.')}
        </Card>

        <Card title="Outflow">
          {renderGroups(outflow, 'outflow', 'No outflow groups in this period.')}
        </Card>
      </div>
    </>
  )
}

export default CashFlowSummary
