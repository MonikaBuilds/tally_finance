import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Info,
  Loader2,
  Lock,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'

import {
  PERMISSION_ROLE_PRESETS,
  SENSITIVE_REPORT_PERMISSIONS,
  applyPermissionPreset,
  diffPermissionChanges,
  getManageablePermissions,
  getUserPermissionNotice,
  getUserRoleTier,
  groupReportPermissions,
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
  const [searchQuery, setSearchQuery] = useState('')

  const orderedPermissions = useMemo(
    () => getManageablePermissions(allPermissions),
    [allPermissions]
  )
  const reportPermissions = useMemo(
    () =>
      orderedPermissions.filter(
        (p) => p.permission_code !== 'sensitive_data' && p.permission_code !== 'export'
      ),
    [orderedPermissions]
  )
  const exportPermission = orderedPermissions.find(
    (p) => p.permission_code === 'export'
  )
  const sensitivePermission = orderedPermissions.find(
    (p) => p.permission_code === 'sensitive_data'
  )

  const reportCodes = useMemo(
    () => reportPermissions.map((p) => p.permission_code),
    [reportPermissions]
  )
  const enabledReportCount = useMemo(
    () => reportCodes.filter((c) => draftCodes.includes(c)).length,
    [reportCodes, draftCodes]
  )
  const allReportsSelected =
    reportCodes.length > 0 && enabledReportCount === reportCodes.length

  const diff = useMemo(
    () => diffPermissionChanges(user?.permissions, draftCodes),
    [user?.permissions, draftCodes]
  )

  const handleAttemptClose = useCallback(() => {
    if (saving) {
      return
    }
    if (diff.hasChanges && !confirmDiscard) {
      setConfirmDiscard(true)
      return
    }
    onClose()
  }, [saving, diff.hasChanges, confirmDiscard, onClose])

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
  }, [user, saving, handleAttemptClose])

  const groupedReports = useMemo(() => {
    const groups = groupReportPermissions(reportPermissions)
    const needle = searchQuery.trim().toLowerCase()
    if (!needle) {
      return groups
    }

    return groups
      .map((group) => {
        const groupMatches = group.label.toLowerCase().includes(needle)
        if (groupMatches) {
          return group
        }
        const items = group.items.filter((perm) => {
          const visual = getPermissionVisual(perm.permission_code)
          const hay = [
            visual.label,
            perm.permission_name,
            perm.permission_code,
            visual.shortDesc,
            perm.description,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
          return hay.includes(needle)
        })
        return { ...group, items }
      })
      .filter((group) => group.items.length > 0)
  }, [reportPermissions, searchQuery])

  if (!user) {
    return null
  }

  const liveNotice = getUserPermissionNotice({ ...user, permissions: draftCodes })
  const avatarTone = getAvatarTone(user.username)
  const roles = Array.isArray(user.roles) ? user.roles : []
  const companies = Array.isArray(user.companies) ? user.companies : []
  const targetTier = getUserRoleTier(user)
  const isAdminTarget = targetTier === 'admin'
  const manageableCodeSet = new Set(orderedPermissions.map((p) => p.permission_code))

  const availablePresets = PERMISSION_ROLE_PRESETS.filter((preset) =>
    preset.codes.some((c) => manageableCodeSet.has(c))
  )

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

  function toggleGroup(groupItems) {
    if (saving || groupItems.length === 0) {
      return
    }
    const groupCodes = groupItems.map((p) => p.permission_code)
    const allGroupOn = groupCodes.every((c) => draftCodes.includes(c))
    setConfirmDiscard(false)
    setDraftCodes((current) => {
      if (allGroupOn) {
        return current.filter((code) => !groupCodes.includes(code))
      }
      const next = new Set(current)
      groupCodes.forEach((code) => next.add(code))
      return Array.from(next)
    })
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

  function handleApplyPreset(preset) {
    if (saving) {
      return
    }
    setConfirmDiscard(false)
    setDraftCodes((current) =>
      applyPermissionPreset(preset.codes, orderedPermissions, {
        isAdminTarget,
        currentDraftCodes: current,
      })
    )
  }

  function isPresetActive(preset) {
    const targetCodes = preset.codes.filter(
      (c) => manageableCodeSet.has(c) && !(isAdminTarget && c === 'sensitive_data')
    )
    if (targetCodes.length === 0) {
      return false
    }
    const currentManageable = draftCodes.filter((c) => manageableCodeSet.has(c))
    return (
      currentManageable.length === targetCodes.length &&
      targetCodes.every((c) => currentManageable.includes(c))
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
        className="um-drawer um-drawer--wide"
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
              <p>Control report modules, exports, and confidential clearance</p>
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
                Discard Changes to close.
              </div>
            </div>
          )}

          <div className="um-drawer-section-head um-drawer-section-head--row">
            <div>
              <h3>
                Report Permissions{' '}
                <span className="um-count-pill">
                  {enabledReportCount}/{reportCodes.length}
                </span>
              </h3>
              <p>Choose which Tally reports this user can view.</p>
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

          {availablePresets.length > 0 && (
            <div className="um-presets-bar" role="group" aria-label="Role templates">
              <span className="um-presets-label">
                <Sparkles size={12} aria-hidden="true" />
                Templates:
              </span>
              {availablePresets.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  className={`um-preset-chip${isPresetActive(preset) ? ' is-active' : ''}`}
                  title={preset.description}
                  disabled={saving}
                  onClick={() => handleApplyPreset(preset)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}

          <div className="um-drawer-search">
            <Search size={14} className="um-drawer-search-icon" aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search report permissions (e.g. Account Books, GST, Ledger)..."
              aria-label="Search report permissions"
            />
            {searchQuery && (
              <button
                type="button"
                className="um-drawer-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {groupedReports.length === 0 ? (
            <div className="um-drawer-empty">
              No report permissions match &ldquo;{searchQuery.trim()}&rdquo;.
            </div>
          ) : (
            <div className="um-perm-groups">
              {groupedReports.map((group) => {
                const groupSelectedCount = group.items.filter((p) =>
                  draftCodes.includes(p.permission_code)
                ).length
                const allGroupOn =
                  group.items.length > 0 && groupSelectedCount === group.items.length

                return (
                  <section key={group.key} className="um-perm-group">
                    <div className="um-perm-group-head">
                      <div className="um-perm-group-title">
                        <h4>{group.label}</h4>
                        <span className="um-perm-group-count">
                          {groupSelectedCount}/{group.items.length}
                        </span>
                      </div>
                      {group.items.length > 1 && (
                        <button
                          type="button"
                          className="um-group-toggle-btn"
                          disabled={saving}
                          onClick={() => toggleGroup(group.items)}
                        >
                          {allGroupOn ? 'Clear' : 'Select all'}
                        </button>
                      )}
                    </div>

                    <div className="um-drawer-perm-grid">
                      {group.items.map((permission) => {
                        const code = permission.permission_code
                        const assigned = draftCodes.includes(code)
                        const isConfidential = SENSITIVE_REPORT_PERMISSIONS.has(code)
                        const visual = getPermissionVisual(code)
                        const Icon = visual.icon
                        const description =
                          visual.shortDesc || permission.description || ''

                        return (
                          <div
                            key={permission.permission_id || code}
                            className={`um-perm-row um-perm-row--compact${
                              assigned ? ' um-perm-row--active' : ''
                            }`}
                          >
                            <div
                              className={`um-perm-icon um-perm-icon--${visual.tone}`}
                              aria-hidden="true"
                            >
                              <Icon size={16} />
                            </div>

                            <div className="um-perm-copy">
                              <div className="um-perm-title-row">
                                <strong>{visual.label || permission.permission_name}</strong>
                                {isConfidential && (
                                  <span
                                    className="um-lock-chip"
                                    title="Requires Sensitive Data Access for non-admin users"
                                  >
                                    <Lock size={10} aria-hidden="true" />
                                    Confidential
                                  </span>
                                )}
                              </div>
                              <p>{description}</p>
                            </div>

                            <div className="um-perm-toggle-wrap um-perm-toggle-wrap--inline">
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
                  </section>
                )
              })}
            </div>
          )}

          {(exportPermission || sensitivePermission) && (
            <div className="um-drawer-sensitive-wrap">
              <div className="um-drawer-section-head">
                <h3>Clearance &amp; Downloads</h3>
                <p>Confidential access rules and PDF / Excel download rights.</p>
              </div>

              <div className="um-clearance-stack">
                {sensitivePermission && (() => {
                  const code = sensitivePermission.permission_code
                  const includedByAdmin = isAdminTarget
                  const assigned = includedByAdmin || draftCodes.includes(code)
                  const visual = getPermissionVisual(code)
                  const Icon = visual.icon
                  const description = includedByAdmin
                    ? 'Included automatically with the Admin role for reports and AI Assistant queries.'
                    : visual.shortDesc || sensitivePermission.description || ''

                  return (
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
                            Reports &amp; AI Clearance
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
                  )
                })()}

                {exportPermission && (() => {
                  const code = exportPermission.permission_code
                  const assigned = draftCodes.includes(code)
                  const visual = getPermissionVisual(code)
                  const Icon = visual.icon
                  const description = visual.shortDesc || exportPermission.description || ''

                  return (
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

                      <div className="um-perm-toggle-wrap um-perm-toggle-wrap--inline">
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
                  )
                })()}

                {liveNotice && (
                  <div
                    className={`um-inline-alert um-inline-alert--${
                      liveNotice.tone === 'warning' ? 'warning' : 'info'
                    }`}
                    role="status"
                  >
                    {liveNotice.tone === 'warning' ? (
                      <AlertTriangle size={16} aria-hidden="true" />
                    ) : (
                      <Info size={16} aria-hidden="true" />
                    )}
                    <div className="um-inline-alert-copy" style={{ flex: 1 }}>
                      <strong>{liveNotice.title}:</strong> {liveNotice.message}
                    </div>
                    {liveNotice.tone === 'warning' && !isAdminTarget && sensitivePermission && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={saving}
                        onClick={() => togglePermission(sensitivePermission.permission_code)}
                      >
                        Enable Clearance
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="um-drawer-footer">
          <div className="um-drawer-footer-hint">
            {diff.hasChanges ? (
              <span className="um-unsaved-badge">
                <CheckCircle2 size={13} aria-hidden="true" />
                <span>
                  {diff.toAssign.length > 0 ? `+${diff.toAssign.length} added` : ''}
                  {diff.toAssign.length > 0 && diff.toRemove.length > 0 ? ' · ' : ''}
                  {diff.toRemove.length > 0 ? `-${diff.toRemove.length} removed` : ''}
                </span>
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
