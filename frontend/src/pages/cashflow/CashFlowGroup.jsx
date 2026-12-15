import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ArrowLeft, BookOpen, RefreshCw } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import StatCard from '../../components/common/StatCard'
import { formatCurrencyExact, formatDate } from '../../utils/format'
import './cashflow.css'

// Tally's "Group Cash Flow": the ledgers that make up one group of the
// month's inflow or outflow. Clicking a ledger opens the existing Ledger
// report for the same period (no duplicate ledger route).
function CashFlowGroup() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const [refreshToken, setRefreshToken] = useState(0)

  const fromDate = searchParams.get('from_date') || ''
  const toDate = searchParams.get('to_date') || ''
  const group = searchParams.get('group') || ''
  const side = searchParams.get('side') || ''
  const month = searchParams.get('month') || ''

  const query = new URLSearchParams()
  if (fromDate) query.set('from_date', fromDate)
  if (toDate) query.set('to_date', toDate)
  if (group) query.set('group', group)
  if (side) query.set('side', side)
  if (month) query.set('month', month)
  if (refreshToken) query.set('refresh', String(refreshToken))

  const { data: response, loading, error } = useFetch(
    fromDate && toDate && group && side
      ? `/reports/cash-flow/group?${query.toString()}`
      : null,
  )

  const sideLabel = side === 'outflow' ? 'Outflow' : 'Inflow'
  const back = () => navigate(-1)

  const header = (
    <PageHeader
      title="Group Cash Flow"
      subtitle={
        fromDate && toDate
          ? `${group || 'Group'} · ${sideLabel}${month ? ` · ${month}` : ''} · ${formatDate(fromDate)} to ${formatDate(toDate)}`
          : undefined
      }
      actions={
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setRefreshToken(Date.now())}
            disabled={loading || !fromDate || !toDate || !group || !side}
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

  if (!fromDate || !toDate || !group || !side) {
    return <>{header}<ErrorMessage message="Open this page from the Cash Flow Summary." /></>
  }

  if (loading || (!response && !error)) {
    return <>{header}<Loader /></>
  }

  if (error) return <>{header}<ErrorMessage message={error} /></>

  if (!response?.success) {
    return <>{header}<ErrorMessage message={response?.error || response?.message || 'Group Cash Flow could not be loaded.'} /></>
  }

  const data = response.data || {}
  const rows = Array.isArray(data.rows) ? data.rows : []

  function openRow(row) {
    if (row.kind === 'group' || (!row.ledger && row.group)) {
      const targetGroup = row.group || row.name
      const params = new URLSearchParams({
        from_date: fromDate,
        to_date: toDate,
        group: targetGroup,
        side,
      })
      if (month) params.set('month', month)
      navigate(`/reports/cash-flow/group?${params.toString()}`)
      return
    }

    const ledgerName = row.ledger || row.name
    const params = new URLSearchParams({
      ledger: ledgerName,
      from_date: fromDate,
      to_date: toDate,
    })
    if (side) params.set('side', side)
    if (month) params.set('month', month)
    navigate(`/reports/cash-flow/ledger?${params.toString()}`)
  }

  return (
    <>
      {header}

      <div className="stat-grid">
        <StatCard label={`${group} ${sideLabel}`} value={data.total} tone="default" icon={BookOpen} />
      </div>

      <Card title={`${group} — ${sideLabel}`}>
        {rows.length === 0 ? (
          <p className="cf-empty">No ledgers in this group for the period.</p>
        ) : (
          <div className="data-table-scroll">
            <table className="data-table cf-ledgers">
              <thead>
                <tr>
                  <th>Particulars</th>
                  <th className="is-numeric">Amount</th>
                  <th className="is-numeric">Vouchers</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const isGroup = row.kind === 'group' || (!row.ledger && Boolean(row.group))
                  const label = row.name || row.ledger || row.group
                  return (
                    <tr
                      key={`${isGroup ? 'group' : 'ledger'}::${label}`}
                      className="data-table-row--clickable"
                      onClick={() => openRow(row)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          openRow(row)
                        }
                      }}
                      tabIndex={0}
                      title={
                        isGroup
                          ? `Open Group Cash Flow for ${label}`
                          : `Open ledger vouchers for ${label}`
                      }
                    >
                      <td>{label}</td>
                      <td className="is-numeric">{formatCurrencyExact(row.amount)}</td>
                      <td className="is-numeric">{row.count}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}

export default CashFlowGroup
