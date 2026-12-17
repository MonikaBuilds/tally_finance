import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { CheckCircle2, FileSpreadsheet, Info, Landmark, Search } from 'lucide-react'

import StatCard from '../../components/common/StatCard'
import DataTable from '../../components/common/DataTable'
import { formatAmount } from '../../utils/stockFormat'
import {
  buildTaxLedgerLink,
  filterTaxLedgers,
  formatTaxBalance,
} from './taxCenterUtils'

function TdsSummaryPanel({ tds, asOn, companyFy }) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')

  const ledgers = useMemo(
    () => filterTaxLedgers(tds?.ledgers || [], query),
    [tds?.ledgers, query]
  )

  const statusCode = tds?.status_code || 'no_ledgers'
  const statusTone =
    statusCode === 'active'
      ? 'is-active'
      : statusCode === 'nil_balance'
        ? 'is-nil'
        : ''

  const columns = [
    { key: 'name', label: 'TDS Ledger' },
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

  return (
    <div className="tax-center-section">
      <div className="tax-center-kpis">
        <StatCard
          label="TDS Payable (Cr)"
          value={tds?.total_payable ?? 0}
          tone={(tds?.total_payable || 0) > 0 ? 'warning' : 'positive'}
          icon={Landmark}
        />
        <StatCard
          label="TDS Advance / Receivable (Dr)"
          value={tds?.total_advance ?? 0}
          tone="info"
          icon={FileSpreadsheet}
        />
        <StatCard
          label="TDS Ledgers in Tally"
          value={tds?.ledger_count ?? 0}
          tone="default"
          icon={CheckCircle2}
          format="number"
        />
      </div>

      {tds?.status_message && (
        <div className={`tax-center-status ${statusTone}`} role="status">
          <Info size={16} aria-hidden="true" />
          <span>{tds.status_message}</span>
        </div>
      )}

      <div className="tax-center-section">
        <div className="ab-toolbar" style={{ marginBottom: 4 }}>
          <h3 className="tax-center-section-title">
            TDS Ledgers ({ledgers.length})
          </h3>
          <div className="um-search-wrap ab-search">
            <Search size={15} className="um-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="um-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search TDS ledger or group..."
              aria-label="Search TDS ledgers"
            />
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={ledgers}
          emptyMessage="No TDS ledgers found under Duties & Taxes, Current Liabilities, or Provisions in Tally."
          onRowClick={(row) => {
            if (!row.name) return
            navigate(buildTaxLedgerLink(row.name, asOn, companyFy))
          }}
        />
      </div>
    </div>
  )
}

export default TdsSummaryPanel
