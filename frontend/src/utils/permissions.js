// Which permission each page needs. The backend enforces the same rules
// (403 for anything outside the user's permissions); this only keeps the
// menu honest and shows a clear message instead of a failing page.

const OPEN_PATHS = new Set([
  '/chatbot',
  '/tally-status',
  '/reports',
  '/admin/users',
  '/audit-trail',
  '/settings',
])

const INVENTORY_PATH = /(inventory|stock|godown|location|registers)/i

export function requiredPermission(pathname) {
  const path = (pathname || '/').replace(/\/+$/, '') || '/'

  if (OPEN_PATHS.has(path)) {
    return null
  }

  if (INVENTORY_PATH.test(path)) {
    return 'inventory'
  }

  // Dashboard, financial statements, ledgers, day book, outstanding.
  return 'financial'
}

export function readCurrentUser() {
  try {
    return JSON.parse(sessionStorage.getItem('chat_user') || 'null')
  } catch {
    return null
  }
}

export function hasPermission(user, permission) {
  if (!permission) {
    return true
  }

  const roles = Array.isArray(user?.roles) ? user.roles : []

  if (roles.includes('superadmin')) {
    return true
  }

  const permissions = Array.isArray(user?.permissions) ? user.permissions : []

  return permissions.includes(permission)
}

export function canOpen(user, pathname) {
  return hasPermission(user, requiredPermission(pathname))
}

export function canManageUsers(user) {
  const roles = Array.isArray(user?.roles) ? user.roles : []
  return roles.includes('superadmin') || roles.includes('admin')
}

export function getVisibleNavSections(sections, user) {
  const allowUserManagement = canManageUsers(user)

  return (Array.isArray(sections) ? sections : [])
    .map((section) => ({
      ...section,
      links: (Array.isArray(section?.links) ? section.links : []).filter(
        (link) =>
          ((link.to !== '/admin/users' && link.to !== '/audit-trail') ||
            allowUserManagement) &&
          canOpen(user, link.to)
      ),
    }))
    .filter((section) => section.links.length > 0)
}

export const PERMISSION_DISPLAY_ORDER = [
  'financial',
  'banking',
  'tax',
  'inventory',
  'sensitive_data',
  'export',
]

export const PERMISSION_METADATA = {
  financial: {
    scopeLabel: 'Accounting Module',
    fallbackDescription:
      'Receivables, Payables, Invoices, Day Book & Party Statements. Unlocks Profit & Loss, Revenue, Expenses, Balance Sheet & Trial Balance in AI Assistant when combined with Sensitive Data Access.',
  },
  banking: {
    scopeLabel: 'Banking Module',
    fallbackDescription:
      'Bank & Cash Balances, Cash Flow, and Bank/Cash Transactions in AI Assistant. Requires Sensitive Data Access for standard users.',
  },
  tax: {
    scopeLabel: 'Tax Module',
    fallbackDescription:
      'GST Summary, Input/Output GST, Tax Liability, and TDS reports in AI Assistant. Requires Sensitive Data Access for standard users.',
  },
  inventory: {
    scopeLabel: 'Stock Module',
    fallbackDescription:
      'Stock Summary, Closing Stock, Stock Items, Movement & Inventory Register reports. Product Profitability in AI Assistant also requires Sensitive Data Access.',
  },
  sensitive_data: {
    scopeLabel: 'AI Confidential Lock',
    fallbackDescription:
      'Confidential AI Assistant clearance for standard users. Required together with Financial, Banking, or Tax/TDS to ask about Profit & Loss, Revenue, Expenses, Balance Sheet, Trial Balance, Bank/Cash, and GST/TDS.',
  },
  export: {
    scopeLabel: 'Download Module',
    fallbackDescription:
      'Download reports and AI Assistant results as PDF or Excel. Off by default: every download is logged and limited per day.',
  },
}

export function sortPermissionsForDisplay(permissions) {
  const list = Array.isArray(permissions) ? [...permissions] : []
  return list.sort((a, b) => {
    const idxA = PERMISSION_DISPLAY_ORDER.indexOf(a?.permission_code)
    const idxB = PERMISSION_DISPLAY_ORDER.indexOf(b?.permission_code)
    const rankA = idxA === -1 ? PERMISSION_DISPLAY_ORDER.length : idxA
    const rankB = idxB === -1 ? PERMISSION_DISPLAY_ORDER.length : idxB
    if (rankA !== rankB) {
      return rankA - rankB
    }
    return String(a?.permission_name || '').localeCompare(String(b?.permission_name || ''))
  })
}

