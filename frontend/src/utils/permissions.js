// Which permission each page needs. The backend enforces the same rules
// (403 for anything outside the user's permissions); this only keeps the
// menu honest and shows a clear message instead of a failing page.

const OPEN_PATHS = new Set([
  '/chatbot',
  '/tally-status',
  '/reports',
  '/reports/exception-reports',
  '/admin/users',
  '/audit-trail',
  '/settings',
])

const ACCOUNT_BOOKS_LEDGER_PATH = /(?:^|\/)account-books\/ledger(?:\/|$)/i
const ACCOUNT_BOOKS_PATH = /(?:^|\/)account-books(?:\/|$)/i
const INVENTORY_PATH = /(?:inventory|stock|godown|location)|(?:^|\/)registers(?:\/|$)/i

export const REPORT_PERMISSION_CODES = [
  'profit_loss',
  'balance_sheet',
  'cash_flow',
  'trial_balance',
  'day_book',
  'ledger',
  'receivables',
  'payables',
  'pending_invoices',
  'inventory_books',
]

export const SENSITIVE_REPORT_PERMISSIONS = new Set([
  'profit_loss',
  'balance_sheet',
  'cash_flow',
  'trial_balance',
  'day_book',
  'ledger',
])

export const REPORT_LEGACY_FALLBACK = {
  profit_loss: 'financial',
  balance_sheet: 'financial',
  cash_flow: 'financial',
  trial_balance: 'financial',
  day_book: 'financial',
  ledger: 'financial',
  receivables: 'financial',
  payables: 'financial',
  pending_invoices: 'financial',
  inventory_books: 'inventory',
}

const PATH_TO_REPORT_PERMISSION = [
  ['/exception-reports/optional-vouchers', 'day_book'],
  ['/exception-reports/cancelled-vouchers', 'day_book'],
  ['/exception-reports/postdated-vouchers', 'day_book'],
  ['/exception-reports/negative-ledgers', 'ledger'],
  ['/exception-reports/negative-stock', 'inventory_books'],
  ['/exception-reports/overdue-receivables', 'receivables'],
  ['/exception-reports/overdue-payables', 'payables'],
  ['/profit-loss', 'profit_loss'],
  ['/group-summary', 'profit_loss'],
  ['/ratio-analysis', 'balance_sheet'],
  ['/balance-sheet', 'balance_sheet'],
  ['/cash-flow', 'cash_flow'],
  ['/funds-flow', 'cash_flow'],
  ['/trial-balance', 'trial_balance'],
  ['/tax-center', 'trial_balance'],
  ['/statutory', 'trial_balance'],
  ['/day-book', 'day_book'],
  ['/account-books/ledger', 'ledger'],
  ['/account-books', 'profit_loss'],
  ['/ledger', 'ledger'],
  ['/voucher', 'ledger'],
  ['/receivables', 'receivables'],
  ['/payables', 'payables'],
  ['/pending-invoices', 'pending_invoices'],
  ['/bill-allocations', 'pending_invoices'],
]

function matchesPathPrefix(path, prefix) {
  const lowerPath = path.toLowerCase()
  const lowerPrefix = prefix.toLowerCase()
  let startIndex = 0
  while (startIndex < lowerPath.length) {
    const idx = lowerPath.indexOf(lowerPrefix, startIndex)
    if (idx === -1) return false
    const nextChar = lowerPath[idx + lowerPrefix.length]
    if (nextChar === undefined || nextChar === '/') return true
    startIndex = idx + 1
  }
  return false
}

export function requiredPermission(pathname) {
  const path = (pathname || '/').split('?')[0].replace(/\/+$/, '') || '/'

  if (OPEN_PATHS.has(path) || path.startsWith('/settings/')) {
    return null
  }

  // Ledger drill-down inside Account Books loads full ledger vouchers
  // (/reports/ledger), so it must require the `ledger` permission.
  if (ACCOUNT_BOOKS_LEDGER_PATH.test(path)) {
    return 'ledger'
  }

  // Other Account Books sub-routes (including registers/:key/vouchers)
  // belong to the financial Account Books module, not inventory_books.
  // Account Books (including /reports/account-books/registers/:key/vouchers)
  // is a financial module, so match it before INVENTORY_PATH's /registers rule.
  if (ACCOUNT_BOOKS_PATH.test(path)) {
    return 'profit_loss'
  }

  if (INVENTORY_PATH.test(path)) {
    return 'inventory_books'
  }

  for (const [prefix, permCode] of PATH_TO_REPORT_PERMISSION) {
    if (matchesPathPrefix(path, prefix)) {
      return permCode
    }
  }

  return 'profit_loss'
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

  if (permissions.includes(permission)) {
    return true
  }

  const legacyFallback = REPORT_LEGACY_FALLBACK[permission]
  return Boolean(legacyFallback && permissions.includes(legacyFallback))
}

