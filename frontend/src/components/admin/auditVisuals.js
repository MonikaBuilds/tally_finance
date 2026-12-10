const ACTION_META = {
  LOGIN_SUCCESS: { label: 'Login Success', tone: 'blue', category: 'auth' },
  LOGIN_FAILED: { label: 'Login Failed', tone: 'rose', category: 'auth' },
  LOGIN_BLOCKED: { label: 'Login Blocked', tone: 'rose', category: 'auth' },
  LOGOUT: { label: 'Logout', tone: 'blue', category: 'auth' },
  PASSWORD_CHANGE: { label: 'Password Change', tone: 'purple', category: 'auth' },
  PASSWORD_RESET: { label: 'Password Reset', tone: 'purple', category: 'auth' },
  USER_CREATE: { label: 'User Created', tone: 'emerald', category: 'user_management' },
  USER_STATUS_CHANGE: { label: 'Status Changed', tone: 'amber', category: 'user_management' },
  USER_ROLE_CHANGE: { label: 'Role Changed', tone: 'amber', category: 'user_management' },
  USER_COMPANIES_UPDATE: { label: 'Company Access Updated', tone: 'amber', category: 'user_management' },
  PERMISSION_ASSIGN: { label: 'Permission Assigned', tone: 'purple', category: 'user_management' },
  PERMISSION_REMOVE: { label: 'Permission Removed', tone: 'purple', category: 'user_management' },
  USER_DELETE: { label: 'User Deleted', tone: 'rose', category: 'user_management' },
  COMPANY_SYNC: { label: 'Companies Synced', tone: 'emerald', category: 'user_management' },
  COMPANY_SWITCH: { label: 'Company Switched', tone: 'blue', category: 'auth' },
  REPORT_VIEW: { label: 'Report Viewed', tone: 'blue', category: 'reports' },
  REPORT_EXPORT: { label: 'Report Downloaded', tone: 'emerald', category: 'reports' },
  CHATBOT_QUERY: { label: 'AI Assistant Query', tone: 'purple', category: 'chatbot' },
  AUDIT_RETENTION_PRUNE: { label: 'Retention Prune', tone: 'muted', category: 'system' },
}

export const AUDIT_CATEGORIES = [
  { value: '', label: 'All Categories' },
  { value: 'login', label: 'Login & Auth' },
  { value: 'downloads', label: 'Downloads' },
  { value: 'user_management', label: 'User Management' },
  { value: 'add', label: 'Add' },
  { value: 'updated', label: 'Updated' },
  { value: 'delete', label: 'Delete' },
  { value: 'chatbot', label: 'AI Assistant' },
]

export function buildActionFilterOptions(backendActions = []) {
  const seen = new Set()
  const merged = []

  const addAction = (raw) => {
    const code = String(raw || '').trim().toUpperCase()
    if (!code || code === 'REPORT_VIEW' || seen.has(code)) return
    seen.add(code)
    merged.push({
      value: code,
      label: getActionMeta(code).label,
    })
  }

  if (Array.isArray(backendActions)) {
    backendActions.forEach(addAction)
  }
  Object.keys(ACTION_META).forEach(addAction)

  return merged.sort((a, b) => a.label.localeCompare(b.label))
}

const REPORT_LABELS = {
  'profit-loss': 'Profit & Loss',
  'balance-sheet': 'Balance Sheet',
  'trial-balance': 'Trial Balance',
  'group-summary': 'Group Summary',
  'day-book': 'Day Book',
  ledger: 'Ledger',
  ledgers: 'Ledger List',
  voucher: 'Voucher Detail',
  receivables: 'Receivables',
  payables: 'Payables',
  'pending-invoices': 'Pending Invoices',
  'bill-allocations': 'Bill Allocations',
  'stock-summary': 'Stock Summary',
  'stock-item': 'Stock Item',
  'stock-groups': 'Stock Groups',
  'stock-group-items': 'Stock Group Items',
  'stock-movement': 'Stock Movement',
  'stock-valuation': 'Stock Valuation',
  'negative-stock': 'Negative Stock',
  'inventory-voucher': 'Inventory Voucher',
  godowns: 'Godowns',
  'stock-categories': 'Stock Categories',
  'purchase-bills-pending': 'Purchase Bills Pending',
  'opening-stock': 'Opening Stock',
}

export function getActionMeta(action) {
  if (!action) {
    return { label: 'Activity', tone: 'muted', category: 'system' }
  }
  const key = String(action).trim().toUpperCase()
  if (ACTION_META[key]) {
    return ACTION_META[key]
  }
  const readable = key
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
  return { label: readable || key, tone: 'muted', category: 'system' }
}

export function getEventColorTone(action, result) {
  const normalizedResult = String(result || 'SUCCESS').trim().toUpperCase()
  if (normalizedResult !== 'SUCCESS') {
    return 'rose'
  }
  return getActionMeta(action).tone
}

