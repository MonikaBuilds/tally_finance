import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Info,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react'

import {
  diffPermissionChanges,
  getUserPermissionNotice,
  getUserRoleTier,
  sortPermissionsForDisplay,
} from '../../utils/permissions'
import {
  getAvatarTone,
  getPermissionVisual,
  getRoleVisual,
} from './permissionVisuals'

function formatDisplayName(username) {
  const clean = String(username || '').trim()
  if (!clean) {
    return 'User'
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1)
}

function PermissionsDrawer({
  user,
  allPermissions,
  saving,
  error,
  onClose,
  onSave,
}) {
  const [draftCodes, setDraftCodes] = useState(() =>
    Array.isArray(user?.permissions) ? [...user.permissions] : []
  )
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const orderedPermissions = sortPermissionsForDisplay(allPermissions)
  const diff = diffPermissionChanges(user?.permissions, draftCodes)

  function handleAttemptClose() {
    if (saving) {
      return
    }
    if (diff.hasChanges && !confirmDiscard) {
      setConfirmDiscard(true)
      return
    }
    onClose()
  }

  useEffect(() => {
    if (!user) {
      return undefined
    }

    function onKeyDown(event) {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault()
        handleAttemptClose()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  if (!user) {
    return null
  }

  const liveNotice = getUserPermissionNotice({ ...user, permissions: draftCodes })
  const avatarTone = getAvatarTone(user.username)
  const roles = Array.isArray(user.roles) ? user.roles : []
  const companies = Array.isArray(user.companies) ? user.companies : []
  const targetTier = getUserRoleTier(user)
  const isAdminTarget = targetTier === 'admin'

  function togglePermission(code) {
    if (saving) {
      return
    }
    setConfirmDiscard(false)
    setDraftCodes((current) =>
      current.includes(code)
        ? current.filter((item) => item !== code)
        : [...current, code]
    )
  }

  async function handleSubmit() {
    if (!diff.hasChanges || saving) {
      return
    }
    await onSave(user, diff)
  }

  return (
    <div
      className="um-drawer-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          handleAttemptClose()
        }
      }}
    >
      <aside
        className="um-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="um-drawer-title"
      >
        <div className="um-drawer-header">
          <div className="um-drawer-heading">
            <span className="um-drawer-heading-icon" aria-hidden="true">
              <ShieldCheck size={18} />
            </span>
            <div>
              <h2 id="um-drawer-title">Manage Permissions</h2>
              <p>Control Tally modules &amp; AI Assistant access</p>
            </div>
          </div>

          <button
            type="button"
            className="um-icon-close"
            onClick={handleAttemptClose}
            disabled={saving}
            aria-label="Close permissions drawer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="um-drawer-body">
          <div className="um-drawer-user-card">
            <div className={`um-avatar um-avatar--lg um-avatar--${avatarTone}`}>
              {(user.username || 'U').trim().charAt(0).toUpperCase()}
            </div>

            <div className="um-drawer-user-meta">
              <div className="um-drawer-user-top">
                <strong>{formatDisplayName(user.username)}</strong>
                <span
                  className={
                    user.is_active
                      ? 'um-status-pill um-status-pill--active'
                      : 'um-status-pill um-status-pill--inactive'
                  }
                >
                  <span className="um-status-dot" aria-hidden="true" />
                  {user.is_active ? 'Active' : 'Inactive'}
                </span>
              </div>

              <div className="um-drawer-user-sub">
                <span>Username: {user.username}</span>
                <span aria-hidden="true">•</span>
                <span className="um-drawer-roles-inline">
                  Role:{' '}
                  {roles.length > 0
                    ? roles.map((r) => getRoleVisual(r).label).join(', ')
                    : 'User'}
                </span>
              </div>

              <div className="um-drawer-user-companies">
                <Building2 size={13} aria-hidden="true" />
                <span>
                  {companies.length > 0
                    ? `Company: ${companies.join(', ')}`
                    : 'No companies assigned'}
                </span>
              </div>
            </div>
          </div>

          {error && (
            <div className="um-inline-alert um-inline-alert--error" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {confirmDiscard && (
            <div className="um-inline-alert um-inline-alert--warning" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <div className="um-inline-alert-copy">
                <strong>Unsaved permission changes.</strong> Save your changes or click
                Cancel again to discard them.
              </div>
            </div>
          )}

          <div className="um-drawer-section-head">
            <h3>Module Permissions</h3>
            <p>Select the Tally modules and AI clearance this user can access.</p>
          </div>

          {liveNotice && (
            <div
              className={`permission-notice permission-notice--${liveNotice.tone}`}
              role="status"
            >
              {liveNotice.tone === 'warning' ? (
                <AlertTriangle size={16} aria-hidden="true" />
              ) : (
                <Info size={16} aria-hidden="true" />
              )}
              <div className="permission-notice-copy">
                <strong>{liveNotice.title}:</strong> <span>{liveNotice.message}</span>
              </div>
            </div>
          )}

          <div className="um-drawer-perm-list">
            {orderedPermissions.map((permission) => {
              const code = permission.permission_code
              const isSensitive = code === 'sensitive_data'
              const includedByAdmin = isAdminTarget && isSensitive
              const assigned = includedByAdmin || draftCodes.includes(code)
              const visual = getPermissionVisual(code)
              const Icon = visual.icon
              const description = includedByAdmin
                ? 'Included automatically with the Admin role for AI Assistant queries.'
                : visual.shortDesc || permission.description || ''

              return (
                <div
                  key={permission.permission_id || code}
                  className={[
                    'um-perm-row',
                    isSensitive ? 'um-perm-row--sensitive' : '',
                    assigned ? 'um-perm-row--active' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <div className={`um-perm-icon um-perm-icon--${visual.tone}`} aria-hidden="true">
                    <Icon size={18} />
                  </div>

                  <div className="um-perm-copy">
                    <div className="um-perm-title-row">
                      <strong>{permission.permission_name}</strong>
                      {isSensitive && (
                        <span className="um-confidential-tag">
                          AI Confidential Lock
                        </span>
                      )}
                    </div>
                    <p>{description}</p>
                  </div>

                  <div className="um-perm-toggle-wrap">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={assigned}
                      aria-label={`${permission.permission_name} permission`}
                      className={`um-switch ${assigned ? 'um-switch--on' : ''}`}
                      disabled={saving || includedByAdmin}
                      onClick={() => togglePermission(code)}
                    >
                      <span className="um-switch-thumb" />
                    </button>
                    <span
                      className={
                        assigned
                          ? 'um-perm-state um-perm-state--on'
                          : 'um-perm-state'
                      }
                    >
                      {includedByAdmin
                        ? 'Included (Admin)'
                        : assigned
                          ? 'Assigned'
                          : 'Not assigned'}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        <div className="um-drawer-footer">
          <div className="um-drawer-footer-hint">
            {diff.hasChanges ? (
              <span className="um-unsaved-badge">
                <CheckCircle2 size={13} aria-hidden="true" />
                {diff.toAssign.length + diff.toRemove.length} pending change(s)
              </span>
            ) : (
              <span>No unsaved changes</span>
            )}
          </div>

          <div className="um-drawer-footer-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleAttemptClose}
              disabled={saving}
            >
              {confirmDiscard ? 'Discard Changes' : 'Cancel'}
            </button>

            <button
              type="button"
              className="btn"
              onClick={handleSubmit}
              disabled={saving || !diff.hasChanges}
            >
              {saving ? (
                <>
                  <Loader2 size={15} className="spin" />
                  Saving...
                </>
              ) : (
                'Save Changes'
              )}
            </button>
          </div>
        </div>
      </aside>
    </div>
  )
}

export default PermissionsDrawer
