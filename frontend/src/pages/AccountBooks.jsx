import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { RefreshCw, Search } from 'lucide-react'

import { useFetch } from '../hooks/useFetch'
import PageHeader from '../components/layout/PageHeader'
import Loader from '../components/common/Loader'
import ErrorMessage from '../components/common/ErrorMessage'
import Card from '../components/common/Card'
import DataTable from '../components/common/DataTable'
import ExportButtons from '../components/common/ExportButtons'
import FinancialYearPresets from '../components/common/FinancialYearPresets'
import { formatAmount } from '../utils/stockFormat'
import { canOpen, readCurrentUser } from '../utils/permissions'
import { useCompanyFinancialYear } from './trialBalance/useCompanyFinancialYear'

function isCompleteDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
}

function RefreshButton({ loading, onClick }) {
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={onClick}
      disabled={loading}
      title="Refresh live data from Tally"
    >
      <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
      <span>Refresh</span>
    </button>
  )
}

const PAGE_SIZE = 50

function PaginationBar({ page, totalPages, total, pageSize, onPageChange }) {
  if (!total || total <= pageSize) return null
  const start = (page - 1) * pageSize + 1
  const end = Math.min(page * pageSize, total)
  return (
    <div className="audit-pagination-bar" style={{ marginTop: 14 }}>
      <span className="audit-muted">
        Showing {start}–{end} of {total}
      </span>
      <div className="um-pagination-controls">
        <button
          type="button"
          className="um-page-btn"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          Prev
        </button>
        <span className="um-page-btn um-page-btn--active">{page}</span>
        <button
          type="button"
          className="um-page-btn"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  )
}

function formatSignedBalance(val) {
  if (val === null || val === undefined || val === '') return ''
  const num = Number(val)
  if (!Number.isFinite(num) || num === 0) return formatAmount(0)
  return `${formatAmount(Math.abs(num))} ${num < 0 ? 'Dr' : 'Cr'}`
}

function toQuery(params) {
  const query = new URLSearchParams(
    Object.entries(params).filter(
      ([, value]) => value !== undefined && value !== null && value !== ''
    )
  ).toString()
  return query ? `?${query}` : ''
}

const ACCOUNT_BOOK_TABS = [
  { key: 'cash-bank', label: 'Cash/Bank Book(s)' },
  { key: 'ledger', label: 'Ledger' },
  { key: 'group-summary', label: 'Group Summary' },
  { key: 'group-vouchers', label: 'Group Vouchers' },
  { key: 'registers', label: 'Registers' },
  { key: 'voucher-clarification', label: 'Voucher Clarification' },
]

const ACCOUNT_REGISTERS = [
  { key: 'contra', label: 'Contra Register' },
  { key: 'payment', label: 'Payment Register' },
  { key: 'receipt', label: 'Receipt Register' },
  { key: 'sales', label: 'Sales Register' },
  { key: 'purchase', label: 'Purchase Register' },
  { key: 'journal', label: 'Journal Register' },
  { key: 'debit-note', label: 'Debit Note Register' },
  { key: 'credit-note', label: 'Credit Note Register' },
]

