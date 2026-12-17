import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Layers, RefreshCw } from 'lucide-react'

import { useFetch } from '../hooks/useFetch'
import PageHeader from '../components/layout/PageHeader'
import Loader from '../components/common/Loader'
import ErrorMessage from '../components/common/ErrorMessage'
import Card from '../components/common/Card'
import DataTable from '../components/common/DataTable'
import ExportButtons from '../components/common/ExportButtons'
import FinancialYearPresets from '../components/common/FinancialYearPresets'
import { formatAmount } from '../utils/stockFormat'

function isCompleteDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
}

function toQuery(params) {
  const query = new URLSearchParams(
    Object.entries(params).filter(
      ([, value]) => value !== undefined && value !== null && value !== ''
    )
  ).toString()
  return query ? `?${query}` : ''
}

function AccountBookGroupVouchers() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [refreshTick, setRefreshTick] = useState(0)

  const groupName = searchParams.get('group') || ''
  const urlFrom = searchParams.get('from') || ''
  const urlTo = searchParams.get('to') || ''
  const entryType = searchParams.get('entry_type') || 'accounting'

  const updateParam = (updates) => {
    const next = new URLSearchParams(searchParams)
    Object.entries(updates).forEach(([k, v]) => {
      if (v) next.set(k, v)
      else next.delete(k)
    })
    setSearchParams(next)
  }

  // Without dates in the URL, the server uses Tally's current period.
  const { data: response, loading, error } = useFetch(
    groupName
      ? `/reports/account-books/group-vouchers${toQuery({
          group: groupName,
          from_date: isCompleteDate(urlFrom) ? urlFrom : undefined,
          to_date: isCompleteDate(urlTo) ? urlTo : undefined,
          entry_type: entryType,
          refresh: refreshTick || undefined,
        })}`
      : null
  )
  const refresh = () => setRefreshTick(Date.now())

  const fromDate = urlFrom || response?.from_date || ''
  const toDate = urlTo || response?.to_date || ''
  const params = {
    group: groupName || undefined,
    from_date: isCompleteDate(fromDate) ? fromDate : undefined,
    to_date: isCompleteDate(toDate) ? toDate : undefined,
    entry_type: entryType,
  }

  const columns = [
    { key: 'date', label: 'Date' },
    {
      key: 'particulars',
      label: 'Particulars',
      render: (row) => (
        <>
          <span>{row.particulars}</span>
          {row.is_cancelled && <span className="ab-cancelled-tag">(cancelled)</span>}
          {row.entry_category === 'inventory_order' && (
            <span className="ab-group-tag" style={{ marginLeft: 8 }}>
              Order / Inventory
            </span>
          )}
        </>
      ),
    },
    { key: 'voucher_type', label: 'Vch Type' },
    { key: 'voucher_number', label: 'Vch No.' },
    {
      key: 'debit',
      label: 'Debit',
      align: 'right',
      render: (row) => (row.debit ? formatAmount(row.debit) : ''),
    },
    {
      key: 'credit',
      label: 'Credit',
      align: 'right',
      render: (row) => (row.credit ? formatAmount(row.credit) : ''),
    },
  ]

  if (!groupName) {
    return (
      <div className="account-books-page">
        <PageHeader
          title="Group Vouchers"
          subtitle="Select a group from Account Books"
          backFallback="/reports/account-books?tab=group-vouchers"
        />
        <Card>
          <ErrorMessage message="Missing group name." />
        </Card>
      </div>
    )
  }

  const rows = response?.rows || []
  const counts = response?.counts || {}
  const totalDebit = response?.total_debit ?? 0
  const totalCredit = response?.total_credit ?? 0

  const categoryTabs = [
    { key: 'accounting', label: 'Accounting', count: counts.accounting },
    { key: 'inventory_order', label: 'Inventory & Orders', count: counts.inventory_order },
    { key: 'all', label: 'All', count: counts.all },
  ]

  return (
    <div className="account-books-page">
      <PageHeader
        title={`Group: ${groupName}`}
        subtitle={
          fromDate && toDate
            ? `Group Vouchers · ${fromDate} to ${toDate}`
            : 'Group Vouchers · Live data from TallyPrime'
        }
        backFallback="/reports/account-books?tab=group-vouchers"
        actions={
          <ExportButtons
            basePath="/reports/account-books/group-vouchers/export"
            params={params}
            filenameBase={`group_vouchers_${groupName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`}
          />
        }
      />

      <Card>
        <div className="ab-reg-pills" role="tablist" aria-label="Voucher category filter">
          {categoryTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={entryType === tab.key}
              className={`ab-reg-pill${entryType === tab.key ? ' is-active' : ''}`}
              onClick={() => updateParam({ entry_type: tab.key })}
            >
              {tab.label}
              {tab.count !== undefined ? ` (${tab.count})` : ''}
            </button>
          ))}
        </div>

        <div className="ab-toolbar">
          <div className="ledger-filters filter-bar">
            <div className="form-field form-field--date">
              <label htmlFor="ab-gv-from">From Date</label>
              <input
                id="ab-gv-from"
                type="date"
                value={fromDate}
                onChange={(e) => updateParam({ from: e.target.value, to: toDate })}
              />
            </div>
            <div className="form-field form-field--date">
              <label htmlFor="ab-gv-to">To Date</label>
              <input
                id="ab-gv-to"
                type="date"
                value={toDate}
                onChange={(e) => updateParam({ from: fromDate, to: e.target.value })}
              />
            </div>
            <FinancialYearPresets
              from={fromDate}
              to={toDate}
              onSelect={({ from, to }) => updateParam({ from, to })}
            />
          </div>

          <div className="ab-toolbar-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                navigate(
                  `/reports/group-summary${toQuery({
                    group: groupName,
                    from_date: isCompleteDate(fromDate) ? fromDate : undefined,
                    to_date: isCompleteDate(toDate) ? toDate : undefined,
                  })}`
                )
              }
              title="Open Group Summary"
            >
              <Layers size={14} aria-hidden="true" />
              <span>Group Summary</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={refresh}
              disabled={loading}
              title="Refresh live data from Tally"
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {loading && <Loader />}
        {error && <ErrorMessage message={error} />}
        {!loading && !error && response && !response.success && (
          <ErrorMessage message={response?.error || response?.message || 'Unable to load group vouchers.'} />
        )}

        {!loading && !error && response?.success && (
          <>
            <DataTable
              columns={columns}
              rows={rows}
              emptyMessage={`No vouchers found for ${groupName} in this period.`}
              onRowClick={(row) => {
                if (!row.voucher_number && !row.guid && !row.master_id) return
                navigate(
                  `/reports/voucher${toQuery({
                    guid: row.guid || undefined,
                    master_id: row.master_id || undefined,
                    ledger: row.ledger_name || undefined,
                    voucher_number: row.voucher_number || undefined,
                    voucher_type: row.voucher_type || undefined,
                    date: row.date || undefined,
                  })}`
                )
              }}
            />
            <div className="table-footer">
              <span>
                Current Total: {formatAmount(totalDebit)} Dr / {formatAmount(totalCredit)} Cr
              </span>
              {response.closing_balance !== null && response.closing_balance !== undefined && (
                <span>
                  Closing Balance: {formatAmount(response.closing_balance)}
                  {response.balance_type ? ` ${response.balance_type}` : ''}
                </span>
              )}
            </div>
          </>
        )}
      </Card>
    </div>
  )
}

export default AccountBookGroupVouchers
