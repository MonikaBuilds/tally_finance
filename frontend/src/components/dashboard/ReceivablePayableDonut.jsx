import { useId, useState } from 'react'

import { formatAmount, isNumber } from './format'
import { SensitiveFigure } from './SensitiveValue'

const SIZE = 148
const STROKE = 20
const RADIUS = (SIZE - STROKE) / 2
const CENTER = SIZE / 2
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

function magnitude(value) {
  return isNumber(value) ? Math.abs(Number(value)) : 0
}

// Two-way comparison rendered as an interactive Pine-Teal & Warm Amber Donut
// with the real Receivable/Payable ratio in the center and clean breakdown rows.
function ReceivablePayableDonut({ receivables, payables, hidden = false, revealed = false }) {
  const [active, setActive] = useState(null)
  const uid = useId().replace(/:/g, '')
  const masked = Boolean(hidden) && !revealed

  const receivable = magnitude(receivables)
  const payable = magnitude(payables)
  const total = receivable + payable
  const net = receivable - payable
  const netIsPositive = net >= 0
  const ratioText = payable > 0
    ? `${(receivable / payable).toFixed(1)}x`
    : receivable > 0 ? '∞' : '0x'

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

  const arcs = segments.map((segment, index) => {
    const previous = segments.slice(0, index)
    const length = (segment.share / 100) * CIRCUMFERENCE
    const offset = previous.reduce(
      (sum, item) => sum + (item.share / 100) * CIRCUMFERENCE,
      0
    )

    return {
      ...segment,
      length,
      offset,
    }
  })

  const ariaLabel = masked
    ? 'Receivable vs payable: values hidden'
    : `Receivable ${formatAmount(receivables)}, payable ${formatAmount(payables)}`

  return (
    <div className="db-rp-modern" onPointerLeave={() => setActive(null)}>
      <div className="db-rp-layout db-rp-layout--donut">
        <div className="db-donut-figure db-rp-donut-figure">
          <svg
            className="db-donut"
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            role="img"
            aria-label={ariaLabel}
          >
            <defs>
              <linearGradient id={`donut-rec-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#135d58" />
                <stop offset="100%" stopColor="#0b4646" />
              </linearGradient>
              <linearGradient id={`donut-pay-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#a7c4ba" />
                <stop offset="100%" stopColor="#6b9689" />
              </linearGradient>
            </defs>
            <circle
              className="db-donut-track"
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
                  className={`db-rp-seg db-rp-seg--${arc.key}${active === arc.key ? ' is-active' : ''}`}
                  cx={CENTER}
                  cy={CENTER}
                  r={RADIUS}
                  fill="none"
                  stroke={arc.key === 'receivable' ? `url(#donut-rec-${uid})` : `url(#donut-pay-${uid})`}
                  strokeWidth={active === arc.key ? STROKE + 4 : STROKE}
                  strokeDasharray={`${Math.max(arc.length - 3, 0)} ${CIRCUMFERENCE}`}
                  strokeDashoffset={-arc.offset}
                  onPointerEnter={() => setActive(arc.key)}
                />
              ))}
            </g>
          </svg>
          <div className="db-donut-center">
            <span>Ratio</span>
            <strong>
              <SensitiveFigure
                value={ratioText}
                masked={hidden}
                revealed={revealed}
              />
            </strong>
          </div>
        </div>

        <div className="db-rp-clean-list">
          <div className="db-rp-clean-row is-header">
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
              className={`db-rp-clean-row${active === seg.key ? ' is-active' : ''}`}
              onPointerEnter={() => setActive(seg.key)}
            >
              <span className="db-rp-row-left">
                <span className={`db-rp-dot db-rp-dot--${seg.key}`} aria-hidden="true" />
                <span className="db-rp-label">{seg.label}</span>
              </span>
              <span className="db-rp-clean-val">
                {!masked && <span className="db-rp-clean-pct">{seg.share.toFixed(1)}%</span>}
                <strong>
                  (<SensitiveFigure
                    value={formatAmount(seg.amount)}
                    masked={hidden}
                    revealed={revealed}
                  />)
                </strong>
              </span>
            </div>
          ))}

          <div className="db-rp-clean-row is-net">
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