function CashBankTab() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const companyFy = useCompanyFinancialYear()
  const canOpenLedger = canOpen(readCurrentUser(), '/reports/ledger')
  const asOf = searchParams.get('to') || companyFy?.to || ''
  const [draftAsOf, setDraftAsOf] = useState(null)

  const applyAsOf = (value) => {
    const next = new URLSearchParams(searchParams)
    if (value) next.set('to', value)
    else next.delete('to')
    setSearchParams(next)
  }

  const params = { to_date: isCompleteDate(asOf) ? asOf : undefined }
  const { data: response, loading, error, refresh } = useFetch(
    companyFy || isCompleteDate(searchParams.get('to'))
      ? `/reports/account-books/cash-bank${toQuery(params)}`
      : null
  )

  const columns = [
    {
      key: 'particulars',
      label: 'Particulars',
      render: (row) =>
        row.is_group ? (
          <strong className="ab-group-name">{row.particulars}</strong>
        ) : (
          <span className="ab-ledger-indent">{row.particulars}</span>
        ),
    },
    {
      key: 'group',
      label: 'Group',
      render: (row) =>
        row.is_group ? (
          <span className="ab-group-tag">Group</span>
        ) : (
          row.group
        ),
    },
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

  const rows = response?.rows || []

  return (
    <>
      <div className="ab-toolbar">
        <form
          className="ab-as-on"
          onSubmit={(e) => {
            e.preventDefault()
            applyAsOf(draftAsOf ?? asOf)
          }}
        >
          <label htmlFor="cash-bank-to">As on</label>
          <input
            id="cash-bank-to"
            type="date"
            value={draftAsOf ?? asOf}
            onChange={(e) => setDraftAsOf(e.target.value)}
          />
          <button type="submit" className="btn btn-sm">
            Apply
          </button>
        </form>
        <div className="ab-toolbar-actions">
          <RefreshButton loading={loading} onClick={refresh} />
          <ExportButtons
            basePath="/reports/account-books/cash-bank/export"
            params={params}
            filenameBase="cash_bank_summary"
          />
        </div>
      </div>

      {loading && <Loader />}
      {error && <ErrorMessage message={error} />}
      {!loading && !error && !response?.success && (
        <ErrorMessage message={response?.error || response?.message} />
      )}
      {!loading && !error && response?.success && (
        <>
          <DataTable
            columns={columns}
            rows={rows}
            emptyMessage="No Cash or Bank ledgers found in Tally."
            isRowClickable={(row) => !row.is_group && Boolean(row.name)}
            onRowClick={
              canOpenLedger
                ? (row) => {
                    if (row.is_group || !row.name) return
                    navigate(
                      `/reports/ledger${toQuery({
                        ledger: row.name,
                        from: companyFy?.from || undefined,
                        to: asOf || companyFy?.to || undefined,
                      })}`
                    )
                  }
                : undefined
            }
          />
          {!canOpenLedger && rows.some((row) => !row.is_group && row.name) && (
            <p className="audit-muted" style={{ marginTop: 10 }}>
              Ledger drill-down requires the Ledger and Sensitive Data permissions.
            </p>
          )}
          {(response.grand_total_debit || response.grand_total_credit) && (
            <p className="summary-total">
              Grand Total:{' '}
              {response.grand_total_debit
                ? `${formatAmount(response.grand_total_debit)} Dr`
                : ''}
              {response.grand_total_debit && response.grand_total_credit ? ' · ' : ''}
              {response.grand_total_credit
                ? `${formatAmount(response.grand_total_credit)} Cr`
                : ''}
            </p>
          )}
        </>
      )}
    </>
  )
}

function LedgerDirectoryTab() {
  const navigate = useNavigate()
  const canOpenLedger = canOpen(readCurrentUser(), '/reports/ledger')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const { data: response, loading, error, refresh } = useFetch(
    canOpenLedger ? '/reports/ledgers' : null
  )

  if (!canOpenLedger) {
    return (
      <ErrorMessage message="You need the 'ledger' and 'sensitive_data' permissions to view ledgers." />
    )
  }

  const filtered = useMemo(() => {
    const items = response?.ledgers || []
    const needle = query.trim().toLowerCase()
    if (!needle) return items
    return items.filter(
      (item) =>
        (item.name || '').toLowerCase().includes(needle) ||
        (item.parent || '').toLowerCase().includes(needle)
    )
  }, [response, query])

  const columns = [
    { key: 'name', label: 'Ledger Name' },
    { key: 'parent', label: 'Group' },
    {
      key: 'closing_balance',
      label: 'Closing Balance',
      align: 'right',
      render: (row) => formatSignedBalance(row.closing_balance),
    },
  ]

  return (
    <>
      <div className="ab-toolbar">
        <div className="um-search-wrap ab-search">
          <Search size={15} className="um-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="um-search-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setPage(1)
            }}
            placeholder="Search ledger or group..."
            aria-label="Search ledgers"
          />
        </div>
        <RefreshButton loading={loading} onClick={refresh} />
      </div>

      {loading && <Loader />}
      {error && <ErrorMessage message={error} />}
      {!loading && !error && response && !response.success && (
        <ErrorMessage message={response?.error || response?.message} />
      )}
      {!loading && !error && response?.success && (() => {
        const total = filtered.length
        const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
        const safePage = Math.min(page, totalPages)
        const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
        return (
          <>
            <DataTable
              columns={columns}
              rows={paged}
              emptyMessage="No ledgers found in Tally."
              onRowClick={(row) => {
                if (!row.name) return
                navigate(`/reports/ledger${toQuery({ ledger: row.name })}`)
              }}
            />
            <PaginationBar
              page={safePage}
              totalPages={totalPages}
              total={total}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          </>
        )
      })()}
    </>
  )
}

