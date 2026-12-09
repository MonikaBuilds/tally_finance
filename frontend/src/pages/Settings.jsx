import { Suspense, lazy, useState } from 'react'
import { useSearchParams } from 'react-router'
import { KeyRound, Loader2, Moon, Sun, Users } from 'lucide-react'

import PageHeader from '../components/layout/PageHeader'
import ChangePassword from './auth/ChangePassword'
import { getActiveTheme, setTheme } from '../utils/theme'

const UserManagement = lazy(() => import('./UserManagement'))

function Settings({ currentUser, onPasswordChanged }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [theme, setThemeState] = useState(() => getActiveTheme())

  const roles = Array.isArray(currentUser?.roles) ? currentUser.roles : []
  const canManageUsers =
    roles.includes('superadmin') || roles.includes('admin')

  const requestedTab = searchParams.get('tab') || 'security'
  const activeTab =
    requestedTab === 'users' && !canManageUsers
      ? 'security'
      : ['security', 'appearance', 'users'].includes(requestedTab)
        ? requestedTab
        : 'security'

  function selectTab(nextTab) {
    setSearchParams({ tab: nextTab }, { replace: true })
  }

  function handleThemeChange(nextTheme) {
    const applied = setTheme(nextTheme)
    setThemeState(applied)
  }

  return (
    <div className="settings-page">
      <PageHeader
        title="Settings"
        subtitle="Manage your password, workspace appearance, and user access"
      />

      <div className="settings-tabs" role="tablist" aria-label="Settings sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'security'}
          className={`settings-tab${activeTab === 'security' ? ' settings-tab--active' : ''}`}
          onClick={() => selectTab('security')}
        >
          <KeyRound size={15} aria-hidden="true" />
          <span>Password &amp; Security</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'appearance'}
          className={`settings-tab${activeTab === 'appearance' ? ' settings-tab--active' : ''}`}
          onClick={() => selectTab('appearance')}
        >
          {theme === 'dark' ? (
            <Moon size={15} aria-hidden="true" />
          ) : (
            <Sun size={15} aria-hidden="true" />
          )}
          <span>Appearance</span>
        </button>

        {canManageUsers && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'users'}
            className={`settings-tab${activeTab === 'users' ? ' settings-tab--active' : ''}`}
            onClick={() => selectTab('users')}
          >
            <Users size={15} aria-hidden="true" />
            <span>User Management</span>
          </button>
        )}
      </div>

      <div className="settings-panel" role="tabpanel">
        {activeTab === 'security' && (
          <ChangePassword
            currentUser={currentUser}
            onPasswordChanged={onPasswordChanged}
            embedded
          />
        )}

        {activeTab === 'appearance' && (
          <section className="settings-card" aria-labelledby="appearance-heading">
            <div className="settings-card-header">
              <h2 id="appearance-heading">Appearance</h2>
              <p>Choose how Tally Finance looks on your device.</p>
            </div>

            <div className="settings-theme-grid">
              <button
                type="button"
                className={`settings-theme-card${theme === 'light' ? ' settings-theme-card--active' : ''}`}
                onClick={() => handleThemeChange('light')}
                aria-pressed={theme === 'light'}
              >
                <div className="settings-theme-preview settings-theme-preview--light" aria-hidden="true">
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
                className={`settings-theme-card${theme === 'dark' ? ' settings-theme-card--active' : ''}`}
                onClick={() => handleThemeChange('dark')}
                aria-pressed={theme === 'dark'}
              >
                <div className="settings-theme-preview settings-theme-preview--dark" aria-hidden="true">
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

        {activeTab === 'users' && canManageUsers && (
          <Suspense
            fallback={
              <div className="loader" role="status">
                <Loader2 size={20} className="spin" /> Loading user management…
              </div>
            }
          >
            <UserManagement />
          </Suspense>
        )}
      </div>
    </div>
  )
}

export default Settings