export function getResultBadgeClass(result) {
  const normalized = String(result || '').trim().toUpperCase()
  if (normalized === 'SUCCESS') {
    return 'um-badge um-badge--emerald'
  }
  if (normalized === 'DENIED') {
    return 'um-badge um-badge--amber'
  }
  return 'um-badge um-badge--rose'
}

export function formatAuditTimestamp(isoString) {
  if (!isoString) {
    return '—'
  }
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) {
    return String(isoString)
  }
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function parseAuditDetails(detailsJson) {
  if (!detailsJson) {
    return null
  }
  if (typeof detailsJson === 'object') {
    return detailsJson
  }
  try {
    return JSON.parse(detailsJson)
  } catch {
    return { raw: String(detailsJson) }
  }
}

export function formatReadableResource(resource, detailsJson) {
  const parsed = parseAuditDetails(detailsJson)
  if (parsed?.report_name) {
    return parsed.format
      ? `${parsed.report_name} (${parsed.format})`
      : parsed.report_name
  }

  const path = String(resource || '').trim()
  if (!path) {
    return '—'
  }

  if (path.startsWith('/api/v1/chat/exports/') && path.endsWith('.xlsx')) {
    return 'AI Assistant Export (Excel)'
  }
  if (path.startsWith('/api/v1/dashboard/export/')) {
    const ext = path.split('/').pop()?.toLowerCase()
    const fmt = ext === 'pdf' ? 'PDF' : ext === 'xlsx' ? 'Excel' : ext?.toUpperCase()
    return fmt ? `Dashboard Summary (${fmt})` : 'Dashboard Summary'
  }
  if (path.startsWith('/api/v1/reports/')) {
    const parts = path.replace(/^\/+|\/+$/g, '').split('/')
    const isExport = parts.includes('export')
    const ext = isExport ? parts[parts.length - 1]?.toLowerCase() : null
    const fmt = ext === 'pdf' ? 'PDF' : ext === 'xlsx' ? 'Excel' : ext?.toUpperCase()
    const slug = [...parts]
      .reverse()
      .find((s) => !['export', 'pdf', 'xlsx', 'api', 'v1', 'reports'].includes(s))
    const label =
      (slug && REPORT_LABELS[slug]) ||
      (slug
        ? slug
            .split('-')
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(' ')
        : 'Financial Report')
    return fmt ? `${label} (${fmt})` : label
  }
  if (path === '/api/v1/auth/login') return 'Sign In'
  if (path === '/api/v1/auth/logout') return 'Sign Out'
  if (path === '/api/v1/auth/change-password') return 'Password Settings'
  if (path === '/api/v1/chat') return 'AI Financial Assistant'
  if (path === '/api/v1/admin/companies/sync') return 'Tally Company Sync'
  if (path.startsWith('/api/v1/admin/users')) return 'User Account'
  return path
}

export function formatActivityHeadline(item) {
  if (!item) return 'Activity'
  const act = String(item.action || '').toUpperCase()
  const parsed = parseAuditDetails(item.details_json)
  const target = parsed?.target_username ? `@${parsed.target_username}` : null
  const resourceName = formatReadableResource(item.resource, parsed)

  switch (act) {
    case 'LOGIN_SUCCESS':
      return 'Signed in to Tally Finance'
    case 'LOGIN_FAILED':
      return 'Failed sign-in attempt'
    case 'LOGIN_BLOCKED':
      return 'Sign-in blocked due to repeated failures'
    case 'LOGOUT':
      return 'Signed out of workspace'
    case 'PASSWORD_CHANGE':
      return item.result === 'SUCCESS'
        ? 'Changed account password'
        : 'Failed password change attempt'
    case 'PASSWORD_RESET':
      return target ? `Reset password for ${target}` : 'Reset user password'
    case 'USER_CREATE':
      return target ? `Created user account ${target}` : 'Created user account'
    case 'USER_STATUS_CHANGE':
      if (parsed && typeof parsed.is_active === 'boolean') {
        return `${parsed.is_active ? 'Activated' : 'Deactivated'} ${target || 'user account'}`
      }
      return target ? `Updated status for ${target}` : 'Updated user status'
    case 'USER_ROLE_CHANGE':
      return target
        ? `Updated role for ${target} to ${parsed?.role_name || 'new role'}`
        : 'Updated user role'
    case 'USER_COMPANIES_UPDATE':
      return target ? `Updated company access for ${target}` : 'Updated company access'
    case 'PERMISSION_ASSIGN':
      return `Granted ${parsed?.permission_code || 'module'} permission${target ? ` to ${target}` : ''}`
    case 'PERMISSION_REMOVE':
      return `Revoked ${parsed?.permission_code || 'module'} permission${target ? ` from ${target}` : ''}`
    case 'USER_DELETE':
      return target ? `Deleted user account ${target}` : 'Deleted user account'
    case 'COMPANY_SYNC':
      return 'Synced companies from Tally'
    case 'COMPANY_SWITCH':
      return parsed?.company
        ? `Switched company to ${parsed.company}`
        : 'Switched active company'
    case 'REPORT_VIEW':
      return `Viewed ${resourceName}`
    case 'REPORT_EXPORT':
      return `Downloaded ${resourceName}`
    case 'CHATBOT_QUERY':
      return 'Asked AI Financial Assistant'
    default:
      return getActionMeta(act).label
  }
}