function GroupSummaryDirectoryTab() {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const companyFy = useCompanyFinancialYear()
  const { data: response, loading, error, refresh } = useFetch('/reports/account-books/groups')

  const filtered = useMemo(() => {
    const items = response?.groups || []
    const needle = query.trim().toLowerCase()
    if (!needle) return items
    return items.filter(
      (item) =>
        (item.name || '').toLowerCase().includes(needle) ||
        (item.parent || '').toLowerCase().includes(needle)
    )
  }, [response, query])

  const columns = [
    { key: 'name', label: 'Group Name' },
    { key: 'parent', label: 'Under' },
    {
      key: 'closing_balance',
      label: 'Closing Balance',
      align: 'right',
      render: (row) =>
        row.closing_balance
          ? `${formatAmount(row.closing_balance)}${row.balance_type ? ` ${row.balance_type}` : ''}`
          : '',
    },
  ]

  return (
    <>
      <div className="ab-toolbar">
        <div className="um-search-wrap ab-search">
          <Search size={15} className="um-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="um-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Tally group..."
            aria-label="Search groups"
          />
        </div>
        <RefreshButton loading={loading} onClick={refresh} />
      </div>

      {loading && <Loader />}
      {error && <ErrorMessage message={error} />}
      {!loading && !error && response && !response.success && (
        <ErrorMessage message={response?.error || response?.message} />
      )}
      {!loading && !error && response?.success && (
        <DataTable
          columns={columns}
          rows={filtered}
          emptyMessage="No groups found in Tally."
          onRowClick={(row) => {
            if (!row.name) return
            navigate(
              `/reports/group-summary${toQuery({
                group: row.name,
                from: companyFy?.from || undefined,
                to: companyFy?.to || undefined,
              })}`
            )
          }}
        />
      )}
    </>
  )
}

