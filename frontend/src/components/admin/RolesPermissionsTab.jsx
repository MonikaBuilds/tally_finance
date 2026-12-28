import { Fragment } from 'react'
import { Check, Crown, Lock, Minus, ShieldCheck, User, Users } from 'lucide-react'
import { getPermissionVisual, getRoleVisual } from './permissionVisuals'
import {
  SENSITIVE_REPORT_PERMISSIONS,
  getManageablePermissions,
  getUserRoleTier,
  groupReportPermissions,
} from '../../utils/permissions'

const ROLE_DEFINITIONS = [
  {
    key: 'superadmin',
    title: 'Superadmin',
    icon: Crown,
    description:
      'Full organization control across all companies, reports, user accounts, and system audit logs.',
  },
  {
    key: 'admin',
    title: 'Admin',
    icon: ShieldCheck,
    description:
      'Manages ordinary Users within assigned companies and permission scope, including Sensitive Data clearance.',
  },
  {
    key: 'user',
    title: 'User',
    icon: User,
    description:
      'Accesses assigned Tally modules and companies. Confidential AI queries require Sensitive Data Access.',
  },
]

function RolesPermissionsTab({
  users = [],
  permissions = [],
  onOpenUsersTab,
  showPageHeader = false,
}) {
  const roleCounts = users.reduce(
    (acc, user) => {
      const tier = getUserRoleTier(user)
      acc[tier] = (acc[tier] || 0) + 1
      return acc
    },
    { superadmin: 0, admin: 0, user: 0 }
  )

  return (
    <div className="um-roles-panel">
      {showPageHeader && (
        <div className="um-header-row um-header-row--compact">
          <div>
            <h1>Roles &amp; Permissions</h1>
            <p>
              Inspect role hierarchy and module access rules enforced across reports and AI Assistant.
            </p>
          </div>
          {onOpenUsersTab && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onOpenUsersTab}
            >
              <Users size={14} aria-hidden="true" />
              <span>Assign in Users</span>
            </button>
          )}
        </div>
      )}

      <section className="um-roles-section" aria-labelledby="roles-overview-title">
        <div className="um-roles-section-head">
          <div>
            <h2 id="roles-overview-title">System Roles</h2>
            <p>Access hierarchy enforced across API, reports, and AI Assistant</p>
          </div>
          {!showPageHeader && onOpenUsersTab && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onOpenUsersTab}
            >
              <Users size={14} aria-hidden="true" />
              <span>Assign in Users</span>
            </button>
          )}
        </div>

        <div className="um-roles-grid">
          {ROLE_DEFINITIONS.map((role) => {
            const visual = getRoleVisual(role.key)
            const Icon = role.icon
            return (
              <article key={role.key} className="um-role-card">
                <div className="um-role-card-top">
                  <span className={`um-badge um-badge--${visual.tone}`}>
                    <Icon size={12} aria-hidden="true" />
                    {role.title}
                  </span>
                  <span className="um-role-count">
                    {roleCounts[role.key] || 0} accounts
                  </span>
                </div>
                <p>{role.description}</p>
              </article>
            )
          })}
        </div>
      </section>

      <section className="um-roles-section" aria-labelledby="permissions-catalog-title">
        <div className="um-roles-section-head">
          <div>
            <h2 id="permissions-catalog-title">Module Access Matrix</h2>
            <p>Granular Tally modules and confidential clearance controls by role</p>
          </div>
        </div>

        <div className="rp-matrix-wrap">
          <table className="rp-matrix-table">
            <thead>
              <tr>
                <th>Module Permission</th>
                <th className="rp-matrix-center">Superadmin</th>
                <th className="rp-matrix-center">Admin</th>
                <th className="rp-matrix-center">User</th>
                <th className="rp-matrix-right">Assigned</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const manageable = getManageablePermissions(permissions)
                const reportList = manageable.filter(
                  (p) =>
                    p.permission_code !== 'sensitive_data' &&
                    p.permission_code !== 'export'
                )
                const specialList = manageable.filter(
                  (p) =>
                    p.permission_code === 'sensitive_data' ||
                    p.permission_code === 'export'
                )
                const matrixSections = [
                  ...groupReportPermissions(reportList),
                  ...(specialList.length > 0
                    ? [{ key: 'clearance-downloads', label: 'Clearance & Downloads', items: specialList }]
                    : []),
                ]

                return matrixSections.map((section) => (
                  <Fragment key={section.key}>
                    <tr className="rp-matrix-group-row">
                      <td colSpan={5}>{section.label}</td>
                    </tr>
                    {section.items.map((perm) => {
                      const visual = getPermissionVisual(perm.permission_code)
                      const Icon = visual.icon
                      const isSensitive = perm.permission_code === 'sensitive_data'
                      const needsSensitive = SENSITIVE_REPORT_PERMISSIONS.has(perm.permission_code)
                      const assignedCount = users.filter((u) => {
                        const tier = getUserRoleTier(u)
                        if (tier === 'superadmin') return true
                        if (tier === 'admin' && isSensitive) return true
                        return (
                          Array.isArray(u.permissions) &&
                          u.permissions.includes(perm.permission_code)
                        )
                      }).length

                      return (
                        <tr
                          key={perm.permission_code}
                          className={isSensitive ? 'rp-matrix-row--sensitive' : undefined}
                        >
                          <td>
                            <div className="rp-matrix-perm">
                              <div className="um-perm-title-row">
                                <span className={`um-badge um-badge--${visual.tone}`}>
                                  <Icon size={12} aria-hidden="true" />
                                  {visual.label || perm.permission_name}
                                </span>
                                {needsSensitive && (
                                  <span className="um-lock-chip">
                                    <Lock size={10} aria-hidden="true" />
                                    Requires Sensitive Data Access
                                  </span>
                                )}
                              </div>
                              <span className="rp-matrix-desc">
                                {perm.description ||
                                  'Controls access to this Tally module and related queries.'}
                              </span>
                            </div>
                          </td>
                          <td className="rp-matrix-center">
                            <span className="rp-cell-pill rp-cell-pill--full">
                              <Check size={12} aria-hidden="true" />
                              Full
                            </span>
                          </td>
                          <td className="rp-matrix-center">
                            {isSensitive ? (
                              <span className="rp-cell-pill rp-cell-pill--role">
                                <Lock size={11} aria-hidden="true" />
                                By Role
                              </span>
                            ) : (
                              <span className="rp-cell-pill rp-cell-pill--scoped">
                                <Check size={12} aria-hidden="true" />
                                Assigned
                              </span>
                            )}
                          </td>
                          <td className="rp-matrix-center">
                            <span className="rp-cell-pill rp-cell-pill--user">
                              <Minus size={11} aria-hidden="true" />
                              Per User
                            </span>
                          </td>
                          <td className="rp-matrix-right">
                            <span className="um-role-count">{assignedCount} users</span>
                          </td>
                        </tr>
                      )
                    })}
                  </Fragment>
                ))
              })()}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

export default RolesPermissionsTab
