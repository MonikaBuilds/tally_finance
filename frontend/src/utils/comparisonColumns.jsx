import { ChangePctBadge, VarianceBadge } from '../components/common/ComparisonCells'
import { formatComparisonNumber } from './comparisonFormat'

export function buildComparisonColumns({
  currentLabel = 'Current Period',
  previousLabel = 'Previous Period',
  nameLabel = 'Particulars',
  currency = true,
  renderName,
  showPresenceTag = true,
} = {}) {
  return [
    {
      key: 'name',
      label: nameLabel,
      render: (row) => {
        const base = renderName ? renderName(row) : (row.display_name || row.name)
        if (!showPresenceTag || !row.presence || row.presence === 'both') return base
        const tag = row.presence === 'current_only' ? 'Current only' : 'Previous only'
        return (
          <span className="cmp-name-wrap">
            <span>{base}</span>
            <span className={`cmp-presence cmp-presence--${row.presence}`}>{tag}</span>
          </span>
        )
      },
    },
    {
      key: 'current_amount',
      label: (
        <span className="cmp-col-head">
          <span>Current Period</span>
          {currentLabel && <small>{currentLabel}</small>}
        </span>
      ),
      align: 'right',
      render: (row) => {
        const text = formatComparisonNumber(row.current_amount, { currency })
        return row.is_group ? <strong>{text}</strong> : text
      },
    },
    {
      key: 'previous_amount',
      label: (
        <span className="cmp-col-head">
          <span>Previous Period</span>
          {previousLabel && <small>{previousLabel}</small>}
        </span>
      ),
      align: 'right',
      render: (row) => {
        const text = formatComparisonNumber(row.previous_amount, { currency })
        return row.is_group ? <strong>{text}</strong> : text
      },
    },
    {
      key: 'variance',
      label: 'Variance (₹)',
      align: 'right',
      render: (row) => (
        <VarianceBadge variance={row.variance} direction={row.direction} currency={currency} />
      ),
    },
    {
      key: 'change_pct',
      label: 'Change (%)',
      align: 'right',
      render: (row) => (
        <ChangePctBadge
          changePct={row.change_pct}
          variance={row.variance}
          direction={row.direction}
          presence={row.presence}
        />
      ),
    },
  ]
}
