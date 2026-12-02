import { Eye, EyeOff } from 'lucide-react'

/**
 * Master privacy switch for the dashboard header.
 *
 * A real switch for assistive tech (role="switch", aria-checked) that is
 * still a plain button, so Enter and Space work without extra handling.
 */
function HideDetailsSwitch({ hidden, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={hidden}
      className={`db-hide-switch${hidden ? ' is-on' : ''}`}
      onClick={() => onChange(!hidden)}
      title={
        hidden
          ? 'Figures are hidden. Switch off to show them.'
          : 'Figures are visible. Switch on to hide them.'
      }
    >
      <span className="db-hide-switch-track" aria-hidden="true">
        <span className="db-hide-switch-thumb" />
      </span>
      <span className="db-hide-switch-label">
        {hidden ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
        Hide details
      </span>
    </button>
  )
}

export default HideDetailsSwitch