export function getUserPermissionNotice(user) {
  const roles = Array.isArray(user?.roles) ? user.roles : []
  if (roles.includes('superadmin') || roles.includes('admin')) {
    return null
  }

  const perms = Array.isArray(user?.permissions) ? user.permissions : []
  const hasSensitive = perms.includes('sensitive_data')
  const hasSensitiveModule =
    perms.includes('financial') ||
    perms.includes('banking') ||
    perms.includes('tax')
  const hasAnyModule = hasSensitiveModule || perms.includes('inventory')

  if (hasSensitiveModule && !hasSensitive) {
    return {
      tone: 'warning',
      title: 'Sensitive Data Access not assigned',
      message:
        'In AI Assistant, Banking, Tax/TDS, and confidential Financial queries (Profit & Loss, Revenue, Expenses, Balance Sheet, Trial Balance) remain blocked until Sensitive Data Access is assigned.',
    }
  }

  if (hasSensitive && !hasAnyModule) {
    return {
      tone: 'info',
      title: 'Module permission required',
      message:
        'Sensitive Data Access only unlocks confidential AI queries when combined with a module permission such as Financial, Banking, or Tax / TDS.',
    }
  }

  return null
}

export function getUserRoleTier(user) {
  const roles = Array.isArray(user?.roles) ? user.roles : []
  if (roles.includes('superadmin')) {
    return 'superadmin'
  }
  if (roles.includes('admin')) {
    return 'admin'
  }
  return 'user'
}

export function canActorManageTarget(actorUser, targetUser) {
  const targetTier = getUserRoleTier(targetUser)
  const actorTier = getUserRoleTier(actorUser)
  const isSelf = Boolean(
    actorUser?.user_id &&
      targetUser?.user_id &&
      actorUser.user_id === targetUser.user_id
  )

  const canModify =
    !isSelf &&
    targetTier !== 'superadmin' &&
    (actorTier === 'superadmin' ||
      (actorTier === 'admin' && targetTier === 'user'))

  return {
    actorTier,
    targetTier,
    isSelf,
    isSuperadminTarget: targetTier === 'superadmin',
    canView: true,
    canManagePermissions: canModify,
    canEdit: canModify,
    canToggleStatus: canModify,
  }
}

export function formatPermissionBadges(
  userPermissions,
  allPermissions,
  maxVisible = 2,
  targetUser = null
) {
  if (getUserRoleTier(targetUser) === 'superadmin') {
    return {
      fullAccess: true,
      allGranted: true,
      visible: [],
      extraCount: 0,
      ordered: [],
    }
  }

  const assigned = Array.isArray(userPermissions) ? userPermissions : []
  const ordered = sortPermissionsForDisplay(allPermissions).filter((perm) =>
    assigned.includes(perm.permission_code)
  )

  if (allPermissions.length > 0 && ordered.length === allPermissions.length) {
    return {
      fullAccess: false,
      allGranted: true,
      visible: [],
      extraCount: 0,
      ordered,
    }
  }

  return {
    fullAccess: false,
    allGranted: false,
    visible: ordered.slice(0, maxVisible),
    extraCount: Math.max(0, ordered.length - maxVisible),
    ordered,
  }
}

export function filterAdminUsers(users, { search = '', role = 'all', status = 'all' } = {}) {
  const needle = search.trim().toLowerCase()

  return (Array.isArray(users) ? users : []).filter((user) => {
    if (needle && !String(user?.username || '').toLowerCase().includes(needle)) {
      return false
    }

    const roles = Array.isArray(user?.roles) ? user.roles : []
    if (role !== 'all' && !roles.includes(role)) {
      return false
    }

    if (status === 'active' && !user?.is_active) {
      return false
    }
    if (status === 'inactive' && user?.is_active) {
      return false
    }

    return true
  })
}

export function diffPermissionChanges(originalCodes, draftCodes) {
  const before = new Set(Array.isArray(originalCodes) ? originalCodes : [])
  const after = new Set(Array.isArray(draftCodes) ? draftCodes : [])

  const toAssign = [...after].filter((code) => !before.has(code))
  const toRemove = [...before].filter((code) => !after.has(code))

  return {
    toAssign,
    toRemove,
    hasChanges: toAssign.length > 0 || toRemove.length > 0,
  }
}

export function formatCompanySummary(companies, targetUser = null) {
  const list = Array.isArray(companies)
    ? companies.filter((c) => c && c !== '*')
    : []
  const hasWildcard =
    (Array.isArray(companies) && companies.includes('*')) ||
    getUserRoleTier(targetUser) === 'superadmin'

  if (hasWildcard && list.length === 0) {
    return {
      label: 'All Companies',
      title: 'All Companies',
      count: 0,
    }
  }

  if (list.length === 0) {
    return {
      label: 'No company',
      title: 'No companies assigned',
      count: 0,
    }
  }

  if (list.length === 1) {
    return {
      label: list[0],
      title: list[0],
      count: 1,
    }
  }

  return {
    label: `${list.length} Companies`,
    title: list.join(', '),
    count: list.length,
  }
}
