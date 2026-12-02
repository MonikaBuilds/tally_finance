import { Eye, EyeOff } from 'lucide-react'

import { REVEAL_MS } from '../../hooks/useAutoHide'
import { VISIBLE_DIGITS, maskAmount, placeholderFor } from './masking'

/*
 * Privacy primitives for the dashboard.
 *
 * Figures are partially masked while hidden: every digit is a bullet
 * except the last few ("₹ 32,85,000 Dr" shows as "₹ ••,••,000 Dr").
 *
 * The important rule: while hidden, the real value is NOT in the DOM.
 * The masked text is built from the trailing digits only, so copy/paste,
 * Ctrl+F and the element inspector never see the full figure. The real
 * text is swapped in only for the revealed window.
 *
 * Behind the masked text sits an invisible placeholder of zeros with the
 * same shape as the real value. It reserves the width, so a card never
 * changes size when the figure is hidden or shown, and it holds no real
 * digits.
 */

/**
 * The figure itself: real value when revealed, partial mask when hidden.
 * No button here, so it is safe to place inside a link.
 */
export function SensitiveFigure({
  value,
  masked,
  revealed,
  revealMs = REVEAL_MS,
  visibleDigits = VISIBLE_DIGITS,
  className = '',
  as: Tag = 'span',
}) {
  const isMasked = Boolean(masked) && !revealed

  return (
    <Tag className={`sensitive${isMasked ? ' is-masked' : ''} ${className}`.trim()}>
      {isMasked ? (
        <span className="sensitive-text">
          <span className="sensitive-sizer" aria-hidden="true">{placeholderFor(value)}</span>
          <span className="sensitive-mask" role="img" aria-label="Hidden amount">
            {maskAmount(value, visibleDigits)}
          </span>
        </span>
      ) : (
        <span className="sensitive-text">{value}</span>
      )}
      <span
        className="sensitive-progress"
        aria-hidden="true"
        style={revealed ? { animationDuration: `${revealMs}ms` } : undefined}
      />
    </Tag>
  )
}

/**
 * The eye control. Always a real <button>, always outside any link.
 */
export function RevealButton({ label, revealed, onReveal, onHide, revealMs = REVEAL_MS, className = '' }) {
  return (
    <button
      type="button"
      className={`sensitive-eye${className ? ` ${className}` : ''}`}
      aria-label={
        revealed
          ? `Hide ${label} now`
          : `Reveal ${label} for ${Math.round(revealMs / 1000)} seconds`
      }
      aria-pressed={Boolean(revealed)}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (revealed) onHide()
        else onReveal()
      }}
    >
      {revealed ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
    </button>
  )
}
