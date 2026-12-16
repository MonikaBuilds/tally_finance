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
import { formatFlow, isNegative } from './fundsFlowFormat'
import '../cashflow/cashflow.css'
import './fundsflow.css'

// Tally's "Group Funds Flow": the sub-groups and ledgers that make up one
// source or application. A sub-group opens its own Group Funds Flow; a
// ledger opens its vouchers (and from there the voucher alteration screen).
function FundsFlowGroup() {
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
    fromDate && toDate && group
      ? `/reports/funds-flow/group?${query.toString()}`
      : null,
  )

  const back = () => navigate(-1)

  const resolvedSide = response?.data?.side || side
  const sideLabel = resolvedSide === 'application' ? 'Application' : 'Source'

  const header = (
    <PageHeader
      title="Group Funds Flow"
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
            disabled={loading || !fromDate || !toDate || !group}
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

  if (!fromDate || !toDate || !group) {
    return <>{header}<ErrorMessage message="Open this page from the Funds Flow Summary." /></>
  }

  if (loading || (!response && !error)) {
    return <>{header}<Loader /></>
  }

  if (error) return <>{header}<ErrorMessage message={error} /></>

  if (!response?.success) {
    return <>{header}<ErrorMessage message={response?.error || response?.message || 'Group Funds Flow could not be loaded.'} /></>
  }

  const data = response.data || {}
  const rows = Array.isArray(data.rows) ? data.rows : []
  const totals = data.totals || {}
  const title = data.group || group

  // Tally leaves a nil figure blank.
  const cell = (value) => (
    value === null || value === undefined || Math.abs(value) < 0.005
      ? ''
      : formatFlow(value)
  )

  function openRow(row) {
    if (row.kind === 'group') {
      const params = new URLSearchParams({
        from_date: fromDate,
        to_date: toDate,
        group: row.group || row.name,
      })
      if (resolvedSide) params.set('side', resolvedSide)
      if (month) params.set('month', month)
      navigate(`/reports/funds-flow/group?${params.toString()}`)
      return
    }

    const params = new URLSearchParams({
      ledger: row.ledger || row.name,
      from_date: fromDate,
      to_date: toDate,
      group: title,
    })
    if (month) params.set('month', month)
    navigate(`/reports/funds-flow/ledger?${params.toString()}`)
  }

  return (
    <>
      {header}

      <div className="stat-grid">
        <StatCard label={`${title} ${sideLabel}`} value={data.total} tone="default" icon={BookOpen} />
      </div>

      <Card title={`${title} — ${sideLabel}`}>
        {rows.length === 0 ? (
          <p className="cf-empty">No ledgers in this group for the period.</p>
        ) : (
          <div className="data-table-scroll">
            <table className="data-table cf-ledgers">
              <thead>
                <tr>
                  <th rowSpan={2}>Particulars</th>
                  <th className="is-numeric" rowSpan={2}>Opening Balance</th>
                  <th className="is-numeric" colSpan={2}>Transactions</th>
                  <th className="is-numeric" rowSpan={2}>Closing Balance</th>
                </tr>
                <tr>
                  <th className="is-numeric">Debit</th>
                  <th className="is-numeric">Credit</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const isGroup = row.kind === 'group'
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
                          ? `Open Group Funds Flow for ${label}`
                          : `Open ledger vouchers for ${label}`
                      }
                    >
                      <td>{isGroup ? <strong>{label}</strong> : label}</td>
                      <td className={`is-numeric${isNegative(row.opening) ? ' ff-negative' : ''}`}>
                        {cell(row.opening)}
                      </td>
                      <td className="is-numeric">{row.debit ? formatCurrencyExact(row.debit) : ''}</td>
                      <td className="is-numeric">{row.credit ? formatCurrencyExact(row.credit) : ''}</td>
                      <td className={`is-numeric${isNegative(row.closing) ? ' ff-negative' : ''}`}>
                        {cell(row.closing)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>Grand Total</td>
                  <td className="is-numeric">{cell(totals.opening)}</td>
                  <td className="is-numeric">{totals.debit ? formatCurrencyExact(totals.debit) : ''}</td>
                  <td className="is-numeric">{totals.credit ? formatCurrencyExact(totals.credit) : ''}</td>
                  <td className="is-numeric">{cell(totals.closing)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}

export default FundsFlowGroup
