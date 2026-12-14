import { useState } from 'react'
import { Clock } from 'lucide-react'

import { formatAmount, formatDay } from './format'
import { SensitiveFigure } from './SensitiveValue'

function OverdueStatus({ days, dueDate }) {
  if ((days === null || days === undefined) && !dueDate) {
    return <span className="db-chip">No due date</span>
  }

  if (days > 0) {
    return (
      <span className="db-chip db-chip--overdue" title={`${days} days overdue`}>
        Overdue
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

// Largest pending bills rendered as clean single-line interactive party rows
// with circular Mint-Teal initials badges, pending amount, and overdue status pill.
function OutstandingTable({ bills, partyLabel, hidden = false, revealed = false }) {
  const [active, setActive] = useState(null)
  const items = bills || []
  const isSupplier = String(partyLabel || '').toLowerCase().includes('supplier')

  return (
    <ul
      className="db-party-list"
      aria-label={`Top ${partyLabel} pending bills`}
      onPointerLeave={() => setActive(null)}
    >
      {items.map((bill, index) => {
        const isOverdue = bill.days_overdue > 0
        const tone = isSupplier ? 'amber' : 'teal'
        const isRowActive = active === index
        const tooltip = [
          bill.reference ? `Ref ${bill.reference}` : null,
          bill.due_date ? `Due ${formatDay(bill.due_date)}` : null,
          isOverdue ? `${bill.days_overdue} days overdue` : null,
        ].filter(Boolean).join(' · ')

        return (
          <li
            key={`${bill.party}-${bill.reference}-${index}`}
            className={`db-party-card${isRowActive ? ' is-active' : ''}`}
            onPointerEnter={() => setActive(index)}
            title={tooltip || undefined}
          >
            <div className="db-party-card-top">
              <div className="db-party-id">
                <span className={`db-party-avatar is-${tone}`} aria-hidden="true">
                  {partyInitials(bill.party)}
                </span>
                <span className="db-party-name" title={bill.party}>{bill.party}</span>
              </div>

              <div className="db-party-right">
                <strong className="db-party-amt">
                  <SensitiveFigure
                    value={formatAmount(bill.amount)}
                    masked={hidden}
                    revealed={revealed}
                  />
                </strong>
                <OverdueStatus days={bill.days_overdue} dueDate={bill.due_date} />
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export default OutstandingTable
