import { useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { CalendarDays, RefreshCw } from 'lucide-react'

import { useFetch } from '../hooks/useFetch'
import PageHeader from '../components/layout/PageHeader'
import Loader from '../components/common/Loader'
import ErrorMessage from '../components/common/ErrorMessage'
import Card from '../components/common/Card'
import DataTable from '../components/common/DataTable'
import ExportButtons from '../components/common/ExportButtons'
import FinancialYearPresets from '../components/common/FinancialYearPresets'
import { formatCurrency } from '../utils/format'
import { canOpen, readCurrentUser } from '../utils/permissions'
import { useCompanyFinancialYear } from './trialBalance/useCompanyFinancialYear'

function isCompleteDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
}

function formatBalance(value) {
  if (value === undefined || value === null) return '-'
  const num = Number(value)
  if (!Number.isFinite(num) || num === 0) return formatCurrency(0)
  const suffix = num < 0 ? 'Cr' : 'Dr'
  return `${formatCurrency(Math.abs(num))} ${suffix}`
}

function formatAmount(value) {
  if (value === undefined || value === null || value === '') return ''
  const num = Number(value)
  if (!Number.isFinite(num) || num === 0) return ''
  return formatCurrency(num)
}

function toQuery(params) {
  const query = new URLSearchParams(
    Object.entries(params).filter(
      ([, value]) => value !== undefined && value !== null && value !== ''
    )
  ).toString()
  return query ? `?${query}` : ''
}

const COLUMNS = [
  { key: 'date', label: 'Date' },
  { key: 'particulars', label: 'Particulars' },
  { key: 'voucher_type', label: 'Vch Type' },
  { key: 'voucher_number', label: 'Vch No.' },
  {
    key: 'debit',
    label: 'Debit',
    align: 'right',
    render: (row) => formatAmount(row.debit),
  },
  {
    key: 'credit',
    label: 'Credit',
    align: 'right',
    render: (row) => formatAmount(row.credit),
  },
]

/*
 * TallyPrime: Account Books > Ledger > [Selected Ledger] -> Ledger Vouchers.
 * Shows Date, Particulars, Vch Type, Vch No., Debit, Credit with
 * Opening Balance, Current Total, and Closing Balance, and drills down
 * into the Voucher Detail page on row click.
 */
function AccountBookLedgerVouchers() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const companyFy = useCompanyFinancialYear()

  const ledgerName = searchParams.get('ledger') || ''
  const fromDate = searchParams.get('from') || companyFy.from || ''
  const toDate = searchParams.get('to') || companyFy.to || ''

  const updateParam = (updates) => {
    const next = new URLSearchParams(searchParams)
    Object.entries(updates).forEach(([k, v]) => {
      if (v) next.set(k, v)
      else next.delete(k)
    })
    setSearchParams(next)
  }

  const hasReadyPeriod =
    Boolean(companyFy.ready) ||
    (isCompleteDate(searchParams.get('from')) && isCompleteDate(searchParams.get('to')))

  const apiQuery = useMemo(() => {
    if (!ledgerName || !hasReadyPeriod) return null
    return `/reports/account-books/ledger${toQuery({
      ledger_name: ledgerName,
      from_date: isCompleteDate(fromDate) ? fromDate : undefined,
      to_date: isCompleteDate(toDate) ? toDate : undefined,
      view: 'detailed',
    })}`
  }, [ledgerName, hasReadyPeriod, fromDate, toDate])

  const { data: response, loading, error, refresh } = useFetch(apiQuery)
  const report = response?.report
  const entries = useMemo(() => report?.entries || [], [report])

  const totals = useMemo(() => {
    const totalDebit =
      report?.total_debit ??
      entries.reduce((sum, r) => sum + (Number(r.debit) || 0), 0)
    const totalCredit =
      report?.total_credit ??
      entries.reduce((sum, r) => sum + (Number(r.credit) || 0), 0)
    return { totalDebit, totalCredit }
  }, [report, entries])

  const handleRowClick = (row) => {
    if (!row.guid && !row.voucher_number) return
    navigate(
      `/reports/voucher${toQuery({
        guid: row.guid || undefined,
        date: row.date || undefined,
        voucher_number: row.voucher_number || undefined,
        voucher_type: row.voucher_type || undefined,
        ledger: row.particulars || ledgerName || undefined,
        return_ledger: ledgerName || undefined,
      })}`
    )
  }

  if (!ledgerName) {
    return (
      <div className="account-books-page">
        <PageHeader
          title="Ledger Vouchers"
          subtitle="Select a ledger from Account Books"
          backFallback="/reports/account-books?tab=ledger"
        />
        <Card>
          <ErrorMessage message="Missing ledger name." />
        </Card>
      </div>
    )
  }

  return (
    <div className="account-books-page">
      <PageHeader
        title={`Ledger: ${ledgerName}`}
        subtitle={
          fromDate && toDate
            ? `Ledger Vouchers · ${fromDate} to ${toDate}`
            : 'Ledger Vouchers · Live data from TallyPrime'
        }
        backFallback="/reports/account-books?tab=ledger"
        actions={
          <ExportButtons
            basePath="/reports/account-books/ledger/export"
            filenameBase={`${ledgerName.trim().replace(/\s+/g, '_').replace(/\//g, '-')}_vouchers`}
            params={{
              ledger_name: ledgerName,
              from_date: isCompleteDate(fromDate) ? fromDate : undefined,
              to_date: isCompleteDate(toDate) ? toDate : undefined,
              view: 'detailed',
            }}
          />
        }
      />

      <Card>
        <div className="ab-toolbar">
          <div className="ledger-filters filter-bar">
            <div className="form-field form-field--date">
              <label htmlFor="ab-lv-from">From Date</label>
              <input
                id="ab-lv-from"
                type="date"
                value={fromDate}
                onChange={(e) => updateParam({ from: e.target.value })}
              />
            </div>
            <div className="form-field form-field--date">
              <label htmlFor="ab-lv-to">To Date</label>
              <input
                id="ab-lv-to"
                type="date"
                value={toDate}
                onChange={(e) => updateParam({ to: e.target.value })}
              />
            </div>
            <FinancialYearPresets
              from={fromDate}
              to={toDate}
              onSelect={({ from, to }) => updateParam({ from, to })}
            />
          </div>

          <div className="ab-toolbar-actions">
            {canOpen(readCurrentUser(), '/reports/ledger') && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  navigate(
                    `/reports/ledger${toQuery({
                      ledger: ledgerName,
                      from_date: isCompleteDate(fromDate) ? fromDate : undefined,
                      to_date: isCompleteDate(toDate) ? toDate : undefined,
                    })}`
                  )
                }
                title="Switch to Monthly Summary"
              >
                <CalendarDays size={14} aria-hidden="true" />
                <span>Monthly Summary</span>
              </button>
            )}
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
          <ErrorMessage message={response?.error || response?.message || 'Unable to load ledger vouchers.'} />
        )}

        {!loading && !error && response?.success && report && (
          <>
            <DataTable
              columns={COLUMNS}
              rows={entries}
              emptyMessage={`No vouchers found for ${ledgerName} in this period.`}
              onRowClick={handleRowClick}
            />
            <div className="table-footer">
              <span>Opening Balance: {formatBalance(report.opening_balance)}</span>
              <span>
                Current Total: {formatCurrency(totals.totalDebit)} Dr / {formatCurrency(totals.totalCredit)} Cr
              </span>
              <span>Closing Balance: {formatBalance(report.closing_balance)}</span>
            </div>
          </>
        )}
      </Card>
    </div>
  )
}

export default AccountBookLedgerVouchers