function GroupVouchersTab() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const companyFy = useCompanyFinancialYear()

  const selectedGroup = searchParams.get('group') || ''
  const fromDate = searchParams.get('from') || companyFy?.from || ''
  const toDate = searchParams.get('to') || companyFy?.to || ''

  const updateParam = (updates) => {
    const next = new URLSearchParams(searchParams)
    Object.entries(updates).forEach(([k, v]) => {
      if (v) next.set(k, v)
      else next.delete(k)
    })
    setSearchParams(next)
  }

  const { data: groupsResp, loading: groupsLoading } = useFetch('/reports/account-books/groups')
  const groups = groupsResp?.groups || []
  const activeGroup = selectedGroup || groups[0]?.name || ''

  const params = {
    group: activeGroup || undefined,
    from_date: isCompleteDate(fromDate) ? fromDate : undefined,
    to_date: isCompleteDate(toDate) ? toDate : undefined,
  }
  const hasReadyPeriod =
    Boolean(companyFy) ||
    (isCompleteDate(searchParams.get('from')) && isCompleteDate(searchParams.get('to')))
  const { data: response, loading, error, refresh } = useFetch(
    activeGroup && hasReadyPeriod
      ? `/reports/account-books/group-vouchers${toQuery(params)}`
      : null
  )

  const columns = [
    { key: 'date', label: 'Date' },
    {
      key: 'particulars',
      label: 'Particulars',
      render: (row) => (
        <>
          <span>{row.particulars}</span>
          {row.is_cancelled && <span className="ab-cancelled-tag">(cancelled)</span>}
        </>
      ),
    },
    { key: 'voucher_type', label: 'Voucher Type' },
    { key: 'voucher_number', label: 'Voucher No.' },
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

  return (
    <>
      <div className="ab-toolbar">
        <div className="ledger-filters filter-bar">
          <div className="form-field">
            <label htmlFor="gv-group">Group</label>
            <select
              id="gv-group"
              className="um-select"
              value={activeGroup}
              disabled={groupsLoading || groups.length === 0}
              onChange={(e) => updateParam({ group: e.target.value })}
            >
              {groups.map((g) => (
                <option key={g.name} value={g.name}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field form-field--date">
            <label htmlFor="gv-from">From Date</label>
            <input
              id="gv-from"
              type="date"
              value={fromDate}
              onChange={(e) => updateParam({ from: e.target.value })}
            />
          </div>
          <div className="form-field form-field--date">
            <label htmlFor="gv-to">To Date</label>
            <input
              id="gv-to"
              type="date"
              value={toDate}
              onChange={(e) => updateParam({ to: e.target.value })}
            />
          </div>
          <FinancialYearPresets
            onSelect={(from, to) => updateParam({ from, to })}
          />
        </div>

        <div className="ab-toolbar-actions">
          <RefreshButton loading={loading} onClick={refresh} />
          {activeGroup && (
            <ExportButtons
              basePath="/reports/account-books/group-vouchers/export"
              params={params}
              filenameBase={`group_vouchers_${activeGroup.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`}
            />
          )}
        </div>
      </div>

      {(groupsLoading || loading) && <Loader />}
      {error && <ErrorMessage message={error} />}
      {!groupsLoading && !loading && !error && response && !response.success && (
        <ErrorMessage message={response?.error || response?.message} />
      )}
      {!groupsLoading && !loading && !error && response?.success && (
        <DataTable
          columns={columns}
          rows={response.rows || []}
          emptyMessage={`No vouchers found for ${activeGroup} in this period.`}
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
      )}
    </>
  )
}

function AccountRegistersTab() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const companyFy = useCompanyFinancialYear()

  const registerKey = searchParams.get('reg') || 'contra'
  const fromDate = searchParams.get('from') || companyFy?.from || ''
  const toDate = searchParams.get('to') || companyFy?.to || ''

  const updateParam = (updates) => {
    const next = new URLSearchParams(searchParams)
    Object.entries(updates).forEach(([k, v]) => {
      if (v) next.set(k, v)
      else next.delete(k)
    })
    setSearchParams(next)
  }

  const params = {
    from_date: isCompleteDate(fromDate) ? fromDate : undefined,
    to_date: isCompleteDate(toDate) ? toDate : undefined,
  }
  const hasReadyPeriod =
    Boolean(companyFy) ||
    (isCompleteDate(searchParams.get('from')) && isCompleteDate(searchParams.get('to')))
  const { data: response, loading, error, refresh } = useFetch(
    hasReadyPeriod
      ? `/reports/account-books/registers/${registerKey}${toQuery(params)}`
      : null
  )

  const columns = [
    { key: 'month', label: 'Particulars' },
    { key: 'total_vouchers', label: 'Total Vouchers', align: 'right' },
    {
      key: 'cancelled_vouchers',
      label: '(cancelled)',
      align: 'right',
      render: (r) => (r.cancelled_vouchers ? r.cancelled_vouchers : ''),
    },
  ]

  const activeReg =
    ACCOUNT_REGISTERS.find((r) => r.key === registerKey) || ACCOUNT_REGISTERS[0]

  return (
    <>
      <div className="ab-reg-pills" role="tablist" aria-label="Accounting registers">
        {ACCOUNT_REGISTERS.map((reg) => (
          <button
            key={reg.key}
            type="button"
            role="tab"
            aria-selected={registerKey === reg.key}
            className={`ab-reg-pill${registerKey === reg.key ? ' is-active' : ''}`}
            onClick={() => updateParam({ reg: reg.key })}
          >
            {reg.label}
          </button>
        ))}
      </div>

      <div className="ab-toolbar">
        <div className="ledger-filters filter-bar">
          <div className="form-field form-field--date">
            <label htmlFor="ab-reg-from">From Date</label>
            <input
              id="ab-reg-from"
              type="date"
              value={fromDate}
              onChange={(e) => updateParam({ from: e.target.value })}
            />
          </div>
          <div className="form-field form-field--date">
            <label htmlFor="ab-reg-to">To Date</label>
            <input
              id="ab-reg-to"
              type="date"
              value={toDate}
              onChange={(e) => updateParam({ to: e.target.value })}
            />
          </div>
          <FinancialYearPresets
            onSelect={(from, to) => updateParam({ from, to })}
          />
        </div>

        <div className="ab-toolbar-actions">
          <RefreshButton loading={loading} onClick={refresh} />
          <ExportButtons
            basePath={`/reports/account-books/registers/${registerKey}/export`}
            params={params}
            filenameBase={`${registerKey}_register`}
          />
        </div>
      </div>

      {loading && <Loader />}
      {error && <ErrorMessage message={error} />}
      {!loading && !error && response && !response.success && (
        <ErrorMessage message={response?.error || response?.message} />
      )}
      {!loading && !error && response?.success && (
        <>
          <DataTable
            columns={columns}
            rows={response.rows || []}
            emptyMessage={`No ${activeReg.label} entries found in this period.`}
            onRowClick={(row) => {
              if (!row.from || !row.to || !row.total_vouchers) return
              navigate(
                `/reports/account-books/registers/${registerKey}/vouchers${toQuery({
                  from: row.from,
                  to: row.to,
                })}`
              )
            }}
          />
          <p className="summary-total">
            Grand Total: {response.grand_total ?? 0}
            {response.grand_total_cancelled
              ? ` (${response.grand_total_cancelled} cancelled)`
              : ''}
          </p>
        </>
      )}
    </>
  )
}

function VoucherClarificationTab() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const companyFy = useCompanyFinancialYear()
  const fromDate = searchParams.get('from') || companyFy?.from || ''
  const toDate = searchParams.get('to') || companyFy?.to || ''
  const page = Math.max(1, Number(searchParams.get('page') || 1))

  const updateParam = (updates) => {
    const next = new URLSearchParams(searchParams)
    Object.entries(updates).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') next.set(k, String(v))
      else next.delete(k)
    })
    setSearchParams(next)
  }

  const params = {
    from_date: isCompleteDate(fromDate) ? fromDate : undefined,
    to_date: isCompleteDate(toDate) ? toDate : undefined,
    page,
    page_size: PAGE_SIZE,
  }
  const hasReadyPeriod =
    Boolean(companyFy) ||
    (isCompleteDate(searchParams.get('from')) && isCompleteDate(searchParams.get('to')))
  const { data: response, loading, error, refresh } = useFetch(
    hasReadyPeriod
      ? `/reports/account-books/voucher-clarification${toQuery(params)}`
      : null
  )

  const columns = [
    { key: 'date', label: 'Date' },
    { key: 'particulars', label: 'Particulars' },
    { key: 'voucher_type', label: 'Voucher Type' },
    { key: 'voucher_number', label: 'Voucher No.' },
    { key: 'status', label: 'Status' },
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

  return (
    <>
      <div className="ab-toolbar">
        <div className="ledger-filters filter-bar">
          <div className="form-field form-field--date">
            <label htmlFor="vc-from">From Date</label>
            <input
              id="vc-from"
              type="date"
              value={fromDate}
              onChange={(e) => updateParam({ from: e.target.value, page: 1 })}
            />
          </div>
          <div className="form-field form-field--date">
            <label htmlFor="vc-to">To Date</label>
            <input
              id="vc-to"
              type="date"
              value={toDate}
              onChange={(e) => updateParam({ to: e.target.value, page: 1 })}
            />
          </div>
          <FinancialYearPresets
            onSelect={(from, to) => updateParam({ from, to, page: 1 })}
          />
        </div>

        <div className="ab-toolbar-actions">
          <RefreshButton loading={loading} onClick={refresh} />
          <ExportButtons
            basePath="/reports/account-books/voucher-clarification/export"
            params={{
              from_date: isCompleteDate(fromDate) ? fromDate : undefined,
              to_date: isCompleteDate(toDate) ? toDate : undefined,
            }}
            filenameBase="voucher_clarification"
          />
        </div>
      </div>

      {loading && <Loader />}
      {error && <ErrorMessage message={error} />}
      {!loading && !error && response && !response.success && (
        <ErrorMessage message={response?.error || response?.message} />
      )}
      {!loading && !error && response?.success && (
        <>
          <DataTable
            columns={columns}
            rows={response.rows || []}
            emptyMessage="No optional, post-dated, or cancelled vouchers found in this period."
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
          <PaginationBar
            page={response.page || 1}
            totalPages={response.total_pages || 1}
            total={response.total || 0}
            pageSize={response.page_size || PAGE_SIZE}
            onPageChange={(nextPage) => updateParam({ page: nextPage })}
          />
        </>
      )}
    </>
  )
}

