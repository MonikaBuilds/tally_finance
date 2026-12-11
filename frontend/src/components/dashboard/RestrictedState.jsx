import { Lock } from 'lucide-react'

// Placeholder shown where a figure/table exists but the signed-in user
// does not hold the permission for it. The value is already absent from
// the API response, so this is purely the visual state.
function RestrictedState({ label = 'Restricted', hint, className = '' }) {
  return (
    <span className={`db-restricted${className ? ` ${className}` : ''}`} role="note">
      <Lock size={14} aria-hidden="true" />
      <span className="db-restricted-label">{label}</span>
      {hint && <span className="db-restricted-hint">{hint}</span>}
    </span>
  )
}

export default RestrictedState
