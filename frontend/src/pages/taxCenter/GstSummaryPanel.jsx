import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { ArrowDownLeft, ArrowUpRight, Scale, Search } from 'lucide-react'

import StatCard from '../../components/common/StatCard'
import DataTable from '../../components/common/DataTable'
import { formatAmount } from '../../utils/stockFormat'
import {
  buildTaxLedgerLink,
  filterTaxLedgers,
  formatTaxBalance,
} from './taxCenterUtils'

function GstSummaryPanel({ gst, asOn, companyFy }) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')

  const heads = gst?.heads || []
  const ledgers = useMemo(
    () => filterTaxLedgers(gst?.ledgers || [], query),
    [gst?.ledgers, query]
  )

  const netPayable = Number(gst?.net_payable) || 0
  const netItc = Number(gst?.net_itc_credit) || 0

  const headColumns = [
    { key: 'head', label: 'Tax Head' },
    {
      key: 'output',
      label: 'Output GST (Cr)',
      align: 'right',
      render: (r) => (r.output ? formatAmount(r.output) : formatAmount(0)),
    },
    {
      key: 'input_itc',
      label: 'Input ITC (Dr)',
      align: 'right',
      render: (r) => (r.input_itc ? formatAmount(r.input_itc) : formatAmount(0)),
    },
    {
      key: 'net_payable',
      label: 'Net Position',
      align: 'right',
      render: (r) =>
        r.net_payable > 0
          ? `${formatAmount(r.net_payable)} Payable`
          : r.net_itc > 0
            ? `${formatAmount(r.net_itc)} Excess ITC`
            : formatAmount(0),
    },
  ]

  const ledgerColumns = [
    { key: 'name', label: 'GST Ledger' },
    {
      key: 'head',
      label: 'Tax Head',
      render: (r) => <span className="ab-group-tag">{r.head}</span>,
    },
    { key: 'parent', label: 'Group' },
    {
      key: 'output',
      label: 'Output (Cr)',
      align: 'right',
      render: (r) => (r.output ? formatAmount(r.output) : ''),
    },
    {
      key: 'input_itc',
      label: 'Input ITC (Dr)',
      align: 'right',
      render: (r) => (r.input_itc ? formatAmount(r.input_itc) : ''),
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
          label="Output GST (Cr)"
          value={gst?.output_total ?? 0}
          tone="warning"
          icon={ArrowUpRight}
        />
        <StatCard
          label="Input Credit / ITC (Dr)"
          value={gst?.input_itc_total ?? 0}
          tone="info"
          icon={ArrowDownLeft}
        />
        <StatCard
          label={netItc > 0 && netPayable === 0 ? 'Excess ITC Carried Forward' : 'Net GST Payable'}
          value={netItc > 0 && netPayable === 0 ? netItc : netPayable}
          tone={netPayable > 0 ? 'negative' : 'positive'}
          icon={Scale}
        />
      </div>

      {heads.length > 0 && (
        <div className="tax-center-section">
          <h3 className="tax-center-section-title">Tax Head Breakdown</h3>
          <DataTable
            columns={headColumns}
            rows={heads}
            emptyMessage="No GST tax heads found."
          />
        </div>
      )}

      <div className="tax-center-section">
        <div className="ab-toolbar" style={{ marginBottom: 4 }}>
          <h3 className="tax-center-section-title">
            GST Ledgers ({ledgers.length})
          </h3>
          <div className="um-search-wrap ab-search">
            <Search size={15} className="um-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="um-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search GST ledger or head..."
              aria-label="Search GST ledgers"
            />
          </div>
        </div>

        <DataTable
          columns={ledgerColumns}
          rows={ledgers}
          emptyMessage="No GST ledgers recorded under Duties & Taxes in Tally."
          onRowClick={(row) => {
            if (!row.name) return
            navigate(buildTaxLedgerLink(row.name, asOn, companyFy))
          }}
        />
      </div>
    </div>
  )
}

export default GstSummaryPanel
