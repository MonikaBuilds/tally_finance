import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crown,
  Loader2,
  Lock,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react'

import Loader from '../components/common/Loader'
import ErrorMessage from '../components/common/ErrorMessage'
import ActionMenuPortal from '../components/admin/ActionMenuPortal'
import PermissionsDrawer from '../components/admin/PermissionsDrawer'
import {
  CreateUserModal,
  EditUserDrawer,
  ResetPasswordModal,
  ViewUserDrawer,
} from '../components/admin/UserModals'
import ActivityLogTab from '../components/admin/ActivityLogTab'
import RolesPermissionsTab from '../components/admin/RolesPermissionsTab'
import {
  getAvatarTone,
  getPermissionVisual,
  getRoleVisual,
} from '../components/admin/permissionVisuals'
import { useMediaQuery } from '../hooks/useMediaQuery'
import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiPut,
} from '../api/client'
import {
  canActorManageTarget,
  filterAdminUsers,
  formatCompanySummary,
  formatPermissionBadges,
  getManageablePermissions,
  getUserPermissionNotice,
  getUserRoleTier,
} from '../utils/permissions'

const PAGE_SIZE = 8

function formatDisplayName(username) {
  const clean = String(username || '').trim()
  if (!clean) {
    return 'User'
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1)
}