function AccountBooks() {
  const [searchParams, setSearchParams] = useSearchParams()
  const canOpenLedger = canOpen(readCurrentUser(), '/reports/ledger')
  const visibleTabs = useMemo(
    () => ACCOUNT_BOOK_TABS.filter((tab) => tab.key !== 'ledger' || canOpenLedger),
    [canOpenLedger]
  )
  const activeTab = searchParams.get('tab') || 'cash-bank'

  const selectTab = (key) => {
    const next = new URLSearchParams(searchParams)
    next.set('tab', key)
    setSearchParams(next)
  }

  return (
    <div className="account-books-page">
      <PageHeader
        title="Account Books"
        subtitle="Cash/Bank books, ledgers, group summary, group vouchers, and accounting registers directly from Tally."
        backFallback="/reports"
      />

      <div className="ab-tabs" role="tablist" aria-label="Account Books sections">
        {visibleTabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            className={`ab-tab${activeTab === tab.key ? ' is-active' : ''}`}
            onClick={() => selectTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <Card>
        {activeTab === 'cash-bank' && <CashBankTab />}
        {activeTab === 'ledger' && <LedgerDirectoryTab />}
        {activeTab === 'group-summary' && <GroupSummaryDirectoryTab />}
        {activeTab === 'group-vouchers' && <GroupVouchersTab />}
        {activeTab === 'registers' && <AccountRegistersTab />}
        {activeTab === 'voucher-clarification' && <VoucherClarificationTab />}
      </Card>
    </div>
  )
}

export default AccountBooks
