import { Link } from 'react-router'
import { ChevronRight } from 'lucide-react'

import { isNumber } from './format'
import { RevealButton, SensitiveFigure } from './SensitiveValue'

// One headline figure. `source` is the backend's metric_sources entry:
// it names the Tally report behind the value and, when Tally could not
// provide one, why - which is shown instead of an unexplained blank.
// `delta`, when given, compares with the previous period:
// { text: '▲ 12% vs FY 2024-25', tone: 'up' | 'down' | 'flat' }.
//
// `privacy` carries { hidden, revealed, onReveal, onHide }. The eye
// button sits OUTSIDE the link and on top of it, because a <button>
// nested inside an <a> is invalid HTML and breaks keyboard navigation.
function KpiCard({
  label,
  icon: Icon,
  tone,
  value,
  display,
  hint,
  source,
  to,
  loading,
  offline,
  delta,
  privacy,
}) {
  const available = isNumber(value)

  // A zero profit/loss has no meaning to colour; it reads as neutral.
  const theme = (tone === 'positive' || tone === 'negative') && Number(value) === 0
    ? 'neutral'
    : tone

  const hidden = Boolean(privacy?.hidden)
  const revealed = Boolean(privacy?.revealed)

  let body
  if (available) {
    body = (
      <SensitiveFigure
        value={display}
        masked={hidden}
        revealed={revealed}
        className="db-kpi-value"
      />
    )
  } else if (loading) {
    body = <span className="db-skeleton db-skeleton--value" aria-label="Loading" />
  } else if (source?.status === 'none') {
    // Tally confirmed the period and has no such entries.
    body = <span className="db-kpi-value db-kpi-value--missing">Nil</span>
  } else {
    body = <span className="db-kpi-value db-kpi-value--missing">Unavailable</span>
  }

  const reason = !available && !loading
    ? (offline ? 'Tally could not be reached.' : source?.message)
    : null

  const sourceNote = source?.report
    ? `From Tally: ${source.report}${source.label ? ` — ${source.label}` : ''}`
    : undefined

  // A hidden figure must not be readable by a screen reader either.
  if (hidden && !revealed) {
    body = <span className="db-kpi-value" aria-label={`${label} hidden`}>{body}</span>
  }

  const content = (
    <>
      <div className="db-kpi-head">
        <span className="db-kpi-icon" aria-hidden="true">
          <Icon size={18} />
        </span>
        <span className="db-kpi-label">{label}</span>
        {to && (
          <span className="db-kpi-chevron" aria-hidden="true">
            <ChevronRight size={14} />
          </span>
        )}
      </div>
      {body}
      {available && delta && !(hidden && !revealed) && (
        <span className={`db-delta db-delta--${delta.tone}`}>{delta.text}</span>
      )}
      <span className="db-kpi-hint">{reason || hint}</span>
    </>
  )

  const eye = hidden ? (
    <RevealButton
      label={label}
      revealed={revealed}
      onReveal={privacy.onReveal}
      onHide={privacy.onHide}
      className="db-kpi-eye"
    />
  ) : null

  const inner = to ? (
    <Link to={to} className={`db-kpi db-kpi--link db-kpi--${theme}`} title={sourceNote}>
      {content}
    </Link>
  ) : (
    <div className={`db-kpi db-kpi--${theme}`} title={sourceNote}>
      {content}
    </div>
  )

  if (!eye) return inner

  // The eye overlays the card corner; the card keeps its link behaviour.
  return (
    <div className="db-kpi-shell">
      {inner}
      {eye}
    </div>
  )
}

export default KpiCard
