import { Link } from 'react-router'
import RestrictedState from './RestrictedState'

// Card frame shared by every dashboard table and chart. While loading
// without any earlier data it shows a skeleton; with nothing to show it
// explains why instead of rendering an empty frame. `restricted` hides the
// whole panel body when the user lacks permission for its report.
function Panel({ title, subtitle, icon: Icon, to, linkLabel = 'View report', loading, empty, children, className, action, restricted = false }) {
  let body = children

  if (restricted) {
    body = <RestrictedState label="Restricted" hint="This report is not available for your account." className="db-restricted--panel" />
  } else if (empty) {
    body = loading
      ? (
        <div className="db-panel-skeleton" aria-label="Loading">
          <span className="db-skeleton" />
          <span className="db-skeleton" />
          <span className="db-skeleton" />
        </div>
      )
      : <p className="db-empty">{empty}</p>
  }

  return (
    <section className={`db-panel${className ? ` ${className}` : ''}`}>
      <header className="db-panel-head">
        {Icon && (
          <span className="db-panel-icon" aria-hidden="true">
            <Icon size={16} />
          </span>
        )}
        <div className="db-panel-titles">
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {action}
        {to && !restricted && (
          <Link to={to} className="db-panel-link">
            {linkLabel}
          </Link>
        )}
      </header>
      {body}
    </section>
  )
}

export default Panel
