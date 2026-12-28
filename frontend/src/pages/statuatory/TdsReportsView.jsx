import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Info, Landmark, Search } from 'lucide-react'

import StatCard from '../../components/common/StatCard'
import DataTable from '../../components/common/DataTable'
import { formatAmount } from '../../utils/stockFormat'
import { buildTaxLedgerLink, filterTaxLedgers, formatTaxBalance } from '../taxCenter/taxCenterUtils'
import { formatDay } from './gstUtils'

export default function TdsReportsView({ report, from, to }) {
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState('sections')
  const [query, setQuery] = useState('')

  const company = report?.company || {}
  const summary = report?.summary || {}
  const totals = report?.period_totals || {}
  const sections = report?.sections || []
  const vouchers = useMemo(() => report?.vouchers || [], [report?.vouchers])

  const filteredLedgers = useMemo(
    () => filterTaxLedgers(summary?.ledgers || [], query),
    [summary?.ledgers, query]
  )

  const filteredVouchers = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return vouchers
    return vouchers.filter(
      (v) =>
        (v.party || '').toLowerCase().includes(q) ||
        (v.tds_ledger || '').toLowerCase().includes(q) ||
        (v.nature_of_payment || '').toLowerCase().includes(q) ||
        (v.number || '').toLowerCase().includes(q) ||
        (v.party_pan || '').toLowerCase().includes(q)
    )
  }, [vouchers, query])

  const filteredUncertain = useMemo(
    () => filteredVouchers.filter((v) => Boolean(v.issue)),
    [filteredVouchers]
  )

  const sectionColumns = [
    { key: 'tds_ledger', label: 'TDS Ledger' },
    {
      key: 'nature_of_payment',
      label: 'Nature of Payment',
      render: (r) => r.nature_of_payment || '—',
    },
    {
      key: 'parent',
      label: 'Group',
      render: (r) => <span className="ab-group-tag">{r.parent || '—'}</span>,
    },
    {
      key: 'vouchers',
      label: 'Vouchers',
      align: 'right',
      render: (r) => r.vouchers || 0,
    },
    {
      key: 'gross_amount',
      label: 'Gross Amount',
      align: 'right',
      render: (r) => (r.gross_amount ? formatAmount(r.gross_amount) : ''),
    },
    {
      key: 'tds_deducted',
      label: 'TDS Deducted (Cr)',
      align: 'right',
      render: (r) => (r.tds_deducted ? formatAmount(r.tds_deducted) : ''),
    },
    {
      key: 'tds_paid',
      label: 'TDS Paid (Dr)',
      align: 'right',
      render: (r) => (r.tds_paid ? formatAmount(r.tds_paid) : ''),
    },
    {
      key: 'balance_payable',
      label: 'Closing Balance',
      align: 'right',
      render: (r) =>
        r.balance_payable > 0
          ? `${formatAmount(r.balance_payable)} Cr`
          : r.balance_payable < 0
            ? `${formatAmount(Math.abs(r.balance_payable))} Dr`
            : formatAmount(0),
    },
  ]

  const ledgerColumns = [
    { key: 'name', label: 'TDS Ledger' },
    {
      key: 'nature_of_payment',
      label: 'Nature of Payment',
      render: (r) => r.nature_of_payment || '—',
    },
    {
      key: 'parent',
      label: 'Group',
      render: (r) => <span className="ab-group-tag">{r.parent}</span>,
    },
    {
      key: 'payable',
      label: 'Payable (Cr)',
      align: 'right',
      render: (r) => (r.payable ? formatAmount(r.payable) : ''),
    },
    {
      key: 'advance',
      label: 'Advance / Dr',
      align: 'right',
      render: (r) => (r.advance ? formatAmount(r.advance) : ''),
    },
    {
      key: 'closing_balance',
      label: 'Closing Balance',
      align: 'right',
      render: (r) => formatTaxBalance(r.closing_balance, r.balance_type),
    },
  ]

  const voucherColumns = [
    {
      key: 'date',
      label: 'Date',
      render: (r) => formatDay(r.date),
    },
    { key: 'party', label: 'Party / Deductee' },
    {
      key: 'party_pan',
      label: 'PAN',
      render: (r) => r.party_pan || '—',
    },
    { key: 'tds_ledger', label: 'TDS Ledger' },
    {
      key: 'nature_of_payment',
      label: 'Nature of Payment',
      render: (r) => r.nature_of_payment || '—',
    },
    { key: 'type', label: 'Voucher Type' },
    { key: 'number', label: 'Voucher No.' },
    {
      key: 'gross_amount',
      label: 'Gross Amount',
      align: 'right',
      render: (r) => (r.gross_amount ? formatAmount(r.gross_amount) : ''),
    },
    {
      key: 'tds_deducted',
      label: 'TDS Deducted',
      align: 'right',
      render: (r) => (r.tds_deducted ? formatAmount(r.tds_deducted) : ''),
    },
    {
      key: 'tds_paid',
      label: 'TDS Paid',
      align: 'right',
      render: (r) => (r.tds_paid ? formatAmount(r.tds_paid) : ''),
    },
    {
      key: 'issue',
      label: 'Status / Issue',
      render: (r) => r.issue || 'OK',
    },
  ]

  const statusTone =
    summary?.status_code === 'active'
      ? 'is-active'
      : summary?.status_code === 'nil_balance'
        ? 'is-nil'
        : ''

  return (
    <div className="tax-center-section">
      <div className="st-meta-grid">
        <div className="st-meta-item">
          <span>TAN Registration</span>
          <strong>{company.tan || 'Not available'}</strong>
        </div>
        <div className="st-meta-item">
          <span>Deductor Type</span>
          <strong>{company.tan_deductor_type || '—'}</strong>
        </div>
        <div className="st-meta-item">
          <span>Return Forms</span>
          <strong>26Q / 27Q / 24Q</strong>
        </div>
        <div className="st-meta-item">
          <span>Period Vouchers</span>
          <strong>{totals.voucher_count ?? 0}</strong>
        </div>
      </div>

      <div className="st-tds-kpis">
        <StatCard
          label="TDS Payable (Cr, As on To Date)"
          value={summary?.total_payable ?? 0}
          tone={(summary?.total_payable || 0) > 0 ? 'warning' : 'positive'}
          icon={Landmark}
        />
        <StatCard
          label="TDS Deducted (Period)"
          value={totals?.tds_deducted ?? 0}
          tone="info"
          icon={FileSpreadsheet}
        />
        <StatCard
          label="TDS Paid / Challan (Period)"
          value={totals?.tds_paid ?? 0}
          tone="positive"
          icon={CheckCircle2}
        />
        <StatCard
          label="Uncertain / Missing PAN"
          value={totals?.uncertain_count ?? 0}
          tone={(totals?.uncertain_count || 0) > 0 ? 'negative' : 'default'}
          icon={AlertTriangle}
          format="number"
        />
      </div>

      {summary?.status_message && (
        <div className={`tax-center-status ${statusTone}`} role="status">
          <Info size={16} aria-hidden="true" />
          <span>{summary.status_message}</span>
        </div>
      )}

      <div className="ab-toolbar" style={{ marginTop: 4 }}>
        <div className="ab-tabs" role="tablist" aria-label="TDS Report views">
          {[
            ['sections', `TDS Sections (${sections.length})`],
            ['ledgers', `TDS Ledgers (${filteredLedgers.length})`],
            ['vouchers', `TDS Vouchers (${filteredVouchers.length})`],
            ['uncertain', `Uncertain (${filteredUncertain.length})`],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeTab === key}
              className={`ab-tab${activeTab === key ? ' is-active' : ''}`}
              onClick={() => setActiveTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="um-search-wrap ab-search">
          <Search size={15} className="um-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="um-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search ledger, party, PAN..."
            aria-label="Search TDS records"
          />
        </div>
      </div>

      {activeTab === 'sections' && (
        <DataTable
          columns={sectionColumns}
          rows={sections}
          emptyMessage="No TDS sections or ledgers found in Tally for this period."
          onRowClick={(row) => {
            if (!row.tds_ledger) return
            navigate(buildTaxLedgerLink(row.tds_ledger, to, { from, to }))
          }}
        />
      )}

      {activeTab === 'ledgers' && (
        <DataTable
          columns={ledgerColumns}
          rows={filteredLedgers}
          emptyMessage="No TDS ledgers found under Duties & Taxes, Current Liabilities, or Provisions in Tally."
          onRowClick={(row) => {
            if (!row.name) return
            navigate(buildTaxLedgerLink(row.name, to, { from, to }))
          }}
        />
      )}

      {activeTab === 'vouchers' && (
        <DataTable
          columns={voucherColumns}
          rows={filteredVouchers}
          emptyMessage="No TDS deduction or payment vouchers found for this period."
          onRowClick={(row) => {
            if (!row.tds_ledger) return
            navigate(buildTaxLedgerLink(row.tds_ledger, to, { from, to }))
          }}
        />
      )}

      {activeTab === 'uncertain' && (
        <DataTable
          columns={voucherColumns}
          rows={filteredUncertain}
          emptyMessage="No uncertain TDS transactions found."
          onRowClick={(row) => {
            if (!row.party) return
            navigate(buildTaxLedgerLink(row.party, to, { from, to }))
          }}
        />
      )}
    </div>
  )
}
