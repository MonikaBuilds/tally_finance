import { useMemo, useState } from 'react'
import { AlertTriangle, Clock, Search } from 'lucide-react'

import { formatAmount, formatDay } from './format'
import { SensitiveFigure } from './SensitiveValue'
import {
  AGEING_BUCKET_OPTIONS,
  SORT_FIELDS,
  computeAgeingSummary,
  filterAndSortBills,
  getBillStatusMeta,
} from '../../utils/outstandingUtils'

function OverdueStatus({ days, dueDate }) {
  const status = getBillStatusMeta({ days_overdue: days, due_date: dueDate })

  if (status.tone === 'neutral') {
    return <span className="db-chip">No due date</span>
  }

  if (status.isCritical90Plus) {
    return (
      <span
        className="db-chip db-chip--critical"
        title={`${status.overdueDays} days overdue (90+ days)`}
      >
        <AlertTriangle size={11} aria-hidden="true" />
        90+d Overdue ({status.overdueDays}d)
      </span>
    )
  }

  if (status.overdueDays > 0) {
    return (
      <span className="db-chip db-chip--overdue" title={`${status.overdueDays} days overdue`}>
        {status.overdueDays}d Overdue
      </span>
    )
  }

  return (
    <span className="db-chip db-chip--due">
      <Clock size={11} aria-hidden="true" />
      Not Due
    </span>
  )
}

function partyInitials(name) {
  const words = String(name || '?').trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase()
  return (words[0] || '?').slice(0, 2).toUpperCase()
}

// Pending bills list rendered as interactive party rows with initials badges,
// outstanding amount, due date / overdue days, 90+d critical highlight, and
// optional search/ageing/sort controls when showControls is enabled.
function OutstandingTable({
  bills,
  partyLabel,
  hidden = false,
  revealed = false,
  showControls = false,
}) {
  const [active, setActive] = useState(null)
  const [search, setSearch] = useState('')
  const [bucket, setBucket] = useState('all')
  const [sortBy, setSortBy] = useState('overdue_days')
  const [sortDir, setSortDir] = useState('desc')

  const rawItems = useMemo(() => bills || [], [bills])
  const ageing = useMemo(() => computeAgeingSummary(rawItems), [rawItems])
  const items = useMemo(
    () => (showControls
      ? filterAndSortBills(rawItems, { search, bucket, sortBy, sortDir })
      : rawItems),
    [rawItems, showControls, search, bucket, sortBy, sortDir]
  )
  const isSupplier = String(partyLabel || '').toLowerCase().includes('supplier')

  return (
    <>
      {showControls && rawItems.length > 0 && (
        <div className="bills-toolbar bills-toolbar--compact">
          <div className="bills-search-wrap">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              className="bills-search-input"
              placeholder="Search party or ref no..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="bills-sort-wrap">
            <select
              aria-label="Sort bills"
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
            >
              {sortDir === 'desc' ? 'Desc' : 'Asc'}
            </button>
          </div>
          <div className="bills-bucket-pills" role="group" aria-label="Ageing bucket filter">
            {AGEING_BUCKET_OPTIONS.map((opt) => {
              const count = opt.key === 'all' ? ageing.allCount : (ageing.byKey[opt.key]?.count || 0)
              return (
                <button
                  key={opt.key}
                  type="button"
                  className={`bills-bucket-pill${bucket === opt.key ? ' is-active' : ''}`}
                  onClick={() => setBucket(opt.key)}
                >
                  {opt.label} ({count})
                </button>
              )
            })}
          </div>
        </div>
      )}

      <ul
        className="db-party-list"
        aria-label={`Top ${partyLabel} pending bills`}
        onPointerLeave={() => setActive(null)}
      >
        {items.map((bill, index) => {
          const days = Number(bill.days_overdue ?? bill.overdue_days) || 0
          const isCritical90 = days > 90
          const isOverdue = days > 0
          const tone = isSupplier ? 'amber' : 'teal'
          const isRowActive = active === index
          const amountVal = bill.amount ?? bill.outstanding_amount
          const refVal = bill.reference ?? bill.bill_reference
          const tooltip = [
            refVal ? `Ref ${refVal}` : null,
            bill.due_date ? `Due ${formatDay(bill.due_date)}` : null,
            isOverdue ? `${days} days overdue` : null,
          ].filter(Boolean).join(' · ')

          return (
            <li
              key={`${bill.party}-${refVal}-${index}`}
              className={`db-party-card${isCritical90 ? ' is-critical-90' : ''}${isRowActive ? ' is-active' : ''}`}
              onPointerEnter={() => setActive(index)}
              title={tooltip || undefined}
            >
              <div className="db-party-card-top">
                <div className="db-party-id">
                  <span className={`db-party-avatar is-${tone}`} aria-hidden="true">
                    {partyInitials(bill.party)}
                  </span>
                  <div className="db-party-text">
                    <span className="db-party-name" title={bill.party}>{bill.party}</span>
                    {(bill.due_date || isOverdue) && (
                      <span className="db-party-meta">
                        {bill.due_date ? `Due ${formatDay(bill.due_date)}` : 'No due date'}
                        {isOverdue ? ` · ${days}d overdue` : ''}
                      </span>
                    )}
                  </div>
                </div>

                <div className="db-party-right">
                  <strong className="db-party-amt">
                    <SensitiveFigure
                      value={formatAmount(amountVal)}
                      masked={hidden}
                      revealed={revealed}
                    />
                  </strong>
                  <OverdueStatus days={days} dueDate={bill.due_date} />
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}

export default OutstandingTable
