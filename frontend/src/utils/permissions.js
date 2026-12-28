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

const ACCOUNT_BOOKS_PATH = /(?:^|\/)account-books(?:\/|$)/i
const EXCEPTION_REPORTS_PATH = /(?:^|\/)exception-reports(?:\/|$)/i
const INVENTORY_PATH = /(?:inventory|stock|godown|location)|(?:^|\/)registers(?:\/|$)/i

export const REPORT_PERMISSION_CODES = [
  'profit_loss',
  'balance_sheet',
  'cash_flow',
  'funds_flow',
  'ratio_analysis',
  'trial_balance',
  'tax_center',
  'day_book',
  'account_books',
  'ledger',
  'receivables',
  'payables',
  'pending_invoices',
  'exception_reports',
  'inventory_books',
]

export const SENSITIVE_REPORT_PERMISSIONS = new Set([
  'profit_loss',
  'balance_sheet',
  'cash_flow',
  'funds_flow',
  'ratio_analysis',
  'trial_balance',
  'tax_center',
  'day_book',
  'account_books',
  'ledger',
  'exception_reports',
])

export const REPORT_LEGACY_FALLBACK = {
  profit_loss: 'financial',
  balance_sheet: 'financial',
  cash_flow: 'financial',
  funds_flow: 'financial',
  ratio_analysis: 'financial',
  trial_balance: 'financial',
  tax_center: 'financial',
  day_book: 'financial',
  account_books: 'financial',
  ledger: 'financial',
  receivables: 'financial',
  payables: 'financial',
  pending_invoices: 'financial',
  exception_reports: 'financial',
  inventory_books: 'inventory',
}

