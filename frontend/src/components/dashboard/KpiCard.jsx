import { Link } from 'react-router'
import { ChevronRight } from 'lucide-react'

import { isNumber } from './format'
import { SensitiveFigure } from './SensitiveValue'
import RestrictedState from './RestrictedState'

// One headline figure. `source` is the backend's metric_sources entry:
// it names the Tally report behind the value and, when Tally could not
// provide one, why - which is shown instead of an unexplained blank.
// `delta`, when given, compares with the previous period:
// { text: '▲ 12% vs FY 2024-25', tone: 'up' | 'down' | 'flat' }.
//
// `privacy` carries { hidden }: the dashboard's single Hide details
// switch decides whether the figure is shown. `restricted` is the
// backend's partial-visibility flag: the figure is not permitted for this
// user and is never sent, so a placeholder is shown instead.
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
  restricted = false,
}) {
  const available = isNumber(value) && !restricted

  // A zero profit/loss has no meaning to colour; it reads as neutral.
  const theme = (tone === 'positive' || tone === 'negative') && Number(value) === 0
    ? 'neutral'
    : tone

  const hidden = Boolean(privacy?.hidden)
  const revealed = Boolean(privacy?.revealed)

  let body
  if (restricted) {
    body = <RestrictedState />
  } else if (available) {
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

  const reason = restricted
    ? 'Restricted for your account'
    : !available && !loading
      ? (offline ? 'Tally could not be reached.' : source?.message)
      : null

  const sourceNote = source?.report
    ? `From Tally: ${source.report}${source.label ? ` — ${source.label}` : ''}`
    : undefined

  // A hidden figure must not be readable by a screen reader either.
  if (hidden && !revealed) {
    body = <span className="db-kpi-value" aria-label={`${label} hidden`}>{body}</span>
  }

  // A restricted card is not a link: there is nothing the user may open.
  const linkTo = restricted ? undefined : to

  const content = (
    <>
      <div className="db-kpi-head">
        <span className="db-kpi-icon" aria-hidden="true">
          <Icon size={18} />
        </span>
        <span className="db-kpi-label">{label}</span>
        {linkTo && (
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

  const inner = linkTo ? (
    <Link to={linkTo} className={`db-kpi db-kpi--link db-kpi--${theme}`} title={sourceNote}>
      {content}
    </Link>
  ) : (
    <div className={`db-kpi db-kpi--${theme}`} title={sourceNote}>
      {content}
    </div>
  )

  return inner
}

export default KpiCard
