import { Fragment, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  FileText,
  Inbox,
  Search,
} from 'lucide-react'
import { useFetch } from '../../hooks/useFetch'
import { formatCurrencyExact, formatDate } from '../../utils/format'
import { getStoredSelectedCompany } from '../../utils/companySelection'
import {
  AGEING_BUCKET_OPTIONS,
  SORT_FIELDS,
  buildPartyStatementData,
  buildPartySummaryMap,
  computeAgeingSummary,
  filterAndSortBills,
  formatBillAmount,
  getBillStatusMeta,
} from '../../utils/outstandingUtils'
import StatusPill from './StatusPill'
import PartyStatementModal from './PartyStatementModal'

// Query string for the app's one Voucher page (/reports/voucher), built
// only from what the server returned for that voucher.
function voucherQuery(transaction, party) {
  if (!transaction?.voucher_type || !transaction?.voucher_number) return null

  const params = new URLSearchParams({
    voucher_type: transaction.voucher_type,
    voucher_number: transaction.voucher_number,
  })

  if (transaction.voucher_date) params.set('date', transaction.voucher_date)
  if (party) params.set('ledger_name', party)

  return params.toString()
}

function onEnterOrSpace(event, action) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    action()
  }
}

/*
 * One voucher under a bill, plus - for an item voucher - its stock
 * lines ("20 NOS  SmartMind AI- Old Version  10,000.00/NOS"), exactly
 * as Tally lists them under the voucher in Bills Receivable / Payable.
 */
function VoucherRows({ transaction, party, onOpen, showType = false, trailingCols = 2 }) {
  const query = voucherQuery(transaction, party)
  const { data: response } = useFetch(
    query ? `/reports/voucher?${query}` : null,
    { queue: true }
  )

  const items =
    response?.success && Array.isArray(response?.voucher?.items)
      ? response.voucher.items
      : []

  const clickable = Boolean(query)

  return (
    <>
      <tr
        className="bills-voucher-row"
        onClick={clickable ? () => onOpen(query) : undefined}
        onKeyDown={clickable ? (event) => onEnterOrSpace(event, () => onOpen(query)) : undefined}
        tabIndex={clickable ? 0 : undefined}
        title={clickable ? 'Click to open the voucher' : undefined}
      >
        <td>{formatDate(transaction.voucher_date)}</td>
        <td>{transaction.voucher_type}</td>
        <td>{transaction.voucher_number}</td>
        <td className="is-numeric">
          {formatBillAmount(transaction.display_amount ?? Math.abs(Number(transaction.amount) || 0))}{' '}
          {transaction.side}
        </td>
        <td />
        <td />
        {showType && <td />}
        {Array.from({ length: trailingCols }).map((_, i) => (
          <td key={i} />
        ))}
      </tr>

      {items.map((item, index) => (
        <tr className="bills-item-row" key={`${item.name}-${index}`}>
          <td />
          <td colSpan={2}>
            <strong>{item.quantity}</strong>
            <span className="bills-item-name">{item.name}</span>
          </td>
          <td className="is-numeric">
            {item.rate !== null && item.rate !== undefined
              ? `${formatBillAmount(item.rate)}${item.unit ? `/${item.unit}` : ''}`
              : ''}
          </td>
          <td />
          <td />
          {showType && <td />}
          {Array.from({ length: trailingCols }).map((_, i) => (
            <td key={i} />
          ))}
        </tr>
      ))}
    </>
  )
}

/*
 * Bills Receivable / Bills Payable table with:
 * - Ageing bucket filters (All, Not Due, 1-30, 31-60, 61-90, 90+ days)
 * - Search (party, bill ref, voucher number) and multi-field sorting
 * - Clear overdue & 90+ day critical highlights
 * - Tally Credit Limit breach badge when configured in Tally
 * - Expandable voucher drill-down + one-click Party Follow-up Statement
 */