const PATH_TO_REPORT_PERMISSION = [
  ['/exception-reports', 'exception_reports'],
  ['/profit-loss', 'profit_loss'],
  ['/group-summary', ['profit_loss', 'account_books', 'balance_sheet', 'ratio_analysis']],
  ['/ratio-analysis', 'ratio_analysis'],
  ['/balance-sheet', 'balance_sheet'],
  ['/cash-flow', 'cash_flow'],
  ['/funds-flow', 'funds_flow'],
  ['/trial-balance', 'trial_balance'],
  ['/tax-center', 'tax_center'],
  ['/statutory', 'trial_balance'],
  ['/day-book', 'day_book'],
  ['/account-books', 'account_books'],
  ['/ledger', 'ledger'],
  ['/voucher', ['ledger', 'account_books', 'cash_flow', 'funds_flow', 'day_book', 'exception_reports']],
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

export function acceptedPermissions(pathname) {
  const path = (pathname || '/').split('?')[0].replace(/\/+$/, '') || '/'

  if (OPEN_PATHS.has(path) || path.startsWith('/settings/')) {
    return []
  }

  // Exception Reports (including /negative-stock, /overdue-receivables, etc.)
  // belongs to `exception_reports`, matched before INVENTORY_PATH's `stock` rule.
  if (EXCEPTION_REPORTS_PATH.test(path)) {
    return ['exception_reports']
  }

  // Account Books (all tabs + register/ledger drill-downs inside Account Books)
  // belongs to its own `account_books` module, matched before INVENTORY_PATH.
  if (ACCOUNT_BOOKS_PATH.test(path)) {
    return ['account_books']
  }

  if (INVENTORY_PATH.test(path)) {
    return ['inventory_books']
  }

  for (const [prefix, permCode] of PATH_TO_REPORT_PERMISSION) {
    if (matchesPathPrefix(path, prefix)) {
      return Array.isArray(permCode) ? permCode : [permCode]
    }
  }

  return ['profit_loss']
}

export function requiredPermission(pathname) {
  const accepted = acceptedPermissions(pathname)
  return accepted.length > 0 ? accepted[0] : null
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
  const accepted = acceptedPermissions(pathname)
  if (accepted.length === 0) {
    return true
  }
  const roles = Array.isArray(user?.roles) ? user.roles : []
  const isPrivileged = roles.includes('superadmin') || roles.includes('admin')
  const hasSensitive = isPrivileged || hasPermission(user, 'sensitive_data')

  return accepted.some((perm) => {
    if (!hasPermission(user, perm)) {
      return false
    }
    if (SENSITIVE_REPORT_PERMISSIONS.has(perm)) {
      return hasSensitive
    }
    return true
  })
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
  funds_flow: {
    scopeLabel: 'Report',
    fallbackDescription: 'Monthly working capital and the sources and applications behind it, as in Tally.',
  },
  ratio_analysis: {
    scopeLabel: 'Report',
    fallbackDescription: 'Working capital, principal groups and the ratios Tally derives from them.',
  },
  trial_balance: {
    scopeLabel: 'Report',
    fallbackDescription: 'Ledger-wise debit and credit closing balances.',
  },
  tax_center: {
    scopeLabel: 'Report',
    fallbackDescription: 'GST Input/Output summary, net liability, and TDS ledgers from Tally.',
  },
  day_book: {
    scopeLabel: 'Report',
    fallbackDescription: 'Every voucher of a period, day by day.',
  },
  account_books: {
    scopeLabel: 'Report',
    fallbackDescription: 'Cash/Bank books, ledgers, group summary, group vouchers, and registers.',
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
  exception_reports: {
    scopeLabel: 'Report',
    fallbackDescription: 'Optional, cancelled, post-dated vouchers, negative ledgers/stock, and overdue bills.',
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
      'Required together with confidential Report permissions (Profit & Loss, Balance Sheet, Cash Flow, Funds Flow, Ratio Analysis, Trial Balance, GST & TDS Tax Center, Day Book, Account Books, Ledger, Exception Reports) to view those reports and ask confidential AI questions.',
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
  const hasSensitiveModule =
    perms.includes('financial') ||
    perms.includes('banking') ||
    perms.includes('tax') ||
    Array.from(SENSITIVE_REPORT_PERMISSIONS).some((c) => perms.includes(c))
  const hasAnyModule =
    hasSensitiveModule ||
    perms.includes('inventory') ||
    REPORT_PERMISSION_CODES.some((c) => perms.includes(c))

  if (hasSensitiveModule && !hasSensitive) {
    return {
      tone: 'warning',
      title: 'Sensitive Data Access required',
      message:
        'Confidential Reports (Profit & Loss, Balance Sheet, Cash Flow, Funds Flow, Ratio Analysis, Trial Balance, GST & TDS Tax Center, Day Book, Account Books, Ledger, and Exception Reports) and confidential AI queries remain locked until Sensitive Data Access is assigned.',
    }
  }

  if (hasSensitive && !hasAnyModule) {
    return {
      tone: 'info',
      title: 'Report permission required',
      message:
        'Sensitive Data Access is a confidentiality clearance and works together with Report permissions such as Profit & Loss, Balance Sheet, Account Books, Day Book, or Ledger.',
    }
  }

  return null
}

export const REPORT_PERMISSION_GROUPS = [
  {
    key: 'financial-statements',
    label: 'Financial Statements',
    codes: [
      'profit_loss',
      'balance_sheet',
      'cash_flow',
      'funds_flow',
      'ratio_analysis',
      'trial_balance',
      'tax_center',
    ],
  },
  {
    key: 'books-registers',
    label: 'Books & Registers',
    codes: ['day_book', 'account_books', 'ledger'],
  },
  {
    key: 'outstanding-bills',
    label: 'Outstanding & Bills',
    codes: ['receivables', 'payables', 'pending_invoices'],
  },
  {
    key: 'exception-reports',
    label: 'Exception Reports',
    codes: ['exception_reports'],
  },
  {
    key: 'inventory',
    label: 'Inventory',
    codes: ['inventory_books'],
  },
]

export function groupReportPermissions(reportPermissions) {
  const list = Array.isArray(reportPermissions) ? reportPermissions : []
  const byCode = new Map(list.map((p) => [p?.permission_code, p]))
  const assignedCodes = new Set()

  const groups = REPORT_PERMISSION_GROUPS.map((group) => {
    const items = group.codes
      .map((code) => byCode.get(code))
      .filter(Boolean)
    items.forEach((p) => assignedCodes.add(p.permission_code))
    return {
      key: group.key,
      label: group.label,
      items,
    }
  }).filter((g) => g.items.length > 0)

  const remainder = list.filter((p) => !assignedCodes.has(p?.permission_code))
  if (remainder.length > 0) {
    groups.push({
      key: 'other-reports',
      label: 'Other Reports',
      items: remainder,
    })
  }

  return groups
}

export const PERMISSION_ROLE_PRESETS = [
  {
    key: 'full_accountant',
    label: 'Full Accountant',
    description: 'All reports with confidential clearance and exports',
    codes: [...REPORT_PERMISSION_CODES, 'sensitive_data', 'export'],
  },
  {
    key: 'audit_tax',
    label: 'Audit & Tax',
    description: 'Core financial statements, books, tax center, and exceptions',
    codes: [
      'profit_loss',
      'balance_sheet',
      'trial_balance',
      'tax_center',
      'day_book',
      'account_books',
      'ledger',
      'exception_reports',
      'sensitive_data',
    ],
  },
  {
    key: 'billing_clerk',
    label: 'AR / AP Billing',
    description: 'Receivables, payables, and pending invoices only',
    codes: ['receivables', 'payables', 'pending_invoices'],
  },
  {
    key: 'inventory_clerk',
    label: 'Inventory Only',
    description: 'Stock summary and inventory registers only',
    codes: ['inventory_books'],
  },
]

export function applyPermissionPreset(
  presetCodes,
  manageablePermissions,
  { isAdminTarget = false, currentDraftCodes = [] } = {}
) {
  const allowedSet = new Set(
    (Array.isArray(manageablePermissions) ? manageablePermissions : [])
      .map((p) => p?.permission_code)
      .filter(Boolean)
  )
  const preserved = (Array.isArray(currentDraftCodes) ? currentDraftCodes : [])
    .filter(
      (code) =>
        code &&
        (!allowedSet.has(code) || (isAdminTarget && code === 'sensitive_data'))
    )
  const nextManageable = (Array.isArray(presetCodes) ? presetCodes : []).filter(
    (code) => {
      if (!allowedSet.has(code)) return false
      if (isAdminTarget && code === 'sensitive_data') return false
      return true
    }
  )
  return Array.from(new Set([...preserved, ...nextManageable]))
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
