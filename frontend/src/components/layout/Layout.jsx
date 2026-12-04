import { useEffect, useState } from 'react'
import { Outlet, Link, useLocation } from 'react-router'
import { AlertTriangle, Building2, Menu, Sparkles } from 'lucide-react'

import Sidebar from './Sidebar'
import BrowserCacheNotice from '../common/BrowserCacheNotice'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { apiGet, getSelectedCompany, setSelectedCompany } from '../../api/client'
import { canOpen, readCurrentUser, requiredPermission } from '../../utils/permissions'

const SIDEBAR_STORAGE_KEY = 'tfi.sidebar.expanded'

// Collapsed is the default; the user's choice is remembered per browser.
function readSidebarExpanded() {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function writeSidebarExpanded(expanded) {
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, String(expanded))
  } catch {
    // Storage can be unavailable (private mode) - the toggle still works.
  }
}

// Real company names assigned to the user; the "*" wildcard is excluded.
function readUserCompanies() {
  try {
    const user = JSON.parse(sessionStorage.getItem('chat_user') || 'null')

    return Array.isArray(user?.companies)
      ? user.companies.filter((company) => company && company !== '*')
      : []
  } catch {
    return []
  }
}

// Keep a previously chosen company if it is still assigned, otherwise
// default to the first one. Stored before any page renders, so the
// first report requests already carry the company.
function initialCompany(companies) {
  const stored = getSelectedCompany()
  const company = companies.includes(stored) ? stored : companies[0] || null

  if (company !== stored) {
    setSelectedCompany(company)
  }

  return company
}

function Layout({ onLogout }) {
  const location = useLocation()
  const onChatPage = location.pathname === '/chatbot'

  const isMobile = useMediaQuery('(max-width: 900px)')
  const [expanded, setExpanded] = useState(readSidebarExpanded)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [assignedCompanies] = useState(readUserCompanies)
  const [company, setCompany] = useState(() => initialCompany(assignedCompanies))
  const [tallyStatus, setTallyStatus] = useState(null)

  const currentUser = readCurrentUser()
  const isWildcardUser =
    Array.isArray(currentUser?.companies) &&
    currentUser.companies.includes('*')

  // For wildcard/admin accounts with no explicit list, fall back to companies
  // currently open in Tally so they can still switch cleanly.
  const companies =
    assignedCompanies.length > 0
      ? assignedCompanies
      : isWildcardUser && Array.isArray(tallyStatus?.open_companies)
        ? tallyStatus.open_companies
        : []

  useEffect(() => {
    let cancelled = false

    async function checkTallyStatus() {
      try {
        const result = await apiGet('/tally/status?include_companies=true')
        if (!cancelled) {
          setTallyStatus(result)
        }
      } catch {
        if (!cancelled) {
          setTallyStatus({ connected: false })
        }
      }
    }

    checkTallyStatus()

    return () => {
      cancelled = true
    }
  }, [company])

  function changeCompany(next) {
    setSelectedCompany(next)
    setCompany(next)
  }

  function toggleSidebar() {
    setExpanded((current) => {
      writeSidebarExpanded(!current)
      return !current
    })
  }

  // The mobile drawer always shows labels, whatever the desktop setting.
  const sidebarState = isMobile || expanded ? 'expanded' : 'collapsed'
  const showUnavailableWarning =
    tallyStatus?.connected === true &&
    Boolean(company) &&
    tallyStatus?.company_open === false

  const openAuthorizedCompanies = Array.isArray(tallyStatus?.open_companies)
    ? tallyStatus.open_companies
    : []

  return (
    <div
      className="app-shell"
      data-sidebar={sidebarState}
      data-mobile-open={isMobile && mobileOpen ? 'true' : 'false'}
    >
      <Sidebar
        collapsed={sidebarState === 'collapsed'}
        isMobile={isMobile}
        onToggle={toggleSidebar}
        onNavigate={() => setMobileOpen(false)}
        onCloseMobile={() => setMobileOpen(false)}
        onLogout={onLogout}
        companies={companies}
        selectedCompany={company}
        onCompanyChange={changeCompany}
      />

      <div
        className="sidebar-backdrop"
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />

      <div className="app-main">
        <header className="topbar">
          <div className="topbar-left">
            {isMobile && (
              <button
                type="button"
                className="sidebar-icon-button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation"
              >
                <Menu size={20} />
              </button>
            )}

            <span className="topbar-title">Tally Finance</span>

            {tallyStatus && (
              <span
                className={`topbar-tally-pill ${
                  tallyStatus.connected
                    ? 'topbar-tally-pill--connected'
                    : 'topbar-tally-pill--disconnected'
                }`}
                title={tallyStatus.message || ''}
              >
                <span className="topbar-tally-dot" aria-hidden="true" />
                {tallyStatus.connected ? 'Connected' : 'Disconnected'}
              </span>
            )}
          </div>

          <div className="topbar-right">
            <div className="topbar-company">
              <Building2 size={15} className="topbar-company-icon" aria-hidden="true" />
              <div className="topbar-company-copy">
                <span className="topbar-company-label">
                  {companies.length > 1 ? 'Company' : 'Current Company'}
                </span>
                {companies.length > 1 ? (
                  <select
                    className="topbar-company-select"
                    value={company || ''}
                    onChange={(event) => changeCompany(event.target.value)}
                    aria-label="Switch company"
                    title={company || 'Select company'}
                  >
                    {!company && (
                      <option value="" disabled>
                        Select company...
                      </option>
                    )}
                    {companies.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                ) : (
                  <strong className="topbar-company-name">
                    {company || (isWildcardUser ? 'All companies' : 'No company')}
                  </strong>
                )}
              </div>
            </div>
          </div>
        </header>

        <main className="app-content">
          <div className="content-inner">
            <BrowserCacheNotice />
            {showUnavailableWarning && (
              <div className="company-unavailable-banner" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <div className="company-unavailable-copy">
                  <strong>Company unavailable in Tally:</strong>{' '}
                  <span>
                    &ldquo;{company}&rdquo; is not currently open in the connected Tally instance.
                    Open it in TallyPrime
                    {openAuthorizedCompanies.length > 0
                      ? ` or switch to an open company (${openAuthorizedCompanies.join(', ')}).`
                      : '.'}
                  </span>
                </div>
              </div>
            )}
            {canOpen(readCurrentUser(), location.pathname) ? (
              /* Remount the page on company change so it refetches. */
              <Outlet key={company || 'default'} context={{ onLogout }} />
            ) : (
              <div className="error-message" role="alert">
                You do not have the{' '}
                <strong>{requiredPermission(location.pathname)}</strong>{' '}
                permission needed for this page. Please contact your
                administrator to request access.
              </div>
            )}
          </div>
        </main>
      </div>

      {!onChatPage && (
        <Link
          to="/chatbot"
          className="chat-fab"
          aria-label="Open AI Assistant"
          title="AI Assistant"
        >
          <Sparkles size={22} />
        </Link>
      )}
    </div>
  )
}

export default Layout