export function canOpen(user, pathname) {
  const clean = (pathname || '/').replace(/\/+$/, '') || '/'
  if (clean === '/') {
    const roles = Array.isArray(user?.roles) ? user.roles : []
    if (roles.includes('superadmin')) return true
    const perms = Array.isArray(user?.permissions) ? user.permissions : []
    return REPORT_PERMISSION_CODES.some((code) => perms.includes(code)) || perms.includes('financial')
  }
  const perm = requiredPermission(pathname)
  if (!hasPermission(user, perm)) {
    return false
  }
  if (perm && SENSITIVE_REPORT_PERMISSIONS.has(perm)) {
    const roles = Array.isArray(user?.roles) ? user.roles : []
    if (roles.includes('superadmin') || roles.includes('admin')) {
      return true
    }
    return hasPermission(user, 'sensitive_data')
  }
  return true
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
  ...REPORT_PERMISSION_CODES,
  'export',
  'sensitive_data',
]

export const PERMISSION_METADATA = {
  profit_loss: {
    scopeLabel: 'Report',
    fallbackDescription: 'Income and expenditure for the selected period.',
  },
  balance_sheet: {
    scopeLabel: 'Report',
    fallbackDescription: 'Assets and liabilities as on a given date.',
  },
  cash_flow: {
    scopeLabel: 'Report',
    fallbackDescription: 'Monthly cash inflow, outflow and net flow, as in Tally.',
  },
  trial_balance: {
    scopeLabel: 'Report',
    fallbackDescription: 'Ledger-wise debit and credit closing balances.',
  },
  day_book: {
    scopeLabel: 'Report',
    fallbackDescription: 'Every voucher of a period, day by day.',
  },
  ledger: {
    scopeLabel: 'Report',
    fallbackDescription: 'Voucher-wise entries for any ledger account.',
  },
  receivables: {
    scopeLabel: 'Report',
    fallbackDescription: 'Bills receivable and ageing by party.',
  },
  payables: {
    scopeLabel: 'Report',
    fallbackDescription: 'Bills payable and ageing by party.',
  },
  pending_invoices: {
    scopeLabel: 'Report',
    fallbackDescription: 'Invoices awaiting payment or approval.',
  },
  inventory_books: {
    scopeLabel: 'Report',
    fallbackDescription: 'Stock summary and registers, as in Tally.',
  },
  export: {
    scopeLabel: 'Download Module',
    fallbackDescription:
      'Download reports and AI Assistant results as PDF or Excel. Every download is logged.',
  },
  sensitive_data: {
    scopeLabel: 'Confidential Clearance',
    fallbackDescription:
      'Required together with Profit & Loss, Balance Sheet, Trial Balance, Day Book, or Ledger to view those reports and ask confidential AI questions.',
  },
}

export function getManageablePermissions(allPermissions) {
  const allowedSet = new Set(PERMISSION_DISPLAY_ORDER)
  return sortPermissionsForDisplay(
    (Array.isArray(allPermissions) ? allPermissions : []).filter((p) =>
      allowedSet.has(p?.permission_code)
    )
  )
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
  const financialReportCodes = REPORT_PERMISSION_CODES.filter(
    (c) => c !== 'inventory_books'
  )
  const hasSensitiveModule =
    perms.includes('financial') ||
    perms.includes('banking') ||
    perms.includes('tax') ||
    financialReportCodes.some((c) => perms.includes(c))
  const hasAnyModule =
    hasSensitiveModule ||
    perms.includes('inventory') ||
    perms.includes('inventory_books')

  if (hasSensitiveModule && !hasSensitive) {
    return {
      tone: 'warning',
      title: 'Sensitive Data Access required',
      message:
        'Confidential Reports (Profit & Loss, Balance Sheet, Cash Flow, Trial Balance, Day Book, Ledger) and confidential AI queries remain locked until Sensitive Data Access is assigned.',
    }
  }

  if (hasSensitive && !hasAnyModule) {
    return {
      tone: 'info',
      title: 'Report permission required',
      message:
        'Sensitive Data Access is a confidentiality clearance and works together with Report permissions such as Profit & Loss, Balance Sheet, Cash Flow, Trial Balance, Day Book, or Ledger.',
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