function UserManagement({
  embedded = false,
  controlledSubTab = null,
  hideSubTabNav = false,
  onOpenUsersTab = null,
}) {
  const isMobileView = useMediaQuery('(max-width: 640px)')
  const [searchParams, setSearchParams] = useSearchParams()

  const requestedSubTab = controlledSubTab || searchParams.get('subtab') || 'users'
  const activeSubTab = ['users', 'activity', 'permissions'].includes(requestedSubTab)
    ? requestedSubTab
    : 'users'

  function selectSubTab(nextSubTab) {
    const nextParams = new URLSearchParams(searchParams)
    nextParams.set('subtab', nextSubTab)
    setSearchParams(nextParams, { replace: true })
  }

  const [users, setUsers] = useState([])
  const [permissions, setPermissions] = useState([])
  const [roles, setRoles] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const [backendSyncedAt, setBackendSyncedAt] = useState(null)
  const syncInFlightRef = useRef(false)

  // Toolbar search, filters, and pagination
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(1)

  // Portal action menu & inline status loading
  const [actionMenu, setActionMenu] = useState(null)
  const [statusUpdatingId, setStatusUpdatingId] = useState(null)

  // Drawers & Modals
  const [drawerUserId, setDrawerUserId] = useState(null)
  const [drawerSaving, setDrawerSaving] = useState(false)
  const [drawerError, setDrawerError] = useState(null)

  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [createSaving, setCreateSaving] = useState(false)
  const [createError, setCreateError] = useState(null)

  const [editUser, setEditUser] = useState(null)
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState(null)

  const [resetUser, setResetUser] = useState(null)
  const [resetSaving, setResetSaving] = useState(false)
  const [resetError, setResetError] = useState(null)

  const [viewUser, setViewUser] = useState(null)

  const currentUser = (() => {
    try {
      const storedUser = sessionStorage.getItem('chat_user')
      return storedUser ? JSON.parse(storedUser) : null
    } catch {
      return null
    }
  })()

  const currentUserRoles = Array.isArray(currentUser?.roles)
    ? currentUser.roles
    : []

  const isSuperadmin = currentUserRoles.includes('superadmin')

  const allowedRoles = roles.filter((role) => {
    if (isSuperadmin) {
      return role.role_name === 'admin' || role.role_name === 'user'
    }
    return role.role_name === 'user'
  })

  const availableCompanies = useMemo(() => {
    const raw = Array.isArray(currentUser?.companies) ? currentUser.companies : []
    return raw.filter((c) => c && c !== '*')
  }, [currentUser])

  async function loadAdminData(showLoader = true) {
    if (showLoader) {
      setLoading(true)
    }
    setError(null)

    try {
      const [usersResult, permissionsResult, rolesResult] = await Promise.all([
        apiGet('/admin/users'),
        apiGet('/admin/permissions'),
        apiGet('/admin/roles'),
      ])

      setUsers(usersResult)
      setPermissions(permissionsResult)
      setRoles(rolesResult)
    } catch (err) {
      setError(err.message)
    } finally {
      if (showLoader) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    if (hideSubTabNav && activeSubTab === 'activity') {
      return undefined
    }
    let active = true

    async function fetchInitialAdminData() {
      try {
        const [usersResult, permissionsResult, rolesResult] = await Promise.all([
          apiGet('/admin/users'),
          apiGet('/admin/permissions'),
          apiGet('/admin/roles'),
        ])
        if (!active) {
          return
        }
        setUsers(usersResult)
        setPermissions(permissionsResult)
        setRoles(rolesResult)
      } catch (err) {
        if (active) {
          setError(err.message)
        }
      } finally {
        if (active) {
          setLoading(false)
        }
      }
    }

    fetchInitialAdminData()
    return () => {
      active = false
    }
  }, [hideSubTabNav, activeSubTab])

  // Summary metrics derived directly from backend user data
  const summaryStats = useMemo(() => {
    const total = users.length
    const active = users.filter((u) => Boolean(u.is_active)).length
    const inactive = total - active
    const superadmins = users.filter(
      (u) => getUserRoleTier(u) === 'superadmin'
    ).length

    return {
      total,
      active,
      inactive,
      superadmins,
    }
  }, [users])

  // Filtered and paginated users
  const filteredUsers = useMemo(
    () =>
      filterAdminUsers(users, {
        search,
        role: roleFilter,
        status: statusFilter,
      }).sort((a, b) =>
        String(a?.username || '').localeCompare(
          String(b?.username || ''),
          undefined,
          { sensitivity: 'base' }
        )
      ),
    [users, search, roleFilter, statusFilter]
  )

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const paginatedUsers = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE
    return filteredUsers.slice(start, start + PAGE_SIZE)
  }, [filteredUsers, safePage])

  const drawerUser = useMemo(
    () => users.find((u) => u.user_id === drawerUserId) || null,
    [users, drawerUserId]
  )

  async function handleSyncCompanies() {
    if (syncInFlightRef.current || syncing) {
      return
    }
    syncInFlightRef.current = true
    setSyncing(true)
    setError(null)
    setMessage(null)

    try {
      const result = await apiPost('/admin/companies/sync')
      const stored = JSON.parse(sessionStorage.getItem('chat_user') || 'null')
      if (stored) {
        sessionStorage.setItem(
          'chat_user',
          JSON.stringify({ ...stored, companies: result.companies })
        )
      }

      const serverSyncTime = result.synced_at || result.last_synced_at || null
      if (serverSyncTime) {
        setBackendSyncedAt(serverSyncTime)
      }

      setMessage(
        result.added.length > 0
          ? `Added from Tally: ${result.added.join(', ')}. Reload the page to see them in the sidebar switcher.`
          : 'Your company list is already up to date with Tally.'
      )
      await loadAdminData(false)
    } catch (err) {
      setError(err.message)
    } finally {
      syncInFlightRef.current = false
      setSyncing(false)
    }
  }

  async function handleCreateUser(payload) {
    setCreateSaving(true)
    setCreateError(null)
    setMessage(null)

    try {
      await apiPost('/admin/users', payload)
      setCreateModalOpen(false)
      setMessage(`User "${payload.username}" created successfully.`)
      await loadAdminData(false)
    } catch (err) {
      setCreateError(err.message)
    } finally {
      setCreateSaving(false)
    }
  }

  async function handleEditUser(user, { companies, roleName }) {
    const access = canActorManageTarget(currentUser, user)
    if (!access.canEdit) {
      setEditError('You cannot modify this account.')
      return
    }

    setEditSaving(true)
    setEditError(null)
    setMessage(null)

    try {
      const currentCompanies = Array.isArray(user.companies) ? user.companies : []
      const companiesChanged =
        companies.length !== currentCompanies.length ||
        companies.some((c) => !currentCompanies.includes(c))

      if (companiesChanged) {
        await apiPut(`/admin/users/${encodeURIComponent(user.user_id)}/companies`, {
          companies,
        })
      }

      const currentRole =
        Array.isArray(user.roles) && user.roles[0] ? user.roles[0] : ''
      if (roleName && roleName !== currentRole) {
        await apiPut(`/admin/users/${encodeURIComponent(user.user_id)}/role`, {
          role_name: roleName,
        })
      }

      setEditUser(null)
      setMessage(`Updated settings for "${user.username}".`)
      await loadAdminData(false)
    } catch (err) {
      setEditError(err.message)
    } finally {
      setEditSaving(false)
    }
  }

  async function handleResetPassword(user, newPassword) {
    const access = canActorManageTarget(currentUser, user)
    if (!access.canEdit) {
      setResetError('You cannot reset password for this account.')
      return
    }

    setResetSaving(true)
    setResetError(null)
    setMessage(null)

    try {
      await apiPost(`/admin/users/${encodeURIComponent(user.user_id)}/reset-password`, {
        new_password: newPassword,
      })
      setResetUser(null)
      setMessage(
        `Temporary password set for "${user.username}". They must change it on next login.`
      )
      await loadAdminData(false)
    } catch (err) {
      setResetError(err.message)
    } finally {
      setResetSaving(false)
    }
  }

  async function handleSavePermissions(user, diff) {
    const access = canActorManageTarget(currentUser, user)
    if (!access.canManagePermissions) {
      setDrawerError('You cannot modify permissions for this account.')
      return
    }

    setDrawerSaving(true)
    setDrawerError(null)
    setMessage(null)

    try {
      const requests = [
        ...diff.toAssign.map((permissionCode) =>
          apiPost(
            `/admin/users/${encodeURIComponent(user.user_id)}/permissions`,
            { permission_code: permissionCode }
          )
        ),
        ...diff.toRemove.map((permissionCode) =>
          apiDelete(
            `/admin/users/${encodeURIComponent(user.user_id)}/permissions/${encodeURIComponent(
              permissionCode
            )}`
          )
        ),
      ]

      await Promise.all(requests)
      await loadAdminData(false)
      setDrawerUserId(null)
      setMessage(`Permissions updated for "${user.username}".`)
    } catch (err) {
      setDrawerError(err.message)
      await loadAdminData(false)
    } finally {
      setDrawerSaving(false)
    }
  }

  async function handleUserStatusChange(user, nextActive) {
    const access = canActorManageTarget(currentUser, user)
    if (!access.canToggleStatus) {
      return
    }

    setStatusUpdatingId(user.user_id)
    setActionMenu(null)
    setMessage(null)
    setError(null)

    try {
      const result = await apiPatch(
        `/admin/users/${encodeURIComponent(user.user_id)}/status`,
        { is_active: nextActive }
      )
      setMessage(result.message)
      await loadAdminData(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setStatusUpdatingId(null)
    }
  }

  function openPermissionsDrawer(user) {
    const access = canActorManageTarget(currentUser, user)
    if (!access.canManagePermissions) {
      return
    }
    setActionMenu(null)
    setDrawerError(null)
    setDrawerUserId(user.user_id)
  }

  function handleToggleActionMenu(user, event) {
    const anchorEl = event.currentTarget
    setActionMenu((prev) => {
      if (prev && prev.user.user_id === user.user_id) {
        return null
      }
      return {
        user,
        anchorEl,
        rect: anchorEl.getBoundingClientRect(),
      }
    })
  }

  function renderCompanyCell(user) {
    const summary = formatCompanySummary(user.companies, user)
    return (
      <span className="um-company-chip" title={summary.title}>
        <Building2 size={13} aria-hidden="true" />
        <span>{summary.label}</span>
      </span>
    )
  }

  function renderPermissionBadges(user, access) {
    if (access.isSuperadminTarget) {
      return (
        <span
          className="um-badge um-badge--amber"
          title="Superadmin has full system access automatically"
        >
          <Crown size={12} aria-hidden="true" />
          Full System Access
        </span>
      )
    }

    const summary = formatPermissionBadges(
      user.permissions,
      getManageablePermissions(permissions),
      2,
      user
    )
    const notice = getUserPermissionNotice(user)
    const showSensitiveWarning =
      access.targetTier === 'user' && notice?.tone === 'warning'

    if (summary.allGranted) {
      if (!access.canManagePermissions) {
        return (
          <span className="um-badge um-badge--all">
            <Sparkles size={12} aria-hidden="true" />
            All Permissions
          </span>
        )
      }
      return (
        <button
          type="button"
          className="um-badge um-badge--all um-badge-btn"
          onClick={() => openPermissionsDrawer(user)}
          title="Click to manage permissions"
        >
          <Sparkles size={12} aria-hidden="true" />
          All Permissions
        </button>
      )
    }

    if (summary.ordered.length === 0) {
      if (!access.canManagePermissions) {
        return (
          <span className="um-badge um-badge--muted">No permissions</span>
        )
      }
      return (
        <button
          type="button"
          className="um-badge um-badge--muted um-badge-btn"
          onClick={() => openPermissionsDrawer(user)}
          title="Click to assign permissions"
        >
          No permissions
        </button>
      )
    }

    return (
      <div className="um-badges-inline">
        {summary.visible.map((perm) => {
          const visual = getPermissionVisual(perm.permission_code)
          const Icon = visual.icon
          return (
            <span
              key={perm.permission_code}
              className={`um-badge um-badge--${visual.tone}`}
            >
              <Icon size={12} aria-hidden="true" />
              {perm.permission_name}
            </span>
          )
        })}

        {summary.extraCount > 0 &&
          (access.canManagePermissions ? (
            <button
              type="button"
              className="um-badge um-badge--more um-badge-btn"
              onClick={() => openPermissionsDrawer(user)}
              title={`Show all ${summary.ordered.length} permissions`}
            >
              +{summary.extraCount} more
            </button>
          ) : (
            <span className="um-badge um-badge--more">
              +{summary.extraCount} more
            </span>
          ))}

        {showSensitiveWarning && (
          <span
            className="um-badge um-badge--warning-hint"
            title={notice.message}
            aria-label={notice.title}
          >
            <AlertTriangle size={11} aria-hidden="true" />
            Restricted AI
          </span>
        )}
      </div>
    )
  }

  function renderStatusControl(user, access) {
    if (access.isSuperadminTarget) {
      return (
        <span
          className="um-status-pill um-status-pill--active"
          title="Superadmin accounts remain permanently active"
        >
          <Lock size={11} aria-hidden="true" />
          Always Active
        </span>
      )
    }

    const isToggling = statusUpdatingId === user.user_id

    return (
      <div className="um-status-cell">
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(user.is_active)}
          aria-label={`Toggle active status for ${user.username}`}
          disabled={!access.canToggleStatus || isToggling}
          title={
            access.isSelf
              ? 'You cannot deactivate your own account'
              : !access.canToggleStatus
                ? 'Insufficient permissions to change status'
                : undefined
          }
          className={`um-switch um-switch--sm ${
            user.is_active ? 'um-switch--on' : ''
          }`}
          onClick={() => handleUserStatusChange(user, !user.is_active)}
        >
          <span className="um-switch-thumb" />
        </button>
        <span
          className={
            user.is_active
              ? 'um-status-text um-status-text--active'
              : 'um-status-text'
          }
        >
          {isToggling ? (
            <Loader2 size={12} className="spin" />
          ) : user.is_active ? (
            'Active'
          ) : (
            'Inactive'
          )}
        </span>
      </div>
    )
  }

  const startIndex =
    filteredUsers.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1
  const endIndex = Math.min(safePage * PAGE_SIZE, filteredUsers.length)
  const activeMenuAccess = actionMenu
    ? canActorManageTarget(currentUser, actionMenu.user)
    : null

  return (
    <div className="um-page">
      {!embedded && (
        <div className="um-header-row">
          <div>
            <h1>User Management</h1>
            <p>
              Manage users, company access and Tally permissions across your organization.
            </p>
          </div>

          {isSuperadmin && (
            <div className="um-sync-wrap">
              <button
                type="button"
                className="btn btn--sm btn-secondary um-sync-btn"
                onClick={handleSyncCompanies}
                disabled={syncing}
              >
                <RefreshCw
                  size={14}
                  className={syncing ? 'spin' : ''}
                  aria-hidden="true"
                />
                {syncing ? 'Syncing...' : 'Sync Companies from Tally'}
              </button>
              {backendSyncedAt && (
                <span className="um-sync-meta">Last synced: {backendSyncedAt}</span>
              )}
            </div>
          )}
        </div>
      )}

      {!hideSubTabNav && (
        <div className="um-subtabs-row">
          <div className="um-subtabs" role="tablist" aria-label="User management sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'users'}
              className={`um-subtab${activeSubTab === 'users' ? ' is-active' : ''}`}
              onClick={() => selectSubTab('users')}
            >
              <Users size={15} aria-hidden="true" />
              <span>Users</span>
              {!loading && <span className="um-subtab-count">{users.length}</span>}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'activity'}
              className={`um-subtab${activeSubTab === 'activity' ? ' is-active' : ''}`}
              onClick={() => selectSubTab('activity')}
            >
              <Activity size={15} aria-hidden="true" />
              <span>Activity Log</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'permissions'}
              className={`um-subtab${activeSubTab === 'permissions' ? ' is-active' : ''}`}
              onClick={() => selectSubTab('permissions')}
            >
              <ShieldCheck size={15} aria-hidden="true" />
              <span>Roles &amp; Permissions</span>
            </button>
          </div>

          {embedded && isSuperadmin && (
            <div className="um-sync-wrap">
              <button
                type="button"
                className="btn btn--sm btn-secondary um-sync-btn"
                onClick={handleSyncCompanies}
                disabled={syncing}
              >
                <RefreshCw
                  size={14}
                  className={syncing ? 'spin' : ''}
                  aria-hidden="true"
                />
                {syncing ? 'Syncing...' : 'Sync Companies from Tally'}
              </button>
              {backendSyncedAt && (
                <span className="um-sync-meta">Last synced: {backendSyncedAt}</span>
              )}
            </div>
          )}
        </div>
      )}

      {hideSubTabNav && embedded && activeSubTab === 'users' && (
        <div className="um-header-row um-header-row--compact">
          <div>
            <h1>Users</h1>
            <p>
              Manage user accounts, company access, and Tally module permissions.
            </p>
          </div>

          {isSuperadmin && (
            <div className="um-sync-wrap">
              <button
                type="button"
                className="btn btn--sm btn-secondary um-sync-btn"
                onClick={handleSyncCompanies}
                disabled={syncing}
              >
                <RefreshCw
                  size={14}
                  className={syncing ? 'spin' : ''}
                  aria-hidden="true"
                />
                {syncing ? 'Syncing...' : 'Sync Companies from Tally'}
              </button>
              {backendSyncedAt && (
                <span className="um-sync-meta">Last synced: {backendSyncedAt}</span>
              )}
            </div>
          )}
        </div>
      )}

      {activeSubTab === 'activity' ? (
        <ActivityLogTab />
      ) : activeSubTab === 'permissions' ? (
        <RolesPermissionsTab
          users={users}
          permissions={permissions}
          showPageHeader={hideSubTabNav}
          onOpenUsersTab={() => {
            if (onOpenUsersTab) {
              onOpenUsersTab()
            } else {
              selectSubTab('users')
            }
          }}
        />
      ) : (
        <>
      {error && <ErrorMessage message={error} />}

      {message && (
        <div className="success-message" role="status">
          <CheckCircle2 size={18} aria-hidden="true" />
          <span>{message}</span>
        </div>
      )}

      {loading ? (
        <Loader />
      ) : (
        <>
          <section className="um-kpi-grid" aria-label="User summary">
            <button
              type="button"
              className={`um-kpi-card um-kpi-card--blue ${
                roleFilter === 'all' && statusFilter === 'all'
                  ? 'um-kpi-card--selected'
                  : ''
              }`}
              aria-pressed={roleFilter === 'all' && statusFilter === 'all'}
              onClick={() => {
                setRoleFilter('all')
                setStatusFilter('all')
                setPage(1)
              }}
            >
              <div className="um-kpi-top">
                <div className="um-kpi-copy">
                  <span className="um-kpi-label">Total Users</span>
                  <strong className="um-kpi-value">{summaryStats.total}</strong>
                </div>
                <span className="um-kpi-icon um-kpi-icon--blue" aria-hidden="true">
                  <Users size={20} />
                </span>
              </div>
              <div className="um-kpi-bottom">
                <span className="um-kpi-sub">All org accounts</span>
              </div>
            </button>

            <button
              type="button"
              className={`um-kpi-card um-kpi-card--emerald ${
                statusFilter === 'active' && roleFilter === 'all'
                  ? 'um-kpi-card--selected'
                  : ''
              }`}
              aria-pressed={statusFilter === 'active' && roleFilter === 'all'}
              onClick={() => {
                setRoleFilter('all')
                setStatusFilter('active')
                setPage(1)
              }}
            >
              <div className="um-kpi-top">
                <div className="um-kpi-copy">
                  <span className="um-kpi-label">Active Users</span>
                  <strong className="um-kpi-value">{summaryStats.active}</strong>
                </div>
                <span className="um-kpi-icon um-kpi-icon--emerald" aria-hidden="true">
                  <UserCheck size={20} />
                </span>
              </div>
              <div className="um-kpi-bottom">
                <span className="um-kpi-sub">Can sign in now</span>
              </div>
            </button>

            <button
              type="button"
              className={`um-kpi-card um-kpi-card--rose ${
                statusFilter === 'inactive' && roleFilter === 'all'
                  ? 'um-kpi-card--selected'
                  : ''
              }`}
              aria-pressed={statusFilter === 'inactive' && roleFilter === 'all'}
              onClick={() => {
                setRoleFilter('all')
                setStatusFilter('inactive')
                setPage(1)
              }}
            >
              <div className="um-kpi-top">
                <div className="um-kpi-copy">
                  <span className="um-kpi-label">Inactive Users</span>
                  <strong className="um-kpi-value">{summaryStats.inactive}</strong>
                </div>
                <span className="um-kpi-icon um-kpi-icon--rose" aria-hidden="true">
                  <UserX size={20} />
                </span>
              </div>
              <div className="um-kpi-bottom">
                <span className="um-kpi-sub">Suspended access</span>
              </div>
            </button>

            <button
              type="button"
              className={`um-kpi-card um-kpi-card--amber ${
                roleFilter === 'superadmin' ? 'um-kpi-card--selected' : ''
              }`}
              aria-pressed={roleFilter === 'superadmin'}
              disabled={!isSuperadmin}
              onClick={() => {
                if (!isSuperadmin) {
                  return
                }
                setStatusFilter('all')
                setRoleFilter('superadmin')
                setPage(1)
              }}
            >
              <div className="um-kpi-top">
                <div className="um-kpi-copy">
                  <span className="um-kpi-label">Superadmins</span>
                  <strong className="um-kpi-value">
                    {summaryStats.superadmins}
                  </strong>
                </div>
                <span className="um-kpi-icon um-kpi-icon--amber" aria-hidden="true">
                  <Crown size={20} />
                </span>
              </div>
              <div className="um-kpi-bottom">
                <span className="um-kpi-sub">Full system control</span>
              </div>
            </button>
          </section>

          <section className="um-toolbar" aria-label="Filter and actions">
            <div className="um-search-wrap">
              <Search size={15} className="um-search-icon" aria-hidden="true" />
              <input
                type="text"
                className="um-search-input"
                placeholder="Search by username..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(1)
                }}
                aria-label="Search users by username"
              />
              {search && (
                <button
                  type="button"
                  className="um-search-clear"
                  onClick={() => {
                    setSearch('')
                    setPage(1)
                  }}
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="um-filter-group">
              <select
                className="um-filter-select"
                value={roleFilter}
                onChange={(e) => {
                  setRoleFilter(e.target.value)
                  setPage(1)
                }}
                aria-label="Filter by role"
              >
                <option value="all">All Roles</option>
                <option value="user">User</option>
                {isSuperadmin && <option value="admin">Admin</option>}
                {isSuperadmin && <option value="superadmin">Superadmin</option>}
              </select>

              <select
                className="um-filter-select"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value)
                  setPage(1)
                }}
                aria-label="Filter by account status"
              >
                <option value="all">All Status</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>

            <button
              type="button"
              className="btn um-create-btn"
              onClick={() => {
                setCreateError(null)
                setCreateModalOpen(true)
              }}
            >
              <Plus size={16} aria-hidden="true" />
              Create User
            </button>
          </section>

          <section className="um-surface-card">
            {filteredUsers.length === 0 ? (
              <div className="empty-state um-empty-state">
                <Users size={30} strokeWidth={1.5} aria-hidden="true" />
                <strong>No matching users found</strong>
                <span>
                  {users.length === 0
                    ? 'Create your first user to grant Tally access.'
                    : 'Try adjusting your search or filters.'}
                </span>
              </div>
            ) : (
              <>
                {!isMobileView ? (
                  <div className="um-table-wrap">
                    <table className="um-table">
                      <thead>
                        <tr>
                          <th>User</th>
                          <th>Role</th>
                          <th>Company</th>
                          <th>Permissions</th>
                          <th>Status</th>
                          <th className="um-th-actions">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedUsers.map((user) => {
                          const avatarTone = getAvatarTone(user.username)
                          const access = canActorManageTarget(currentUser, user)
                          const roleTier = getUserRoleTier(user)
                          const roleVisual = getRoleVisual(roleTier)
                          const RoleIcon = roleVisual.icon
                          const isMenuOpen =
                            actionMenu?.user.user_id === user.user_id

                          return (
                            <tr key={user.user_id}>
                              <td>
                                <div className="um-user-cell">
                                  <div
                                    className={`um-avatar um-avatar--${avatarTone}`}
                                  >
                                    {(user.username || 'U')
                                      .trim()
                                      .charAt(0)
                                      .toUpperCase()}
                                  </div>
                                  <div className="um-user-cell-copy">
                                    <div className="um-user-cell-title">
                                      <strong>
                                        {formatDisplayName(user.username)}
                                      </strong>
                                      {access.isSelf && (
                                        <span className="um-self-tag">You</span>
                                      )}
                                    </div>
                                    <span>@{user.username}</span>
                                  </div>
                                </div>
                              </td>

                              <td>
                                <span
                                  className={`um-badge um-badge--${roleVisual.tone}`}
                                >
                                  <RoleIcon size={12} aria-hidden="true" />
                                  {roleVisual.label}
                                </span>
                              </td>

                              <td>{renderCompanyCell(user)}</td>

                              <td>{renderPermissionBadges(user, access)}</td>

                              <td>{renderStatusControl(user, access)}</td>

                              <td className="um-td-actions">
                                <button
                                  type="button"
                                  className="um-action-dots"
                                  aria-label={`Actions for ${user.username}`}
                                  aria-haspopup="menu"
                                  aria-expanded={isMenuOpen}
                                  onClick={(e) => handleToggleActionMenu(user, e)}
                                >
                                  <MoreVertical size={16} />
                                </button>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="um-mobile-cards">
                    {paginatedUsers.map((user) => {
                      const avatarTone = getAvatarTone(user.username)
                      const access = canActorManageTarget(currentUser, user)
                      const roleTier = getUserRoleTier(user)
                      const roleVisual = getRoleVisual(roleTier)
                      const RoleIcon = roleVisual.icon
                      const companySummary = formatCompanySummary(
                        user.companies,
                        user
                      )
                      const isMenuOpen =
                        actionMenu?.user.user_id === user.user_id

                      return (
                        <div key={user.user_id} className="um-mobile-card">
                          <div className="um-mobile-card-top">
                            <div className="um-user-cell">
                              <div className={`um-avatar um-avatar--${avatarTone}`}>
                                {(user.username || 'U')
                                  .trim()
                                  .charAt(0)
                                  .toUpperCase()}
                              </div>
                              <div className="um-user-cell-copy">
                                <div className="um-user-cell-title">
                                  <strong>
                                    {formatDisplayName(user.username)}
                                  </strong>
                                  {access.isSelf && (
                                    <span className="um-self-tag">You</span>
                                  )}
                                </div>
                                <span>
                                  @{user.username} &bull; {companySummary.label}
                                </span>
                              </div>
                            </div>

                            <button
                              type="button"
                              className="um-action-dots"
                              aria-label={`Actions for ${user.username}`}
                              aria-haspopup="menu"
                              aria-expanded={isMenuOpen}
                              onClick={(e) => handleToggleActionMenu(user, e)}
                            >
                              <MoreVertical size={16} />
                            </button>
                          </div>

                          <div className="um-mobile-card-meta">
                            <span
                              className={`um-badge um-badge--${roleVisual.tone}`}
                            >
                              <RoleIcon size={12} aria-hidden="true" />
                              {roleVisual.label}
                            </span>

                            {renderStatusControl(user, access)}
                          </div>

                          <div className="um-mobile-card-perms">
                            {renderPermissionBadges(user, access)}
                          </div>

                          {access.canManagePermissions && (
                            <button
                              type="button"
                              className="btn btn--sm btn-secondary um-mobile-perm-btn"
                              onClick={() => openPermissionsDrawer(user)}
                            >
                              <ShieldCheck size={14} aria-hidden="true" />
                              Manage Permissions
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                <div className="um-pagination">
                  <span className="um-pagination-summary">
                    Showing {startIndex}&ndash;{endIndex} of {filteredUsers.length}{' '}
                    user{filteredUsers.length === 1 ? '' : 's'}
                  </span>

                  <div className="um-pagination-controls">
                    <button
                      type="button"
                      className="um-page-btn"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      aria-label="Previous page"
                    >
                      <ChevronLeft size={15} />
                    </button>

                    {Array.from({ length: totalPages }, (_, idx) => idx + 1).map(
                      (pageNum) => (
                        <button
                          key={pageNum}
                          type="button"
                          className={`um-page-btn ${
                            pageNum === safePage ? 'um-page-btn--active' : ''
                          }`}
                          onClick={() => setPage(pageNum)}
                        >
                          {pageNum}
                        </button>
                      )
                    )}

                    <button
                      type="button"
                      className="um-page-btn"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      aria-label="Next page"
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        </>
      )}
        </>
      )}

      <ActionMenuPortal
        menuState={actionMenu}
        access={activeMenuAccess}
        onClose={() => setActionMenu(null)}
        onViewUser={(u) => setViewUser(u)}
        onManagePermissions={openPermissionsDrawer}
        onEditUser={(u) => {
          setEditError(null)
          setEditUser(u)
        }}
        onResetPassword={(u) => {
          setResetError(null)
          setResetUser(u)
        }}
        onToggleStatus={handleUserStatusChange}
      />

      {drawerUser && (
        <PermissionsDrawer
          key={`${drawerUser.user_id}:${(drawerUser.permissions || []).join(',')}`}
          user={drawerUser}
          allPermissions={permissions}
          saving={drawerSaving}
          error={drawerError}
          onClose={() => {
            setDrawerError(null)
            setDrawerUserId(null)
          }}
          onSave={handleSavePermissions}
        />
      )}

      {createModalOpen && (
        <CreateUserModal
          open={createModalOpen}
          availableCompanies={availableCompanies}
          allowedRoles={allowedRoles}
          saving={createSaving}
          error={createError}
          onClearError={() => setCreateError(null)}
          onClose={() => {
            setCreateError(null)
            setCreateModalOpen(false)
          }}
          onCreate={handleCreateUser}
        />
      )}

      {resetUser && (
        <ResetPasswordModal
          key={resetUser.user_id}
          user={resetUser}
          saving={resetSaving}
          error={resetError}
          onClearError={() => setResetError(null)}
          onClose={() => {
            setResetError(null)
            setResetUser(null)
          }}
          onReset={handleResetPassword}
        />
      )}

      {editUser && (
        <EditUserDrawer
          key={editUser.user_id}
          user={editUser}
          availableCompanies={availableCompanies}
          allowedRoles={allowedRoles}
          saving={editSaving}
          error={editError}
          onClose={() => {
            setEditError(null)
            setEditUser(null)
          }}
          onSave={handleEditUser}
        />
      )}

      {viewUser && (
        <ViewUserDrawer
          key={viewUser.user_id}
          user={viewUser}
          allPermissions={permissions}
          canManagePermissions={
            canActorManageTarget(currentUser, viewUser).canManagePermissions
          }
          onClose={() => setViewUser(null)}
          onOpenPermissions={openPermissionsDrawer}
        />
      )}
    </div>
  )
}

export default UserManagement