export function extractBeforeAfterChanges(item) {
  if (!item) return []
  const act = String(item.action || '').toUpperCase()
  const parsed = parseAuditDetails(item.details_json)
  if (!parsed || typeof parsed !== 'object') {
    return []
  }

  const changes = []

  if (act === 'USER_ROLE_CHANGE' && parsed.role_name) {
    const prev = Array.isArray(parsed.previous_roles) && parsed.previous_roles.length > 0
      ? parsed.previous_roles.join(', ')
      : 'None'
    changes.push({
      field: 'Role',
      before: prev,
      after: parsed.role_name,
    })
  }

  if (act === 'USER_STATUS_CHANGE' && typeof parsed.is_active === 'boolean') {
    changes.push({
      field: 'Account Status',
      before: parsed.is_active ? 'Inactive' : 'Active',
      after: parsed.is_active ? 'Active' : 'Inactive',
    })
  }

  if (act === 'PERMISSION_ASSIGN' && parsed.permission_code) {
    changes.push({
      field: 'Permission',
      before: 'Not assigned',
      after: parsed.permission_code,
    })
  }

  if (act === 'PERMISSION_REMOVE' && parsed.permission_code) {
    changes.push({
      field: 'Permission',
      before: parsed.permission_code,
      after: 'Removed',
    })
  }

  if (act === 'USER_COMPANIES_UPDATE' && Array.isArray(parsed.companies)) {
    changes.push({
      field: 'Assigned Companies',
      before: 'Previous list',
      after: parsed.companies.join(', ') || 'None',
    })
  }

  if (act === 'USER_CREATE') {
    if (parsed.role_name) {
      changes.push({ field: 'Role', before: '—', after: parsed.role_name })
    }
    if (Array.isArray(parsed.companies)) {
      changes.push({
        field: 'Companies',
        before: '—',
        after: parsed.companies.join(', '),
      })
    }
  }

  if (act === 'PASSWORD_CHANGE' && item.result === 'SUCCESS') {
    changes.push({
      field: 'Password',
      before: '••••••••',
      after: 'Updated (8–16 char policy)',
    })
  }

  if (act === 'PASSWORD_RESET') {
    changes.push({
      field: 'Password',
      before: '••••••••',
      after: 'Reset (change required on login)',
    })
  }

  return changes
}

export function summarizeAuditDetails(detailsJson, action = '', resource = '') {
  const parsed = parseAuditDetails(detailsJson)
  const act = String(action || '').toUpperCase()

  if (act === 'REPORT_EXPORT') {
    const name = formatReadableResource(resource, parsed)
    return `Downloaded ${name}`
  }
  if (act === 'REPORT_VIEW') {
    const name = formatReadableResource(resource, parsed)
    return `Viewed ${name}`
  }
  if (!parsed || typeof parsed !== 'object') {
    return '—'
  }
  if (parsed.target_username && parsed.permission_code) {
    return `@${parsed.target_username} · ${parsed.permission_code}`
  }
  if (parsed.target_username && parsed.role_name) {
    return `@${parsed.target_username} · ${parsed.role_name}`
  }
  if (parsed.target_username) {
    return `@${parsed.target_username}`
  }
  if (parsed.question_preview) {
    return parsed.question_preview
  }
  if (parsed.reason) {
    return parsed.reason
  }
  if (parsed.intent) {
    return `Intent: ${parsed.intent}`
  }
  if (Array.isArray(parsed.companies) && parsed.companies.length > 0) {
    return parsed.companies.join(', ')
  }
  if (parsed.status_code) {
    return `HTTP ${parsed.status_code}`
  }
  const entries = Object.entries(parsed)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .slice(0, 2)
  if (entries.length === 0) {
    return '—'
  }
  return entries
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`)
    .join(' · ')
}

export function buildAuditQueryString(filters = {}) {
  const params = new URLSearchParams()
  const entries = [
    ['page', filters.page],
    ['page_size', filters.pageSize],
    ['q', filters.q?.trim()],
    ['category', filters.category],
    ['username', filters.username],
    ['action', filters.action],
    ['company', filters.company],
    ['result', filters.result],
    ['from_date', filters.fromDate],
    ['to_date', filters.toDate],
    ['sort_by', filters.sortBy],
    ['sort_dir', filters.sortDir],
  ]

  for (const [key, value] of entries) {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value))
    }
  }
  return params.toString()
}
