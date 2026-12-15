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
  getManageablePermissions,
  getUserPermissionNotice,
  getUserRoleTier,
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

  const orderedPermissions = getManageablePermissions(allPermissions)
  const reportPermissions = orderedPermissions.filter(
    (p) => p.permission_code !== 'sensitive_data' && p.permission_code !== 'export'
  )
  const exportPermission = orderedPermissions.find(
    (p) => p.permission_code === 'export'
  )
  const sensitivePermission = orderedPermissions.find(
    (p) => p.permission_code === 'sensitive_data'
  )
  const reportCodes = reportPermissions.map((p) => p.permission_code)
  const allReportsSelected =
    reportCodes.length > 0 && reportCodes.every((c) => draftCodes.includes(c))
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

  function toggleAllReports() {
    if (saving || reportCodes.length === 0) {
      return
    }
    setConfirmDiscard(false)
    setDraftCodes((current) => {
      if (allReportsSelected) {
        return current.filter((code) => !reportCodes.includes(code))
      }
      const next = new Set(current)
      reportCodes.forEach((code) => next.add(code))
      return Array.from(next)
    })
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

          <div className="um-drawer-section-head um-drawer-section-head--row">
            <div>
              <h3>Report Permissions</h3>
              <p>Choose which Reports this user can open in Tally Finance.</p>
            </div>
            {reportPermissions.length > 0 && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={toggleAllReports}
                disabled={saving}
              >
                {allReportsSelected ? 'Clear All' : 'Select All'}
              </button>
            )}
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

          <div className="um-drawer-perm-list um-drawer-perm-list--compact">
            {reportPermissions.map((permission) => {
              const code = permission.permission_code
              const assigned = draftCodes.includes(code)
              const visual = getPermissionVisual(code)
              const Icon = visual.icon
              const description = visual.shortDesc || permission.description || ''

              return (
                <div
                  key={permission.permission_id || code}
                  className={`um-perm-row um-perm-row--compact${
                    assigned ? ' um-perm-row--active' : ''
                  }`}
                >
                  <div className={`um-perm-icon um-perm-icon--${visual.tone}`} aria-hidden="true">
                    <Icon size={16} />
                  </div>

                  <div className="um-perm-copy">
                    <div className="um-perm-title-row">
                      <strong>{visual.label || permission.permission_name}</strong>
                    </div>
                    <p>{description}</p>
                  </div>

                  <div className="um-perm-toggle-wrap">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={assigned}
                      aria-label={`${visual.label || permission.permission_name} permission`}
                      className={`um-switch ${assigned ? 'um-switch--on' : ''}`}
                      disabled={saving}
                      onClick={() => togglePermission(code)}
                    >
                      <span className="um-switch-thumb" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>

          {exportPermission && (() => {
            const code = exportPermission.permission_code
            const assigned = draftCodes.includes(code)
            const visual = getPermissionVisual(code)
            const Icon = visual.icon
            const description = visual.shortDesc || exportPermission.description || ''

            return (
              <div className="um-drawer-sensitive-wrap">
                <div
                  className={`um-perm-row um-perm-row--compact${
                    assigned ? ' um-perm-row--active' : ''
                  }`}
                >
                  <div className={`um-perm-icon um-perm-icon--${visual.tone}`} aria-hidden="true">
                    <Icon size={16} />
                  </div>

                  <div className="um-perm-copy">
                    <div className="um-perm-title-row">
                      <strong>{visual.label || exportPermission.permission_name}</strong>
                    </div>
                    <p>{description}</p>
                  </div>

                  <div className="um-perm-toggle-wrap">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={assigned}
                      aria-label={`${visual.label || exportPermission.permission_name} permission`}
                      className={`um-switch ${assigned ? 'um-switch--on' : ''}`}
                      disabled={saving}
                      onClick={() => togglePermission(code)}
                    >
                      <span className="um-switch-thumb" />
                    </button>
                  </div>
                </div>
              </div>
            )
          })()}

          {sensitivePermission && (() => {
            const code = sensitivePermission.permission_code
            const includedByAdmin = isAdminTarget
            const assigned = includedByAdmin || draftCodes.includes(code)
            const visual = getPermissionVisual(code)
            const Icon = visual.icon
            const description = includedByAdmin
              ? 'Included automatically with the Admin role for AI Assistant queries.'
              : visual.shortDesc || sensitivePermission.description || ''

            return (
              <div className="um-drawer-sensitive-wrap">
                <div
                  className={[
                    'um-perm-row',
                    'um-perm-row--sensitive',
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
                      <strong>{sensitivePermission.permission_name}</strong>
                      <span className="um-confidential-tag">
                        Reports & AI Clearance
                      </span>
                    </div>
                    <p>{description}</p>
                  </div>

                  <div className="um-perm-toggle-wrap">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={assigned}
                      aria-label={`${sensitivePermission.permission_name} permission`}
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

                {liveNotice && (
                  <div
                    className={`um-inline-alert um-inline-alert--${
                      liveNotice.tone === 'warning' ? 'warning' : 'info'
                    }`}
                    role="status"
                    style={{ marginTop: 10 }}
                  >
                    {liveNotice.tone === 'warning' ? (
                      <AlertTriangle size={16} aria-hidden="true" />
                    ) : (
                      <Info size={16} aria-hidden="true" />
                    )}
                    <div className="um-inline-alert-copy" style={{ flex: 1 }}>
                      <strong>{liveNotice.title}:</strong> {liveNotice.message}
                    </div>
                    {liveNotice.tone === 'warning' && !includedByAdmin && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={saving}
                        onClick={() => togglePermission(code)}
                      >
                        Enable Sensitive Data Access
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })()}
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