function BillsOutstandingTable({
  bills,
  showType = false,
  reportType = 'receivable',
  asOn = '',
  partySummaries = null,
  partyFilter = '',
  onClearPartyFilter = null,
  breachedOnly = false,
  onToggleBreachedOnly = null,
  onOpenStatement = null,
}) {
  const navigate = useNavigate()
  const [openKey, setOpenKey] = useState(null)
  const [search, setSearch] = useState('')
  const [bucket, setBucket] = useState('all')
  const [sortBy, setSortBy] = useState('overdue_days')
  const [sortDir, setSortDir] = useState('desc')
  const [internalStatementParty, setInternalStatementParty] = useState(null)

  const rawBills = useMemo(() => (Array.isArray(bills) ? bills : []), [bills])
  const summaryMap = useMemo(
    () => buildPartySummaryMap(rawBills, partySummaries),
    [rawBills, partySummaries]
  )
  const ageingSummary = useMemo(() => computeAgeingSummary(rawBills), [rawBills])
  const hasAnyCreditBreaches = useMemo(
    () => Array.from(summaryMap.values()).some((item) => item?.credit_limit_exceeded),
    [summaryMap]
  )

  const visibleBills = useMemo(
    () =>
      filterAndSortBills(rawBills, {
        search,
        bucket,
        sortBy,
        sortDir,
        partyFilter,
        breachedOnly,
        partySummaryMap: summaryMap,
      }),
    [rawBills, search, bucket, sortBy, sortDir, partyFilter, breachedOnly, summaryMap]
  )

  if (rawBills.length === 0) {
    return (
      <div className="empty-state">
        <Inbox size={28} strokeWidth={1.5} />
        <span>No records found.</span>
      </div>
    )
  }

  function toggle(key) {
    setOpenKey((current) => (current === key ? null : key))
  }

  function openVoucher(query) {
    navigate(`/reports/voucher?${query}`)
  }

  function handleStatement(partyName) {
    if (onOpenStatement) {
      onOpenStatement(partyName)
      return
    }
    setInternalStatementParty(partyName)
  }

  const totalCols = showType ? 9 : 8
  const internalStatement =
    !onOpenStatement && internalStatementParty
      ? buildPartyStatementData({
          party: internalStatementParty,
          bills: rawBills,
          partySummary: summaryMap.get(internalStatementParty.trim().toLowerCase()) || null,
          reportType,
          asOn,
        })
      : null

  return (
    <>
      <div className="bills-toolbar">
        <div className="bills-toolbar-row">
          <div className="bills-search-wrap">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              className="bills-search-input"
              aria-label="Search bills by party, reference, or voucher"
              placeholder="Search party, ref no., or voucher..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="bills-sort-wrap">
            <label htmlFor={`bills-sort-${reportType}`} className="bills-sort-label">
              Sort by
            </label>
            <select
              id={`bills-sort-${reportType}`}
              className="bills-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
            >
              {SORT_FIELDS.map((field) => (
                <option key={field.key} value={field.key}>
                  {field.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
              title={`Sort ${sortDir === 'desc' ? 'ascending' : 'descending'}`}
            >
              <ArrowUpDown size={13} />
              <span>{sortDir === 'desc' ? 'High–Low' : 'Low–High'}</span>
            </button>
          </div>
        </div>

        <div className="bills-bucket-pills" role="group" aria-label="Ageing bucket filters">
          {AGEING_BUCKET_OPTIONS.map((opt) => {
            const count = opt.key === 'all' ? ageingSummary.allCount : (ageingSummary.byKey[opt.key]?.count || 0)
            const isCritical = opt.key === 'over_90' && count > 0
            return (
              <button
                key={opt.key}
                type="button"
                className={`bills-bucket-pill${isCritical ? ' is-critical' : ''}${bucket === opt.key ? ' is-active' : ''}`}
                onClick={() => setBucket(opt.key)}
              >
                <span>{opt.label}</span>
                <span className="bills-bucket-count">{count}</span>
              </button>
            )
          })}

          {hasAnyCreditBreaches && onToggleBreachedOnly && (
            <button
              type="button"
              className={`bills-bucket-pill is-breach${breachedOnly ? ' is-active' : ''}`}
              onClick={onToggleBreachedOnly}
            >
              <AlertTriangle size={12} aria-hidden="true" />
              <span>Over Credit Limit</span>
            </button>
          )}

          {partyFilter && onClearPartyFilter && (
            <button
              type="button"
              className="bills-bucket-pill is-active"
              onClick={onClearPartyFilter}
              title="Clear selected party filter"
            >
              <span>Party: {partyFilter} ×</span>
            </button>
          )}
        </div>
      </div>

      {visibleBills.length === 0 ? (
        <div className="empty-state">
          <Inbox size={28} strokeWidth={1.5} />
          <span>No matching bills for the selected filter.</span>
        </div>
      ) : (
        <div className="data-table-scroll">
          <table className="data-table bills-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Ref. No.</th>
                <th>Party&apos;s Name</th>
                <th className="is-numeric">Pending Amount</th>
                <th>Due on</th>
                <th className="is-numeric">Overdue by days</th>
                <th>Status</th>
                {showType && <th>Type</th>}
                <th className="is-numeric">Statement</th>
              </tr>
            </thead>

            <tbody>
              {visibleBills.map((bill, index) => {
                const key = `${bill.party}|${bill.bill_reference}|${index}`
                const isOpen = openKey === key
                const statusMeta = getBillStatusMeta(bill)
                const partySummary = summaryMap.get(String(bill.party || '').trim().toLowerCase())
                const overLimit = Boolean(partySummary?.credit_limit_exceeded)
                const transactions = Array.isArray(bill.vouchers)
                  ? bill.vouchers
                  : Array.isArray(bill.transactions)
                    ? bill.transactions
                    : []

                return (
                  <Fragment key={key}>
                    <tr
                      className={`data-table-row--clickable${statusMeta.isCritical90Plus ? ' bill-row--critical-90' : ''}${isOpen ? ' bill-row--focused' : ''}`}
                      onClick={() => toggle(key)}
                      onKeyDown={(event) => onEnterOrSpace(event, () => toggle(key))}
                      tabIndex={0}
                      aria-expanded={isOpen}
                      title="Click to see the vouchers behind this bill"
                    >
                      <td>
                        <span className="bills-chevron">
                          {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </span>
                        {formatDate(bill.bill_date)}
                      </td>
                      <td>{bill.bill_reference}</td>
                      <td>
                        <div className="bills-party-cell">
                          <strong>{bill.party}</strong>
                          {overLimit && (
                            <span
                              className="outstanding-badge outstanding-badge--critical"
                              title={`Tally Credit Limit: ${formatCurrencyExact(partySummary.credit_limit)} · Current Outstanding: ${formatCurrencyExact(partySummary.current_outstanding)} · Exceeded by ${formatCurrencyExact(partySummary.exceeded_amount)}`}
                            >
                              <AlertTriangle size={11} aria-hidden="true" />
                              Over Limit (+{formatCurrencyExact(partySummary.exceeded_amount)})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="is-numeric">
                        <strong>{formatBillAmount(bill.outstanding_amount)}</strong>
                      </td>
                      <td>{formatDate(bill.due_date)}</td>
                      <td className="is-numeric">
                        {bill.overdue_days !== null && bill.overdue_days !== undefined
                          ? bill.overdue_days
                          : ''}
                      </td>
                      <td>
                        <span
                          className={`outstanding-badge outstanding-badge--${statusMeta.tone}`}
                        >
                          {statusMeta.isCritical90Plus && (
                            <AlertTriangle size={11} aria-hidden="true" />
                          )}
                          {statusMeta.label}
                        </span>
                      </td>
                      {showType && (
                        <td>
                          <StatusPill status={bill.type} />
                        </td>
                      )}
                      <td className="is-numeric">
                        <button
                          type="button"
                          className="btn btn--outline btn-sm bills-statement-btn"
                          onClick={(event) => {
                            event.stopPropagation()
                            handleStatement(bill.party)
                          }}
                          title={`Open follow-up statement for ${bill.party}`}
                        >
                          <FileText size={13} />
                          <span>Statement</span>
                        </button>
                      </td>
                    </tr>

                    {isOpen && transactions.length === 0 && (
                      <tr className="bills-voucher-row">
                        <td colSpan={totalCols}>
                          <em>Tally returned no vouchers for this bill.</em>
                        </td>
                      </tr>
                    )}

                    {isOpen &&
                      transactions.map((transaction, txIndex) => (
                        <VoucherRows
                          key={`${transaction.guid || transaction.voucher_number}-${txIndex}`}
                          transaction={transaction}
                          party={bill.party}
                          onOpen={openVoucher}
                          showType={showType}
                        />
                      ))}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {internalStatement && (
        <PartyStatementModal
          statement={internalStatement}
          companyName={getStoredSelectedCompany() || ''}
          onClose={() => setInternalStatementParty(null)}
        />
      )}
    </>
  )
}

export default BillsOutstandingTable
