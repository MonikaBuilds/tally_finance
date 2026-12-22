import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import {
  formatChangePct,
  formatSignedVariance,
  getChangeTone,
} from '../../utils/comparisonFormat'

export function VarianceBadge({ variance, direction, currency = true }) {
  if (variance === null || variance === undefined) {
    return <span className="cmp-val cmp-val--neutral">—</span>
  }
  const tone = getChangeTone(direction, variance)
  const Icon = tone === 'positive' ? ArrowUpRight : tone === 'negative' ? ArrowDownRight : Minus

  return (
    <span className={`cmp-val cmp-val--${tone}`}>
      <Icon size={13} aria-hidden="true" />
      <span>{formatSignedVariance(variance, { currency })}</span>
    </span>
  )
}

export function ChangePctBadge({ changePct, variance, direction, presence }) {
  if (variance === null || variance === undefined) {
    return <span className="cmp-pct cmp-pct--neutral">—</span>
  }

  if (changePct === null || changePct === undefined) {
    const label = presence === 'current_only' ? 'New' : 'N/A'
    return <span className="cmp-pct cmp-pct--info">{label}</span>
  }

  const tone = getChangeTone(direction, variance)
  return (
    <span className={`cmp-pct cmp-pct--${tone}`}>
      {formatChangePct(changePct)}
    </span>
  )
}
