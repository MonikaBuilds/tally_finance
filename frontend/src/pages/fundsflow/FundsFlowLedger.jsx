import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, FileText, RefreshCw } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import StatCard from '../../components/common/StatCard'
import { formatCurrencyExact, formatDate } from '../../utils/format'
import '../cashflow/cashflow.css'
import './fundsflow.css'

// Tally's "Ledger Vouchers" screen inside Funds Flow: the vouchers of the
// selected ledger in the period. Clicking a voucher opens the Accounting
// Voucher Alteration (VoucherDetail) screen.
function FundsFlowLedger() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [refreshToken, setRefreshToken] = useState(0)

  const fromDate = searchParams.get('from_date') || ''
  const toDate = searchParams.get('to_date') || ''
  const ledger = searchParams.get('ledger') || ''
  const month = searchParams.get('month') || ''

  const query = new URLSearchParams()
  if (fromDate) query.set('from_date', fromDate)
  if (toDate) query.set('to_date', toDate)
  if (ledger) query.set('ledger', ledger)
  if (month) query.set('month', month)
  if (refreshToken) query.set('refresh', String(refreshToken))

  const { data: response, loading, error } = useFetch(
    fromDate && toDate && ledger
      ? `/reports/funds-flow/ledger?${query.toString()}`
      : null,
  )

  const back = () => navigate(-1)

  const header = (
    <PageHeader
      title={ledger ? `Ledger: ${ledger}` : 'Ledger Vouchers'}
      subtitle={
        fromDate && toDate
          ? `Funds Flow Vouchers${month ? ` · ${month}` : ''} · ${formatDate(fromDate)} to ${formatDate(toDate)}`
          : undefined
      }
      actions={
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setRefreshToken(Date.now())}
            disabled={loading || !fromDate || !toDate || !ledger}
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

  if (!fromDate || !toDate || !ledger) {
    return <>{header}<ErrorMessage message="Open this page from Group Funds Flow." /></>
  }

  if (loading || (!response && !error)) {
    return <>{header}<Loader /></>
  }

  if (error) return <>{header}<ErrorMessage message={error} /></>

  if (!response?.success) {
    return <>{header}<ErrorMessage message={response?.error || response?.message || 'Funds Flow Ledger Vouchers could not be loaded.'} /></>
  }

  const data = response.data || {}
  const rows = Array.isArray(data.rows) ? data.rows : []

  // A balance with its Dr / Cr, as Tally prints it.
  const balanceText = (balance) => (
    balance && balance.amount
      ? `${formatCurrencyExact(balance.amount)} ${balance.side}`.trim()
      : ''
  )

  function openVoucher(row) {
    const params = new URLSearchParams({
      ledger_name: ledger,
      date: row.date || '',
    })
    if (row.voucher_number) params.set('voucher_number', row.voucher_number)
    if (row.voucher_type) params.set('voucher_type', row.voucher_type)
    navigate(`/reports/voucher?${params.toString()}`)
  }

  return (
    <>
      {header}

      <div className="stat-grid">
        <StatCard label="Debit" value={data.total_debit} tone="warning" icon={ArrowUpRight} />
        <StatCard label="Credit" value={data.total_credit} tone="info" icon={ArrowDownLeft} />
        <StatCard label="Vouchers" value={rows.length} format="number" tone="default" icon={FileText} />
      </div>

      <Card title={`Ledger Vouchers — ${ledger}`}>
        {rows.length === 0 ? (
          <p className="cf-empty">No vouchers for this ledger in the selected period.</p>
        ) : (
          <div className="data-table-scroll">
            <table className="data-table cf-ledgers">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Particulars</th>
                  <th>Vch Type</th>
                  <th>Vch No.</th>
                  <th className="is-numeric">Debit</th>
                  <th className="is-numeric">Credit</th>
                </tr>
              </thead>
              <tbody>
                <tr className="ff-balance-row">
                  <td colSpan={4}>Opening Balance</td>
                  <td colSpan={2} className="is-numeric">{balanceText(data.opening_balance)}</td>
                </tr>
                {rows.map((row, index) => (
                  <tr
                    key={`${row.date}-${row.voucher_type}-${row.voucher_number}-${index}`}
                    className="data-table-row--clickable"
                    onClick={() => openVoucher(row)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        openVoucher(row)
                      }
                    }}
                    tabIndex={0}
                    title="Open Accounting Voucher Alteration"
                  >
                    <td>{formatDate(row.date)}</td>
                    <td>{row.particulars}</td>
                    <td>{row.voucher_type}</td>
                    <td>{row.voucher_number}</td>
                    <td className="is-numeric">{row.debit ? formatCurrencyExact(row.debit) : ''}</td>
                    <td className="is-numeric">{row.credit ? formatCurrencyExact(row.credit) : ''}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4}>Total</td>
                  <td className="is-numeric">{formatCurrencyExact(data.total_debit || 0)}</td>
                  <td className="is-numeric">{formatCurrencyExact(data.total_credit || 0)}</td>
                </tr>
                <tr className="ff-balance-row">
                  <td colSpan={4}>Closing Balance</td>
                  <td colSpan={2} className="is-numeric">{balanceText(data.closing_balance)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}

export default FundsFlowLedger
