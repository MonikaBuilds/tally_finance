import { useState } from 'react'

import { formatAmount, formatCompact } from './format'
import { maskAmount } from './masking'
import { SensitiveFigure } from './SensitiveValue'

const SHORT_LABELS = {
  not_due: 'Not due',
  '1_30': '1–30d',
  '31_60': '31–60d',
  '61_90': '61–90d',
  over_90: '90+d',
}

// Compact vertical ageing column chart: each bucket has its own column
// height, semantic risk colour, top value badge, and hover detail tooltip.
function AgeingBar({ buckets, label, hidden = false, revealed = false }) {
  const [active, setActive] = useState(null)

  const allBuckets = buckets || []
  const rows = allBuckets.filter((bucket) => bucket.amount > 0)
  const total = rows.reduce((sum, bucket) => sum + bucket.amount, 0)
  const totalBills = rows.reduce((sum, bucket) => sum + (bucket.count || 0), 0)
  const maxVal = Math.max(...rows.map((bucket) => bucket.amount), 1)
  const masked = Boolean(hidden) && !revealed

  if (!rows.length) return null

  const ariaLabel = masked
    ? `${label} by age: values hidden`
    : `${label} by age: ${rows
      .map((bucket) => `${bucket.label} ${formatAmount(bucket.amount)}`)
      .join(', ')}`

  return (
    <div className="db-age-colchart" onPointerLeave={() => setActive(null)}>
      <div className="db-age-colchart-head">
        <div className="db-age-summary-left">
          <span className="db-age-summary-label">Total Pending</span>
          <strong className="db-age-summary-total">
            <SensitiveFigure
              value={formatAmount(total)}
              masked={hidden}
              revealed={revealed}
            />
          </strong>
        </div>
        <span className="db-age-bills-pill">
          {totalBills} {totalBills === 1 ? 'bill' : 'bills'}
        </span>
      </div>

      <div className="db-age-cols" role="img" aria-label={ariaLabel}>
        {allBuckets.map((bucket) => {
          const hasAmount = bucket.amount > 0
          const heightPct = hasAmount ? Math.max((bucket.amount / maxVal) * 100, 12) : 4
          const share = total > 0 && hasAmount ? Math.round((bucket.amount / total) * 100) : 0
          const isActive = active === bucket.key
          const shortLabel = SHORT_LABELS[bucket.key] || bucket.label

          return (
            <div
              key={bucket.key}
              className={`db-age-col${hasAmount ? '' : ' is-empty'}${isActive ? ' is-active' : ''}`}
              onPointerEnter={() => setActive(bucket.key)}
              title={
                masked
                  ? bucket.label
                  : `${bucket.label}: ${hasAmount ? `${formatAmount(bucket.amount)} (${share}%, ${bucket.count} ${bucket.count === 1 ? 'bill' : 'bills'})` : 'Nil'}`
              }
            >
              <div className="db-age-col-plot">
                {hasAmount && (
                  <span className="db-age-col-val">
                    {masked ? maskAmount(formatCompact(bucket.amount), 0) : formatCompact(bucket.amount)}
                  </span>
                )}
                <div
                  className={`db-age-col-bar ${hasAmount ? `db-age-bg--${bucket.key}` : 'is-zero'}`}
                  style={{ height: `${heightPct}%` }}
                />
              </div>

              <div className="db-age-col-foot">
                <span className="db-age-col-name">{shortLabel}</span>
                {hasAmount && !masked && (
                  <span className="db-age-col-meta">{share}% · {bucket.count}b</span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default AgeingBar
