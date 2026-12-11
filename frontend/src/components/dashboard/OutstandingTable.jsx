import { useState } from 'react'
import { AlertTriangle, Calendar, Clock } from 'lucide-react'

import { formatAmount, formatDay } from './format'
import { SensitiveFigure } from './SensitiveValue'

function OverdueStatus({ days, dueDate }) {
  if ((days === null || days === undefined) && !dueDate) {
    return <span className="db-chip">No due date</span>
  }

  if (days > 0) {
    return (
      <span className="db-chip db-chip--overdue">
        <AlertTriangle size={11} aria-hidden="true" />
        {days}d overdue
      </span>
    )
  }

  return (
    <span className="db-chip db-chip--due">
      <Clock size={11} aria-hidden="true" />
      Not yet due
    </span>
  )
}

function partyInitials(name) {
  const words = String(name || '?').trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase()
  return (words[0] || '?').slice(0, 2).toUpperCase()
}

// Largest pending bills rendered as compact interactive ranked cards with
// initials stickers, proportional horizontal exposure bars, and overdue pills.
function OutstandingTable({ bills, partyLabel, hidden = false, revealed = false }) {
  const [active, setActive] = useState(null)
  const items = bills || []
  const totalAmount = items.reduce((sum, b) => sum + Math.abs(Number(b.amount) || 0), 0)
  const masked = Boolean(hidden) && !revealed
  const isSupplier = String(partyLabel || '').toLowerCase().includes('supplier')

  return (
    <ul
      className="db-party-list"
      aria-label={`Top ${partyLabel} pending bills`}
      onPointerLeave={() => setActive(null)}
    >
      {items.map((bill, index) => {
        const amt = Math.abs(Number(bill.amount) || 0)
        const sharePct = totalAmount > 0 ? Math.round((amt / totalAmount) * 100) : 0
        const isOverdue = bill.days_overdue > 0
        const tone = isOverdue ? 'overdue' : isSupplier ? 'amber' : 'blue'
        const isRowActive = active === index

        return (
          <li
            key={`${bill.party}-${bill.reference}-${index}`}
            className={`db-party-card${isRowActive ? ' is-active' : ''}`}
            onPointerEnter={() => setActive(index)}
          >
            <div className="db-party-card-top">
              <div className="db-party-id">
                <span className={`db-party-avatar is-${tone}`} aria-hidden="true">
                  {partyInitials(bill.party)}
                </span>
                <div className="db-party-meta">
                  <span className="db-party-name" title={bill.party}>{bill.party}</span>
                  <div className="db-party-sub">
                    {bill.reference && <span>Ref {bill.reference}</span>}
                    {bill.due_date && (
                      <span className="db-party-due">
                        <Calendar size={10} aria-hidden="true" />
                        {formatDay(bill.due_date)}
                      </span>
                    )}
                    {!masked && totalAmount > 0 && (
                      <span className="db-party-share">{sharePct}% share</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="db-party-right">
                <OverdueStatus days={bill.days_overdue} dueDate={bill.due_date} />
                <strong className="db-party-amt">
                  <SensitiveFigure
                    value={formatAmount(bill.amount)}
                    masked={hidden}
                    revealed={revealed}
                  />
                </strong>
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export default OutstandingTable
