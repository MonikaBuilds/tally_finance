import { useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router'
import {
  BarChart3,
  Building2,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  X,
} from 'lucide-react'

import { NAV_SECTIONS } from './navConfig'
import { getVisibleNavSections } from '../../utils/permissions'
import { CompanySelect } from '../common/CompanyDropdown'
import SidebarSettingsMenu from './SidebarSettingsMenu'
import LogoutConfirmModal from './LogoutConfirmModal'
import { SidebarReportGroups } from './navigation'


function getCurrentUser() {
  try {
    const storedUser =
      sessionStorage.getItem('chat_user')

    if (!storedUser) {
      return null
    }

    return JSON.parse(storedUser)
  } catch {
    return null
  }
}


function getInitial(username) {
  if (!username) {
    return 'U'
  }

  return username
    .trim()
    .charAt(0)
    .toUpperCase()
}


function formatRole(role) {
  return role
    .split('_')
    .map(
      (part) =>
        part.charAt(0).toUpperCase() +
        part.slice(1)
    )
    .join(' ')
}


function Sidebar({
  collapsed,
  isMobile,
  onToggle,
  onNavigate,
  onCloseMobile,
  onLogout,
  companies = [],
  selectedCompany,
  onCompanyChange,
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const [settingsMenuAnchor, setSettingsMenuAnchor] = useState(null)
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false)
  const settingsMenuOpen = Boolean(settingsMenuAnchor)
  const onSettingsPage =
    location.pathname === '/settings' ||
    location.pathname.startsWith('/settings/')

  const user = getCurrentUser()

  const hasWildcard =
    Array.isArray(user?.companies) &&
    user.companies.includes('*')

  const companyLabel =
    selectedCompany ||
    (hasWildcard
      ? 'All companies'
      : 'No company')

  const canSwitchCompany =
    companies.length > 1 && !collapsed

  const roles = Array.isArray(user?.roles)
    ? user.roles
    : []

  const roleLabel = roles.length
    ? roles.map(formatRole).join(', ')
    : 'Authorized user'

  const visibleSections = getVisibleNavSections(NAV_SECTIONS, user)

  // Tooltips are only needed when labels are hidden.
  const tooltip = (label) =>
    collapsed ? label : undefined

  return (
    <aside
      className="sidebar"
      aria-label="Sidebar"
    >
      <div className="sidebar-brand">
        <div className="sidebar-brand-logo">
          <BarChart3 size={18} />
        </div>

        <div className="sidebar-brand-copy">
          <strong>Tally Finance</strong>
          <span>Financial Intelligence</span>
        </div>

        {isMobile ? (
          <button
            type="button"
            className="sidebar-icon-button sidebar-close"
            onClick={onCloseMobile}
            aria-label="Close navigation"
          >
            <X size={18} />
          </button>
        ) : (
          <button
            type="button"
            className="sidebar-top-toggle"
            onClick={onToggle}
            aria-label={
              collapsed
                ? 'Expand sidebar'
                : 'Collapse sidebar'
            }
            aria-expanded={!collapsed}
            title={
              collapsed
                ? 'Expand sidebar'
                : 'Collapse sidebar'
            }
          >
            {collapsed ? (
              <PanelLeftOpen size={16} />
            ) : (
              <PanelLeftClose size={16} />
            )}
          </button>
        )}
      </div>

      <div
        className="sidebar-company"
        data-tooltip={tooltip(companyLabel)}
      >
        <Building2 size={16} />

        <div className="sidebar-company-copy">
          <span>Company</span>

          {canSwitchCompany ? (
            <CompanySelect
              options={companies}
              value={selectedCompany || ''}
              onChange={(next) => onCompanyChange?.(next)}
              ariaLabel="Select company"
              variant="sidebar"
            />
          ) : (
            <strong title={companyLabel}>
              {companyLabel}
            </strong>
          )}
        </div>
      </div>

      <nav
        className="sidebar-nav"
        aria-label="Main navigation"
      >
        {visibleSections.map((section) => (
          <div
            className="sidebar-section"
            key={section.label}
          >
            <span className="sidebar-section-label">
              {section.label}
            </span>

            {section.label === 'Reports' ? (
              <SidebarReportGroups
                links={section.links}
                collapsed={collapsed}
                onNavigate={onNavigate}
                tooltip={tooltip}
              />
            ) : (
              section.links.map((link) => {
                const Icon = link.icon

                return (
                  <NavLink
                    key={link.to}
                    to={link.to}
                    end={link.end}
                    onClick={onNavigate}
                    aria-label={
                      collapsed
                        ? link.label
                        : undefined
                    }
                    data-tooltip={tooltip(
                      link.label
                    )}
                    className={({
                      isActive,
                    }) =>
                      isActive
                        ? 'sidebar-link sidebar-link--active'
                        : 'sidebar-link'
                    }
                  >
                    <Icon
                      size={18}
                      strokeWidth={1.9}
                    />

                    <span className="sidebar-link-label">
                      {link.label}
                    </span>
                  </NavLink>
                )
              })
            )}
          </div>
        ))}
      </nav>

      <div className="sidebar-footer">
        <div className="sidebar-user-row">
          <div
            className="sidebar-user"
            data-tooltip={tooltip(
              user?.username || 'User'
            )}
          >
            <div className="sidebar-avatar">
              {getInitial(user?.username)}
            </div>

            <div className="sidebar-user-info">
              <strong title={user?.username}>
                {user?.username || 'User'}
              </strong>

              <span>{roleLabel}</span>
            </div>
          </div>

          {!collapsed && (
            <button
              type="button"
              className={`sidebar-settings-trigger${settingsMenuOpen ? ' is-open' : ''}${onSettingsPage ? ' is-active' : ''}`}
              onClick={(event) =>
                setSettingsMenuAnchor((prev) =>
                  prev ? null : event.currentTarget
                )
              }
              aria-haspopup="menu"
              aria-expanded={settingsMenuOpen}
              aria-label="Open settings menu"
              title="Settings"
            >
              <Settings size={17} strokeWidth={1.9} />
            </button>
          )}
        </div>

        {collapsed && (
          <button
            type="button"
            className={`sidebar-toggle sidebar-settings-collapsed${settingsMenuOpen ? ' is-open' : ''}${onSettingsPage ? ' is-active' : ''}`}
            onClick={(event) =>
              setSettingsMenuAnchor((prev) =>
                prev ? null : event.currentTarget
              )
            }
            aria-haspopup="menu"
            aria-expanded={settingsMenuOpen}
            aria-label="Open settings menu"
            data-tooltip="Settings"
          >
            <Settings size={18} strokeWidth={1.9} />
          </button>
        )}
      </div>

      <SidebarSettingsMenu
        anchorEl={settingsMenuAnchor}
        open={settingsMenuOpen}
        onClose={() => setSettingsMenuAnchor(null)}
        onNavigate={(path) => {
          onCloseMobile?.()
          navigate(path)
        }}
        onRequestLogout={() => setLogoutConfirmOpen(true)}
      />

      <LogoutConfirmModal
        open={logoutConfirmOpen}
        onCancel={() => setLogoutConfirmOpen(false)}
        onConfirm={async () => {
          setLogoutConfirmOpen(false)
          await onLogout?.()
        }}
      />
    </aside>
  )
}


export default Sidebar