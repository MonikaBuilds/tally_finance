import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  Crown,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react'

import { CompanyMultiSelect } from '../common/CompanyDropdown'
import {
  PASSWORD_MAX_LENGTH,
  validatePassword,
  validateUsername,
} from '../../pages/auth/passwordValidation'
import {
  getUserPermissionNotice,
  getUserRoleTier,
  sortPermissionsForDisplay,
} from '../../utils/permissions'
import {
  getAvatarTone,
  getPermissionVisual,
  getRoleVisual,
} from './permissionVisuals'

export function CreateUserModal({
  open,
  availableCompanies,
  allowedRoles,
  saving,
  error,
  onClearError,
  onClose,
  onCreate,
}) {
  const [form, setForm] = useState(() => ({
    username: '',
    password: '',
    confirmPassword: '',
    companies: availableCompanies.length === 1 ? [availableCompanies[0]] : [],
    role_name: allowedRoles.length === 1 ? allowedRoles[0].role_name : '',
  }))
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [validationError, setValidationError] = useState(null)
  const [fieldErrors, setFieldErrors] = useState({})

  useEffect(() => {
    if (!open) {
      return undefined
    }
    function onKeyDown(event) {
      if (event.key === 'Escape' && !saving) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, saving, onClose])

  if (!open) {
    return null
  }

  async function handleSubmit(event) {
    event.preventDefault()
    const cleanUsername = form.username.trim()
    const nextFieldErrors = {}

    const usernameErr = validateUsername(cleanUsername)
    if (usernameErr) {
      nextFieldErrors.username = usernameErr
    }
    const passwordErr = validatePassword(form.password, {
      username: cleanUsername,
    })
    if (passwordErr) {
      nextFieldErrors.password = passwordErr
    }
    if (!form.confirmPassword) {
      nextFieldErrors.confirmPassword = 'Please confirm the password.'
    } else if (form.password !== form.confirmPassword) {
      nextFieldErrors.confirmPassword = 'Passwords do not match.'
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors)
      setValidationError(null)
      return
    }
    if (form.companies.length === 0) {
      setValidationError('Please assign at least one company.')
      return
    }
    if (!form.role_name) {
      setValidationError('Please select a role.')
      return
    }

    setFieldErrors({})
    setValidationError(null)
    await onCreate({
      username: cleanUsername,
      password: form.password,
      companies: form.companies,
      role_name: form.role_name,
    })
  }

  const displayError = validationError || error

  return (
    <div
      className="um-modal-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) {
          onClose()
        }
      }}
    >
      <div
        className="um-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-user-modal-title"
      >
        <div className="um-modal-header">
          <div className="um-drawer-heading">
            <span className="um-drawer-heading-icon" aria-hidden="true">
              <UserPlus size={18} />
            </span>
            <div>
              <h2 id="create-user-modal-title">Create New User</h2>
              <p>New users can sign in immediately with these credentials.</p>
            </div>
          </div>

          <button
            type="button"
            className="um-icon-close"
            onClick={onClose}
            disabled={saving}
            aria-label="Close create user dialog"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="um-modal-body">
            {displayError && (
              <div className="um-inline-alert um-inline-alert--error" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>{displayError}</span>
              </div>
            )}

            <div className="um-modal-fields">
              <div className="form-field">
                <label htmlFor="modal-username">Username</label>
                <input
                  id="modal-username"
                  type="text"
                  value={form.username}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, username: e.target.value }))
                    setFieldErrors((prev) => ({ ...prev, username: '' }))
                    setValidationError(null)
                    onClearError?.()
                  }}
                  onBlur={() => {
                    if (form.username.trim()) {
                      const err = validateUsername(form.username)
                      if (err) {
                        setFieldErrors((prev) => ({ ...prev, username: err }))
                      }
                    }
                  }}
                  placeholder="e.g. mansi"
                  required
                  disabled={saving}
                  autoFocus
                />
                {fieldErrors.username && (
                  <p className="auth-field-error" role="alert">
                    {fieldErrors.username}
                  </p>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="modal-password">Password</label>
                <div className="um-password-wrap">
                  <input
                    id="modal-password"
                    type={showPassword ? 'text' : 'password'}
                    value={form.password}
                    onChange={(e) => {
                      setForm((prev) => ({ ...prev, password: e.target.value }))
                      setFieldErrors((prev) => ({ ...prev, password: '' }))
                      setValidationError(null)
                      onClearError?.()
                    }}
                    onBlur={() => {
                      if (form.password) {
                        const err = validatePassword(form.password, {
                          username: form.username,
                        })
                        if (err) {
                          setFieldErrors((prev) => ({ ...prev, password: err }))
                        }
                      }
                    }}
                    placeholder="Enter password"
                    required
                    minLength={8}
                    maxLength={PASSWORD_MAX_LENGTH}
                    autoComplete="new-password"
                    disabled={saving}
                  />
                  <button
                    type="button"
                    className="um-password-toggle"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p className="auth-field-error" role="alert">
                    {fieldErrors.password}
                  </p>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="modal-confirm-password">Confirm Password</label>
                <div className="um-password-wrap">
                  <input
                    id="modal-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={form.confirmPassword}
                    onChange={(e) => {
                      setForm((prev) => ({
                        ...prev,
                        confirmPassword: e.target.value,
                      }))
                      setFieldErrors((prev) => ({ ...prev, confirmPassword: '' }))
                      setValidationError(null)
                      onClearError?.()
                    }}
                    onBlur={() => {
                      if (
                        form.confirmPassword &&
                        form.confirmPassword !== form.password
                      ) {
                        setFieldErrors((prev) => ({
                          ...prev,
                          confirmPassword: 'Passwords do not match.',
                        }))
                      }
                    }}
                    placeholder="Confirm password"
                    required
                    minLength={8}
                    maxLength={PASSWORD_MAX_LENGTH}
                    autoComplete="new-password"
                    disabled={saving}
                  />
                  <button
                    type="button"
                    className="um-password-toggle"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={
                      showConfirmPassword
                        ? 'Hide confirm password'
                        : 'Show confirm password'
                    }
                  >
                    {showConfirmPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                {fieldErrors.confirmPassword && (
                  <p className="auth-field-error" role="alert">
                    {fieldErrors.confirmPassword}
                  </p>
                )}
              </div>

              <div className="form-field">
                <label>Company</label>
                <CompanyMultiSelect
                  options={availableCompanies}
                  selected={form.companies}
                  onChange={(next) =>
                    setForm((prev) => ({ ...prev, companies: next }))
                  }
                  disabled={saving}
                  placeholder="Select companies..."
                  ariaLabel="Assign companies to new user"
                />
              </div>

              <div className="form-field">
                <label htmlFor="modal-role">Role</label>
                <select
                  id="modal-role"
                  value={form.role_name}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, role_name: e.target.value }))
                  }
                  required
                  disabled={saving}
                >
                  <option value="">Select a role</option>
                  {allowedRoles.map((role) => (
                    <option key={role.role_id} value={role.role_name}>
                      {getRoleVisual(role.role_name).label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="um-modal-footer">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="btn" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 size={15} className="spin" />
                  Creating...
                </>
              ) : (
                <>
                  <UserPlus size={15} />
                  Create User
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export function EditUserDrawer({
  user,
  availableCompanies,
  allowedRoles,
  saving,
  error,
  onClose,
  onSave,
}) {
  const [companies, setCompanies] = useState(() =>
    Array.isArray(user?.companies) ? [...user.companies] : []
  )
  const [roleName, setRoleName] = useState(() =>
    Array.isArray(user?.roles) && user.roles[0] ? user.roles[0] : 'user'
  )
  const [validationError, setValidationError] = useState(null)

  useEffect(() => {
    if (!user) {
      return undefined
    }
    function onKeyDown(event) {
      if (event.key === 'Escape' && !saving) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [user, saving, onClose])

  if (!user) {
    return null
  }

  const isSuperadminAccount = getUserRoleTier(user) === 'superadmin'
  const avatarTone = getAvatarTone(user.username)
  const roleVisual = getRoleVisual(roleName)

  async function handleSubmit(event) {
    event.preventDefault()

    if (!isSuperadminAccount && companies.length === 0) {
      setValidationError('Please keep at least one company assigned.')
      return
    }

    setValidationError(null)
    await onSave(user, { companies, roleName })
  }

  const displayError = validationError || error

  return (
    <div
      className="um-drawer-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) {
          onClose()
        }
      }}
    >
      <aside
        className="um-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-user-drawer-title"
      >
        <div className="um-drawer-header">
          <div className="um-drawer-heading">
            <span className="um-drawer-heading-icon" aria-hidden="true">
              <Pencil size={18} />
            </span>
            <div>
              <h2 id="edit-user-drawer-title">Edit User</h2>
              <p>Update role and company access</p>
            </div>
          </div>

          <button
            type="button"
            className="um-icon-close"
            onClick={onClose}
            disabled={saving}
            aria-label="Close edit user drawer"
          >
            <X size={18} />
          </button>
        </div>

        <form className="um-drawer-form" onSubmit={handleSubmit}>
          <div className="um-drawer-body">
            <div className="um-drawer-user-card">
              <div className={`um-avatar um-avatar--lg um-avatar--${avatarTone}`}>
                {(user.username || 'U').trim().charAt(0).toUpperCase()}
              </div>
              <div className="um-drawer-user-meta">
                <div className="um-drawer-user-top">
                  <strong>{user.username}</strong>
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
                  <span>Current Role: {roleVisual.label}</span>
                </div>
              </div>
            </div>

            {displayError && (
              <div className="um-inline-alert um-inline-alert--error" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>{displayError}</span>
              </div>
            )}

            <div className="um-modal-fields">
              <div className="form-field">
                <label htmlFor="edit-user-username">Username</label>
                <input
                  id="edit-user-username"
                  type="text"
                  value={user.username}
                  disabled
                  readOnly
                />
              </div>

              {!isSuperadminAccount && (
                <div className="form-field">
                  <label>Companies</label>
                  <CompanyMultiSelect
                    options={availableCompanies}
                    selected={companies}
                    onChange={setCompanies}
                    disabled={saving}
                    placeholder="Select companies..."
                    ariaLabel={`Companies for ${user.username}`}
                  />
                  <p className="form-hint">
                    Users can only access Tally data for their assigned companies.
                  </p>
                </div>
              )}

              <div className="form-field">
                <label htmlFor="edit-user-role">Role</label>
                <select
                  id="edit-user-role"
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  disabled={saving || isSuperadminAccount || allowedRoles.length === 0}
                >
                  {isSuperadminAccount ? (
                    <option value="superadmin">Superadmin</option>
                  ) : (
                    allowedRoles.map((role) => (
                      <option key={role.role_id} value={role.role_name}>
                        {getRoleVisual(role.role_name).label}
                      </option>
                    ))
                  )}
                </select>
                {isSuperadminAccount && (
                  <p className="form-hint">
                    Superadmin accounts cannot be downgraded.
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="um-drawer-footer">
            <span className="um-drawer-footer-hint">
              Changes apply immediately on save
            </span>
            <div className="um-drawer-footer-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onClose}
                disabled={saving}
              >
                Cancel
              </button>
              <button type="submit" className="btn" disabled={saving}>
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
        </form>
      </aside>
    </div>
  )
}

export function ViewUserDrawer({
  user,
  allPermissions,
  canManagePermissions = false,
  onClose,
  onOpenPermissions,
}) {
  useEffect(() => {
    if (!user) {
      return undefined
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [user, onClose])

  if (!user) {
    return null
  }

  const orderedPermissions = sortPermissionsForDisplay(allPermissions)
  const modulePermissions = orderedPermissions.filter(
    (p) => p.permission_code !== 'sensitive_data'
  )
  const sensitivePerm = orderedPermissions.find(
    (p) => p.permission_code === 'sensitive_data'
  )

  const avatarTone = getAvatarTone(user.username)
  const targetTier = getUserRoleTier(user)
  const isSuperadminTarget = targetTier === 'superadmin'
  const isAdminTarget = targetTier === 'admin'
  const roleVisual = getRoleVisual(targetTier)
  const RoleIcon = roleVisual.icon
  const companies = Array.isArray(user.companies)
    ? user.companies.filter((c) => c && c !== '*')
    : []
  const assigned = Array.isArray(user.permissions) ? user.permissions : []
  const hasSensitive =
    isSuperadminTarget || isAdminTarget || assigned.includes('sensitive_data')
  const permissionNotice = getUserPermissionNotice(user)

  return (
    <div
      className="um-drawer-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <aside
        className="um-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="view-user-drawer-title"
      >
        <div className="um-drawer-header">
          <div className="um-drawer-heading">
            <div className={`um-avatar um-avatar--${avatarTone}`}>
              {(user.username || 'U').trim().charAt(0).toUpperCase()}
            </div>
            <div>
              <h2 id="view-user-drawer-title">{user.username}</h2>
              <p>Read-only account &amp; permission summary</p>
            </div>
          </div>

          <button
            type="button"
            className="um-icon-close"
            onClick={onClose}
            aria-label="Close user details drawer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="um-drawer-body">
          <div className="um-view-grid">
            <div className="um-view-item">
              <span>Username</span>
              <strong className="um-view-value">@{user.username}</strong>
            </div>

            <div className="um-view-item">
              <span>Account Status</span>
              <span
                className={
                  isSuperadminTarget || user.is_active
                    ? 'um-status-pill um-status-pill--active'
                    : 'um-status-pill um-status-pill--inactive'
                }
              >
                {isSuperadminTarget ? (
                  <Lock size={11} aria-hidden="true" />
                ) : (
                  <span className="um-status-dot" aria-hidden="true" />
                )}
                {isSuperadminTarget
                  ? 'Always Active'
                  : user.is_active
                    ? 'Active'
                    : 'Inactive'}
              </span>
            </div>

            <div className="um-view-item">
              <span>Role</span>
              <div className="um-badges-inline">
                <span className={`um-badge um-badge--${roleVisual.tone}`}>
                  <RoleIcon size={12} aria-hidden="true" />
                  {roleVisual.label}
                </span>
              </div>
            </div>

            <div className="um-view-item">
              <span>Sensitive Data Access</span>
              <span
                className={
                  hasSensitive
                    ? 'um-badge um-badge--amber'
                    : 'um-badge um-badge--muted'
                }
              >
                <Lock size={11} aria-hidden="true" />
                {isSuperadminTarget
                  ? 'Full System Access'
                  : isAdminTarget
                    ? 'Included by role'
                    : hasSensitive
                      ? 'Assigned'
                      : 'Not assigned'}
              </span>
            </div>

            <div className="um-view-item um-view-item--full">
              <span>Assigned Companies</span>
              <div className="um-badges-inline">
                {isSuperadminTarget && companies.length === 0 ? (
                  <span className="um-badge um-badge--slate">
                    <Building2 size={12} aria-hidden="true" />
                    All Companies
                  </span>
                ) : companies.length > 0 ? (
                  companies.map((c) => (
                    <span key={c} className="um-badge um-badge--slate">
                      <Building2 size={12} aria-hidden="true" />
                      {c}
                    </span>
                  ))
                ) : (
                  <span className="um-muted-text">No companies assigned</span>
                )}
              </div>
            </div>

            {(user.created_at || user.updated_at) && (
              <div className="um-view-item um-view-item--full">
                <span>Account Activity</span>
                <span className="um-muted-text">
                  {user.created_at ? `Created: ${user.created_at}` : ''}
                  {user.created_at && user.updated_at ? ' • ' : ''}
                  {user.updated_at ? `Updated: ${user.updated_at}` : ''}
                </span>
              </div>
            )}
          </div>

          <div className="um-drawer-section-head">
            <h3>Module Permissions</h3>
            <p>Access granted across Tally reporting and AI Assistant modules.</p>
          </div>

          {permissionNotice?.tone === 'warning' && (
            <div className="permission-notice permission-notice--warning" role="status">
              <AlertTriangle size={16} aria-hidden="true" />
              <div className="permission-notice-copy">
                <strong>{permissionNotice.title}:</strong>{' '}
                <span>{permissionNotice.message}</span>
              </div>
            </div>
          )}

          {isSuperadminTarget ? (
            <div className="um-superadmin-banner">
              <Crown size={18} aria-hidden="true" />
              <div>
                <strong>Full System Access</strong>
                <p>
                  Superadmin has unrestricted access to all Tally modules,
                  confidential AI Assistant queries, and organization settings.
                  Permissions cannot be restricted and this account stays active.
                </p>
              </div>
            </div>
          ) : (
            <div className="um-drawer-perm-list">
              {modulePermissions.map((perm) => {
                const hasIt = assigned.includes(perm.permission_code)
                const visual = getPermissionVisual(perm.permission_code)
                const PermIcon = visual.icon

                return (
                  <div
                    key={perm.permission_code}
                    className={`um-perm-row ${hasIt ? 'um-perm-row--active' : ''}`}
                  >
                    <div
                      className={`um-perm-icon um-perm-icon--${visual.tone}`}
                      aria-hidden="true"
                    >
                      <PermIcon size={17} />
                    </div>
                    <div className="um-perm-copy">
                      <strong>{perm.permission_name}</strong>
                      <p>{visual.shortDesc || perm.description || ''}</p>
                    </div>
                    <span
                      className={
                        hasIt
                          ? 'um-badge um-badge--emerald'
                          : 'um-badge um-badge--muted'
                      }
                    >
                      {hasIt ? 'Assigned' : 'Not assigned'}
                    </span>
                  </div>
                )
              })}

              {sensitivePerm && (
                <div className="um-perm-row um-perm-row--sensitive">
                  <div className="um-perm-icon um-perm-icon--amber" aria-hidden="true">
                    <Lock size={17} />
                  </div>
                  <div className="um-perm-copy">
                    <div className="um-perm-title-row">
                      <strong>{sensitivePerm.permission_name}</strong>
                      <span className="um-confidential-tag">
                        AI Confidential Lock
                      </span>
                    </div>
                    <p>
                      {isAdminTarget
                        ? 'Included automatically by Admin role for confidential AI queries.'
                        : getPermissionVisual('sensitive_data').shortDesc}
                    </p>
                  </div>
                  <span
                    className={
                      hasSensitive
                        ? 'um-badge um-badge--amber'
                        : 'um-badge um-badge--muted'
                    }
                  >
                    {isAdminTarget
                      ? 'Included by role'
                      : hasSensitive
                        ? 'Assigned'
                        : 'Not assigned'}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="um-drawer-footer">
          <span className="um-drawer-footer-hint">Read-only overview</span>
          <div className="um-drawer-footer-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Close
            </button>
            {canManagePermissions && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  onClose()
                  onOpenPermissions(user)
                }}
              >
                <ShieldCheck size={15} />
                Manage Permissions
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  )
}

export function ResetPasswordModal({
  user,
  saving,
  error,
  onClearError,
  onClose,
  onReset,
}) {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})

  useEffect(() => {
    if (!user) {
      return undefined
    }
    function onKeyDown(event) {
      if (event.key === 'Escape' && !saving) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [user, saving, onClose])

  if (!user) {
    return null
  }

  async function handleSubmit(event) {
    event.preventDefault()
    const nextErrors = {}

    const passwordErr = validatePassword(password, {
      username: user.username,
    })
    if (passwordErr) {
      nextErrors.password = passwordErr
    }
    if (!confirmPassword) {
      nextErrors.confirmPassword = 'Please confirm the new password.'
    } else if (password !== confirmPassword) {
      nextErrors.confirmPassword = 'Passwords do not match.'
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      return
    }

    setFieldErrors({})
    await onReset(user, password)
  }

  return (
    <div
      className="um-modal-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) {
          onClose()
        }
      }}
    >
      <div
        className="um-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reset-password-modal-title"
      >
        <div className="um-modal-header">
          <div className="um-drawer-heading">
            <span className="um-drawer-heading-icon" aria-hidden="true">
              <KeyRound size={18} />
            </span>
            <div>
              <h2 id="reset-password-modal-title">Reset Password</h2>
              <p>Update login password for @{user.username}.</p>
            </div>
          </div>

          <button
            type="button"
            className="um-icon-close"
            onClick={onClose}
            disabled={saving}
            aria-label="Close reset password dialog"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <div className="um-modal-body">
            {error && (
              <div className="um-inline-alert um-inline-alert--error" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div className="um-modal-fields">
              <div className="form-field">
                <label htmlFor="reset-new-password">New Password</label>
                <div className="um-password-wrap">
                  <input
                    id="reset-new-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      setFieldErrors((prev) => ({ ...prev, password: '' }))
                      onClearError?.()
                    }}
                    onBlur={() => {
                      if (password) {
                        const err = validatePassword(password, {
                          username: user.username,
                        })
                        if (err) {
                          setFieldErrors((prev) => ({ ...prev, password: err }))
                        }
                      }
                    }}
                    placeholder="Enter new password"
                    required
                    minLength={8}
                    maxLength={PASSWORD_MAX_LENGTH}
                    autoComplete="new-password"
                    autoFocus
                    disabled={saving}
                  />
                  <button
                    type="button"
                    className="um-password-toggle"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p className="auth-field-error" role="alert">
                    {fieldErrors.password}
                  </p>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="reset-confirm-password">Confirm Password</label>
                <div className="um-password-wrap">
                  <input
                    id="reset-confirm-password"
                    type={showConfirm ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value)
                      setFieldErrors((prev) => ({ ...prev, confirmPassword: '' }))
                      onClearError?.()
                    }}
                    onBlur={() => {
                      if (confirmPassword && confirmPassword !== password) {
                        setFieldErrors((prev) => ({
                          ...prev,
                          confirmPassword: 'Passwords do not match.',
                        }))
                      }
                    }}
                    placeholder="Confirm new password"
                    required
                    minLength={8}
                    maxLength={PASSWORD_MAX_LENGTH}
                    autoComplete="new-password"
                    disabled={saving}
                  />
                  <button
                    type="button"
                    className="um-password-toggle"
                    onClick={() => setShowConfirm((v) => !v)}
                    aria-label={
                      showConfirm
                        ? 'Hide confirm password'
                        : 'Show confirm password'
                    }
                  >
                    {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                {fieldErrors.confirmPassword && (
                  <p className="auth-field-error" role="alert">
                    {fieldErrors.confirmPassword}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="um-modal-footer">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="btn" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 size={15} className="spin" aria-hidden="true" />
                  Resetting...
                </>
              ) : (
                <>
                  <KeyRound size={15} aria-hidden="true" />
                  Reset Password
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
