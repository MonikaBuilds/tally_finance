import { NavLink, useLocation } from 'react-router'

import { canOpen, readCurrentUser } from '../../utils/permissions'
import './exception-reports.css'

const TABS = [
  { to: '/reports/exception-reports/optional-vouchers', label: 'Optional Vouchers' },
  { to: '/reports/exception-reports/cancelled-vouchers', label: 'Cancelled Vouchers' },
  { to: '/reports/exception-reports/postdated-vouchers', label: 'Post-Dated Vouchers' },
  { to: '/reports/exception-reports/negative-ledgers', label: 'Negative Ledgers' },
  { to: '/reports/exception-reports/negative-stock', label: 'Negative Stock' },
  { to: '/reports/exception-reports/overdue-receivables', label: 'Overdue Receivables' },
  { to: '/reports/exception-reports/overdue-payables', label: 'Overdue Payables' },
]

// The same top section switcher Account Books uses. Each tab is its existing
// route, so the URL, Back button and bookmarks all keep working.
function ExceptionReportTabs() {
  const user = readCurrentUser()
  const location = useLocation()
  const visible = TABS.filter((tab) => canOpen(user, tab.to))

  return (
    <div className="ab-tabs exception-tabs" role="tablist" aria-label="Exception Reports sections">
      {visible.map((tab) => {
        const active = location.pathname === tab.to
        return (
          <NavLink
            key={tab.to}
            to={tab.to}
            role="tab"
            aria-selected={active}
            className={`ab-tab${active ? ' is-active' : ''}`}
          >
            {tab.label}
          </NavLink>
        )
      })}
    </div>
  )
}

export default ExceptionReportTabs
