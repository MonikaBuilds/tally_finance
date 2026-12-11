import { formatAmount, isNumber } from './format'
import { SensitiveFigure } from './SensitiveValue'

const SIZE = 170
const STROKE = 24
const RADIUS = (SIZE - STROKE) / 2
const CENTER = SIZE / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

function magnitude(value) {
  return isNumber(value) ? Math.abs(Number(value)) : 0
}

// Two-way comparison: how much is owed to the business vs owed by it, for
// the same as-on date. Shares are computed from the two totals; exact
// percentages and amounts are hidden when the privacy switch is on.
function ReceivablePayableDonut({ receivables, payables, hidden = false, revealed = false }) {
  const masked = Boolean(hidden) && !revealed

  const receivable = magnitude(receivables)
  const payable = magnitude(payables)
  const total = receivable + payable

  const segments = [
    {
      key: 'receivable',
      label: 'Receivable',
      share: total > 0 ? (receivable / total) * 100 : 0,
    },
    {
      key: 'payable',
      label: 'Payable',
      share: total > 0 ? (payable / total) * 100 : 0,
    },
  ]

  // Pure mapping: offset and mid-angle come from the slices before each
  // segment, so nothing is mutated during render.
  const arcs = segments.map((segment, index) => {
    const previous = segments.slice(0, index)
    const length = (segment.share / 100) * CIRCUMFERENCE
    const offset = previous.reduce(
      (sum, item) => sum + (item.share / 100) * CIRCUMFERENCE,
      0
    )
    const startAngle = -90 + previous.reduce(
      (sum, item) => sum + (item.share / 100) * 360,
      0
    )
    const midAngle = startAngle + ((segment.share / 100) * 360) / 2
    const radians = (midAngle * Math.PI) / 180

    return {
      ...segment,
      length,
      offset,
      labelX: CENTER + RADIUS * Math.cos(radians),
      labelY: CENTER + RADIUS * Math.sin(radians),
    }
  })

  const ariaLabel = masked
    ? 'Receivable vs payable: values hidden'
    : `Receivable ${formatAmount(receivables)}, payable ${formatAmount(payables)}`

  return (
    <div className="db-compare">
      <div className="db-compare-donut">
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          role="img"
          aria-label={ariaLabel}
        >
          <circle
            className="db-compare-track"
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            fill="none"
            strokeWidth={STROKE}
          />
          <g transform={`rotate(-90 ${CENTER} ${CENTER})`}>
            {arcs.map((arc) => (
              <circle
                key={arc.key}
                className={`db-compare-seg db-compare-seg--${arc.key}`}
                cx={CENTER}
                cy={CENTER}
                r={RADIUS}
                fill="none"
                strokeWidth={STROKE}
                strokeDasharray={`${arc.length} ${CIRCUMFERENCE}`}
                strokeDashoffset={-arc.offset}
              />
            ))}
          </g>
        </svg>

        {!masked && arcs.map((arc) => (
          arc.share >= 8 ? (
            <span
              key={arc.key}
              className={`db-compare-pct db-compare-pct--${arc.key}`}
              style={{
                left: `${(arc.labelX / SIZE) * 100}%`,
                top: `${(arc.labelY / SIZE) * 100}%`,
              }}
            >
              {arc.share.toFixed(1)}%
            </span>
          ) : null
        ))}
      </div>

      <ul className="db-compare-legend">
        <li>
          <span className="db-compare-dot db-compare-dot--receivable" aria-hidden="true" />
          Receivable
          {!masked && <span className="db-compare-share">{segments[0].share.toFixed(1)}%</span>}
        </li>
        <li>
          <span className="db-compare-dot db-compare-dot--payable" aria-hidden="true" />
          Payable
          {!masked && <span className="db-compare-share">{segments[1].share.toFixed(1)}%</span>}
        </li>
      </ul>

      <div className="db-compare-values">
        <div>
          <span>Receivable</span>
          <strong>
            <SensitiveFigure
              value={formatAmount(receivables)}
              masked={hidden}
              revealed={revealed}
            />
          </strong>
        </div>
        <div>
          <span>Payable</span>
          <strong>
            <SensitiveFigure
              value={formatAmount(payables)}
              masked={hidden}
              revealed={revealed}
            />
          </strong>
        </div>
      </div>
    </div>
  )
}

export default ReceivablePayableDonut
