import { Suspense, lazy, useMemo, useState } from 'react'
import {
  Navigate,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router'
import {
  ArrowLeft,
  ChevronRight,
  Loader2,
  Moon,
  Sun,
} from 'lucide-react'

import PageHeader from '../components/layout/PageHeader'
import ChangePassword from './auth/ChangePassword'
import { getActiveTheme, setTheme } from '../utils/theme'
import {
  getVisibleSettingsNav,
  isUserAdminOrSuperadmin,
  resolveLegacySettingsRedirect,
  resolveSettingsRoute,
} from './settings/settingsNavConfig'

const UserManagement = lazy(() => import('./UserManagement'))

function SettingsRowList({ items, onNavigate, ariaLabel }) {
  return (
    <div className="win-settings-list" role="navigation" aria-label={ariaLabel}>
      {items.map((item) => {
        const Icon = item.icon
        return (
          <button
            key={item.id}
            type="button"
            className="win-settings-row"
            onClick={() => onNavigate(item.path)}
          >
            <span
              className={`win-settings-icon settings-tone--${item.tone || 'blue'}`}
              aria-hidden="true"
            >
              <Icon size={19} strokeWidth={1.85} />
            </span>

            <span className="win-settings-copy">
              <strong className="win-settings-title">{item.label}</strong>
              <span className="win-settings-desc">{item.description}</span>
            </span>

            <ChevronRight
              size={17}
              className="win-settings-chevron"
              aria-hidden="true"
            />
          </button>
        )
      })}
    </div>
  )
}

function Settings({ currentUser, onPasswordChanged }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [theme, setThemeState] = useState(() => getActiveTheme())

  const canManageUsers = isUserAdminOrSuperadmin(currentUser)
  const visibleNav = useMemo(
    () => getVisibleSettingsNav(currentUser),
    [currentUser]
  )

  const legacyRedirect = resolveLegacySettingsRedirect(searchParams, canManageUsers)
  const routeState = useMemo(
    () => resolveSettingsRoute(location.pathname, visibleNav),
    [location.pathname, visibleNav]
  )

  if (legacyRedirect) {
    return <Navigate to={legacyRedirect} replace />
  }

  if (routeState.unauthorized || routeState.unknown) {
    return <Navigate to="/settings" replace />
  }

  function handleThemeChange(nextTheme) {
    const applied = setTheme(nextTheme)
    setThemeState(applied)
  }

  // Level 1: Settings Hub (/settings)
  if (routeState.view === 'hub') {
    return (
      <div className="settings-page settings-hub-page">
        <PageHeader
          title="Settings"
          subtitle="Manage your security, workspace appearance, and organization access"
        />
        <SettingsRowList
          items={visibleNav}
          onNavigate={(path) => navigate(path)}
          ariaLabel="Settings categories"
        />
      </div>
    )
  }

  const { activeParent, activeChild, activeItem } = routeState

  // Level 2: Category Hub (e.g. /settings/user-management)
  if (routeState.view === 'category' && activeParent?.children?.length) {
    return (
      <div className="settings-page settings-hub-page">
        <div className="settings-shell-header">
          <button
            type="button"
            className="btn btn-secondary btn-sm settings-back-btn"
            onClick={() => navigate('/settings')}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Back</span>
          </button>

          <div className="settings-breadcrumbs" aria-label="Breadcrumb">
            <button
              type="button"
              className="settings-crumb-link"
              onClick={() => navigate('/settings')}
            >
              Settings
            </button>
            <ChevronRight size={14} aria-hidden="true" />
            <span className="settings-crumb-current">{activeParent.label}</span>
          </div>
        </div>

        <PageHeader
          title={activeParent.label}
          subtitle={activeParent.description}
        />

        <SettingsRowList
          items={activeParent.children}
          onNavigate={(path) => navigate(path)}
          ariaLabel={`${activeParent.label} sections`}
        />
      </div>
    )
  }

  // Level 3: Leaf Section (/settings/security, /settings/appearance, /settings/user-management/*)
  const activeId = activeItem?.id || 'security'
  const selectedActivityUser =
    activeId === 'activity-logs' ? searchParams.get('user') : null
  const backTarget = selectedActivityUser
    ? activeItem.path
    : activeParent && activeChild
      ? activeParent.path
      : '/settings'

  return (
    <div className="settings-page settings-full-page">
      <div className="settings-topbar-wrap">
        <div className="settings-shell-header">
          <button
            type="button"
            className="btn btn-secondary btn-sm settings-back-btn"
            onClick={() => navigate(backTarget)}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Back</span>
          </button>

          <div className="settings-breadcrumbs" aria-label="Breadcrumb">
            <button
              type="button"
              className="settings-crumb-link"
              onClick={() => navigate('/settings')}
            >
              Settings
            </button>
            {activeParent && (
              <>
                <ChevronRight size={14} aria-hidden="true" />
                {activeChild ? (
                  <button
                    type="button"
                    className="settings-crumb-link"
                    onClick={() => navigate(activeParent.path)}
                  >
                    {activeParent.label}
                  </button>
                ) : (
                  <span className="settings-crumb-current">{activeParent.label}</span>
                )}
              </>
            )}
            {activeChild && (
              <>
                <ChevronRight size={14} aria-hidden="true" />
                {selectedActivityUser ? (
                  <button
                    type="button"
                    className="settings-crumb-link"
                    onClick={() => navigate(activeChild.path)}
                  >
                    {activeChild.label}
                  </button>
                ) : (
                  <span className="settings-crumb-current">{activeChild.label}</span>
                )}
              </>
            )}
            {selectedActivityUser && (
              <>
                <ChevronRight size={14} aria-hidden="true" />
                <span className="settings-crumb-current">
                  @{selectedActivityUser}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      <main className="settings-full-content">
        {activeId === 'security' && (
          <ChangePassword
            currentUser={currentUser}
            onPasswordChanged={onPasswordChanged}
            embedded
          />
        )}

        {activeId === 'appearance' && (
          <section
            className="settings-card settings-card--compact"
            aria-labelledby="appearance-heading"
          >
            <div className="settings-card-header">
              <h2 id="appearance-heading">Workspace Theme</h2>
              <p>Choose how Tally Finance looks on your device.</p>
            </div>

            <div className="settings-theme-grid">
              <button
                type="button"
                className={`settings-theme-card${
                  theme === 'light' ? ' settings-theme-card--active' : ''
                }`}
                onClick={() => handleThemeChange('light')}
                aria-pressed={theme === 'light'}
              >
                <div
                  className="settings-theme-preview settings-theme-preview--light"
                  aria-hidden="true"
                >
                  <span className="settings-theme-bar" />
                  <div className="settings-theme-blocks">
                    <span />
                    <span />
                  </div>
                </div>
                <div className="settings-theme-meta">
                  <span className="settings-theme-title">
                    <Sun size={16} aria-hidden="true" />
                    Light Mode
                  </span>
                  {theme === 'light' && (
                    <span className="settings-theme-badge">Active</span>
                  )}
                </div>
              </button>

              <button
                type="button"
                className={`settings-theme-card${
                  theme === 'dark' ? ' settings-theme-card--active' : ''
                }`}
                onClick={() => handleThemeChange('dark')}
                aria-pressed={theme === 'dark'}
              >
                <div
                  className="settings-theme-preview settings-theme-preview--dark"
                  aria-hidden="true"
                >
                  <span className="settings-theme-bar" />
                  <div className="settings-theme-blocks">
                    <span />
                    <span />
                  </div>
                </div>
                <div className="settings-theme-meta">
                  <span className="settings-theme-title">
                    <Moon size={16} aria-hidden="true" />
                    Dark Mode
                  </span>
                  {theme === 'dark' && (
                    <span className="settings-theme-badge">Active</span>
                  )}
                </div>
              </button>
            </div>
          </section>
        )}

        {(activeId === 'users' ||
          activeId === 'activity-logs' ||
          activeId === 'roles-permissions') &&
          canManageUsers && (
            <Suspense
              fallback={
                <div className="loader" role="status">
                  <Loader2 size={20} className="spin" /> Loading user management…
                </div>
              }
            >
              <UserManagement
                embedded
                hideSubTabNav
                onOpenUsersTab={() => navigate('/settings/user-management/users')}
                controlledSubTab={
                  activeId === 'activity-logs'
                    ? 'activity'
                    : activeId === 'roles-permissions'
                      ? 'permissions'
                      : 'users'
                }
              />
            </Suspense>
          )}
      </main>
    </div>
  )
}

export default Settings
