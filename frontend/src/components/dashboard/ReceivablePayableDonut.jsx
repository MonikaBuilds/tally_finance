import { useId, useState } from 'react'

import { formatAmount, isNumber } from './format'
import { SensitiveFigure } from './SensitiveValue'

const SIZE = 176
const CENTER = SIZE / 2
const RADIUS = 74

function magnitude(value) {
  return isNumber(value) ? Math.abs(Number(value)) : 0
}

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  }
}

function buildPieSlicePath(cx, cy, r, startAngle, endAngle) {
  const sweep = endAngle - startAngle
  if (sweep >= 359.99) {
    return `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`
  }
  const start = polarToCartesian(cx, cy, r, startAngle)
  const end = polarToCartesian(cx, cy, r, endAngle)
  const largeArc = sweep > 180 ? 1 : 0
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`
}

// Two-way comparison as an interactive gradient Pie Chart:
// Indigo-Violet for Receivables and Warm Coral-Amber for Payables.
function ReceivablePayableDonut({ receivables, payables, hidden = false, revealed = false }) {
  const [active, setActive] = useState(null)
  const uid = useId().replace(/:/g, '')
  const masked = Boolean(hidden) && !revealed

  const receivable = magnitude(receivables)
  const payable = magnitude(payables)
  const total = receivable + payable
  const net = receivable - payable
  const netIsPositive = net >= 0

  const segments = [
    {
      key: 'receivable',
      label: 'Receivable',
      amount: receivables,
      share: total > 0 ? (receivable / total) * 100 : 0,
    },
    {
      key: 'payable',
      label: 'Payable',
      amount: payables,
      share: total > 0 ? (payable / total) * 100 : 0,
    },
  ]

  let currentAngle = 0
  const slices = segments.map((seg) => {
    const sweep = total > 0 ? (seg.share / 100) * 360 : 180
    const startAngle = currentAngle
    const endAngle = currentAngle + sweep
    const midAngle = startAngle + sweep / 2
    currentAngle = endAngle

    const labelPos = polarToCartesian(CENTER, CENTER, RADIUS * 0.56, midAngle)
    const offsetPos = polarToCartesian(0, 0, 3.5, midAngle)

    return {
      ...seg,
      sweep,
      path: buildPieSlicePath(CENTER, CENTER, RADIUS, startAngle, endAngle),
      labelX: labelPos.x,
      labelY: labelPos.y,
      popX: offsetPos.x,
      popY: offsetPos.y,
    }
  })

  const ariaLabel = masked
    ? 'Receivable vs payable: values hidden'
    : `Receivable ${formatAmount(receivables)}, payable ${formatAmount(payables)}`

  return (
    <div className="db-rp-modern" onPointerLeave={() => setActive(null)}>
      <div className="db-rp-layout db-rp-layout--pie">
        <div className="db-pie-stage">
          <svg
            className="db-pie-svg"
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            role="img"
            aria-label={ariaLabel}
          >
            <defs>
              <linearGradient id={`pie-rec-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#60a5fa" />
                <stop offset="100%" stopColor="#2563eb" />
              </linearGradient>
              <linearGradient id={`pie-pay-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#fbbf24" />
                <stop offset="100%" stopColor="#f59e0b" />
              </linearGradient>
            </defs>

            {slices.map((slice) => {
              const isSliceActive = active === slice.key
              const fillUrl = slice.key === 'receivable' ? `url(#pie-rec-${uid})` : `url(#pie-pay-${uid})`
              return (
                <g
                  key={slice.key}
                  className={`db-pie-slice${isSliceActive ? ' is-active' : ''}`}
                  style={{
                    transform: isSliceActive
                      ? `translate(${slice.popX.toFixed(1)}px, ${slice.popY.toFixed(1)}px)`
                      : 'translate(0px, 0px)',
                  }}
                  onPointerEnter={() => setActive(slice.key)}
                >
                  <path
                    d={slice.path}
                    fill={fillUrl}
                    stroke="#ffffff"
                    strokeWidth="2.5"
                    strokeLinejoin="round"
                  />
                  {!masked && slice.share >= 18 && (
                    <text
                      x={slice.labelX}
                      y={slice.labelY}
                      textAnchor="middle"
                      dominantBaseline="central"
                      className="db-pie-pct-text"
                    >
                      {slice.share.toFixed(1)}%
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
        </div>

        <div className="db-rp-cards">
          <div className="db-rp-total-chip">
            <span>Total Exposure</span>
            <strong>
              <SensitiveFigure
                value={formatAmount(total)}
                masked={hidden}
                revealed={revealed}
              />
            </strong>
          </div>

          {segments.map((seg) => (
            <div
              key={seg.key}
              className={`db-rp-row db-rp-row--${seg.key}${active === seg.key ? ' is-active' : ''}`}
              onPointerEnter={() => setActive(seg.key)}
            >
              <div className="db-rp-row-left">
                <span className={`db-rp-dot db-rp-dot--${seg.key}`} aria-hidden="true" />
                <span className="db-rp-label">{seg.label}</span>
                {!masked && (
                  <span className={`db-rp-pct db-rp-pct--${seg.key}`}>
                    {seg.share.toFixed(1)}%
                  </span>
                )}
              </div>
              <strong className="db-rp-amount">
                <SensitiveFigure
                  value={formatAmount(seg.amount)}
                  masked={hidden}
                  revealed={revealed}
                />
              </strong>
            </div>
          ))}

          <div className={`db-rp-net ${netIsPositive ? 'is-positive' : 'is-negative'}`}>
            <span>{netIsPositive ? 'Net Receivable' : 'Net Payable'}</span>
            <strong>
              <SensitiveFigure
                value={formatAmount(Math.abs(net))}
                masked={hidden}
                revealed={revealed}
              />
            </strong>
          </div>
        </div>
      </div>
    </div>
  )
}

export default ReceivablePayableDonut
