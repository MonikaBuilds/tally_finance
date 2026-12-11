import { useState } from 'react'

import { formatAmount } from './format'
import { SensitiveFigure } from './SensitiveValue'

const SIZE = 140
const STROKE = 18
const RADIUS = (SIZE - STROKE) / 2
const CENTER = SIZE / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

// Pending bills by age, as a donut with a legend. Buckets are ordered, so
// they share one hue that deepens with age (an ordinal ramp) rather than
// unrelated colours. Hovering a slice highlights its legend row (and the
// other way round). Figures still respect the Hide details switch.
function AgeingBar({ buckets, label, hidden = false, revealed = false }) {
  const [active, setActive] = useState(null)

  const rows = (buckets || []).filter((bucket) => bucket.amount > 0)
  const total = rows.reduce((sum, bucket) => sum + bucket.amount, 0)
  const masked = Boolean(hidden) && !revealed

  if (!rows.length) return null

  const fractions = rows.map((bucket) => (total > 0 ? bucket.amount / total : 0))
  const segments = rows.map((bucket, index) => ({
    bucket,
    length: fractions[index] * CIRCUMFERENCE,
    offset: fractions
      .slice(0, index)
      .reduce((sum, fraction) => sum + fraction * CIRCUMFERENCE, 0),
  }))

  return (
    <div className="db-ageing" onPointerLeave={() => setActive(null)}>
      <div className="db-ageing-layout">
        <div className="db-donut-figure">
          <svg
            className="db-donut"
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            role="img"
            aria-label={
              masked
                ? `${label} by age: values hidden`
                : `${label} by age: ${rows
                  .map((bucket) => `${bucket.label} ${formatAmount(bucket.amount)}`)
                  .join(', ')}`
            }
          >
            <circle
              className="db-donut-track"
              cx={CENTER}
              cy={CENTER}
              r={RADIUS}
              fill="none"
              strokeWidth={STROKE}
            />
            <g transform={`rotate(-90 ${CENTER} ${CENTER})`}>
              {segments.map(({ bucket, length, offset }) => (
                <circle
                  key={bucket.key}
                  className={`db-donut-seg db-age--${bucket.key}${active === bucket.key ? ' is-active' : ''}`}
                  cx={CENTER}
                  cy={CENTER}
                  r={RADIUS}
                  fill="none"
                  strokeWidth={active === bucket.key ? STROKE + 5 : STROKE}
                  strokeDasharray={`${Math.max(length - 3, 0)} ${CIRCUMFERENCE}`}
                  strokeDashoffset={-offset}
                  onPointerEnter={() => setActive(bucket.key)}
                  title={masked ? bucket.label : `${bucket.label}: ${formatAmount(bucket.amount)}`}
                />
              ))}
            </g>
          </svg>
          <div className="db-donut-center">
            <strong>
              <SensitiveFigure
                value={formatAmount(total)}
                masked={hidden}
                revealed={revealed}
              />
            </strong>
            <span>Total pending</span>
          </div>
        </div>

        <ul className="db-ageing-legend">
          {(buckets || []).map((bucket) => {
            const share = total > 0 ? Math.round((bucket.amount / total) * 100) : 0

            return (
              <li
                key={bucket.key}
                className={`${bucket.amount > 0 ? '' : 'is-empty'}${active === bucket.key ? ' is-active' : ''}`}
                onPointerEnter={() => setActive(bucket.key)}
              >
                <span className={`db-ageing-key db-age--${bucket.key}`} aria-hidden="true" />
                <span className="db-ageing-label">{bucket.label}</span>
                <span className="db-ageing-amount">
                  {bucket.amount > 0
                    ? (
                      <SensitiveFigure
                        value={formatAmount(bucket.amount)}
                        masked={hidden}
                        revealed={revealed}
                      />
                    )
                    : '—'}
                </span>
                {bucket.amount > 0 && (
                  <span className="db-ageing-share">
                    {share}% · {bucket.count} {bucket.count === 1 ? 'bill' : 'bills'}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

export default AgeingBar
