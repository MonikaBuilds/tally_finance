import test from 'node:test'
import assert from 'node:assert/strict'

// sessionStorage stand-in for Node. Object.keys() must list stored keys,
// exactly like the browser's Storage object does.
class MockSessionStorage {
  getItem(key) {
    return Object.prototype.hasOwnProperty.call(this, key) ? this[key] : null
  }
  setItem(key, value) {
    this[key] = String(value)
  }
  removeItem(key) {
    delete this[key]
  }
}

globalThis.sessionStorage = new MockSessionStorage()

const {
  requiredPermission,
  hasPermission,
  canOpen,
  getVisibleNavSections,
  sortPermissionsForDisplay,
  getUserPermissionNotice,
  formatPermissionBadges,
  filterAdminUsers,
  diffPermissionChanges,
  getUserRoleTier,
  canActorManageTarget,
  formatCompanySummary,
} = await import('../src/utils/permissions.js')
const { loadChatHistory, saveChatHistory, clearChatHistory } = await import('../src/utils/chatHistory.js')

test('pages map to the permission the backend enforces', () => {
  assert.equal(requiredPermission('/'), 'profit_loss')
  assert.equal(requiredPermission('/reports/profit-loss'), 'profit_loss')
  assert.equal(requiredPermission('/reports/balance-sheet'), 'balance_sheet')
  assert.equal(requiredPermission('/reports/trial-balance'), 'trial_balance')
  assert.equal(requiredPermission('/reports/day-book'), 'day_book')
  assert.equal(requiredPermission('/reports/ledger'), 'ledger')
  assert.equal(requiredPermission('/reports/receivables'), 'receivables')
  assert.equal(requiredPermission('/reports/payables'), 'payables')
  assert.equal(requiredPermission('/reports/pending-invoices'), 'pending_invoices')
  assert.equal(requiredPermission('/reports/inventory'), 'inventory_books')
  assert.equal(requiredPermission('/reports/stock-item-vouchers'), 'inventory_books')
  assert.equal(requiredPermission('/reports/godowns/Main'), 'inventory_books')
  assert.equal(requiredPermission('/reports/trial-balance/opening-stock'), 'inventory_books')
  assert.equal(requiredPermission('/reports/registers/stock-journal/vouchers'), 'inventory_books')
  assert.equal(requiredPermission('/reports/account-books'), 'profit_loss')
  assert.equal(requiredPermission('/reports/account-books/registers/contra/vouchers'), 'profit_loss')
  assert.equal(
    requiredPermission('/reports/account-books/registers/sales/vouchers?from=2025-05-01&to=2025-05-31'),
    'profit_loss'
  )
  assert.equal(requiredPermission('/reports/voucher'), 'ledger')
  assert.equal(requiredPermission('/chatbot'), null)
  assert.equal(requiredPermission('/reports/'), null)
})

test('account books register vouchers require profit_loss + sensitive_data, not inventory_books', () => {
  const financeUser = { roles: ['user'], permissions: ['profit_loss', 'sensitive_data'] }
  assert.equal(canOpen(financeUser, '/reports/account-books'), true)
  assert.equal(canOpen(financeUser, '/reports/account-books/registers/contra/vouchers'), true)
  assert.equal(canOpen(financeUser, '/reports/registers/stock-journal/vouchers'), false)

  const financeWithoutSensitive = { roles: ['user'], permissions: ['profit_loss'] }
  assert.equal(canOpen(financeWithoutSensitive, '/reports/account-books/registers/contra/vouchers'), false)

  const inventoryClerk = { roles: ['user'], permissions: ['inventory_books'] }
  assert.equal(canOpen(inventoryClerk, '/reports/account-books/registers/contra/vouchers'), false)
  assert.equal(canOpen(inventoryClerk, '/reports/registers/stock-journal/vouchers'), true)
})

test('inventory-only users cannot open financial pages', () => {
  const user = { roles: ['user'], permissions: ['inventory'] }
  assert.equal(canOpen(user, '/reports/profit-loss'), false)
  assert.equal(canOpen(user, '/'), false)
  assert.equal(canOpen(user, '/reports/inventory'), true)
  assert.equal(canOpen(user, '/chatbot'), true)
})

test('per-report permissions allow selective report access while preserving legacy fallback', () => {
  const selective = { roles: ['user'], permissions: ['receivables', 'pending_invoices'] }
  assert.equal(canOpen(selective, '/reports/receivables'), true)
  assert.equal(canOpen(selective, '/reports/pending-invoices'), true)
  assert.equal(canOpen(selective, '/reports/profit-loss'), false)
  assert.equal(canOpen(selective, '/'), true)

  const legacyFinancialNoSensitive = { roles: ['user'], permissions: ['financial'] }
  assert.equal(canOpen(legacyFinancialNoSensitive, '/reports/profit-loss'), false)
  assert.equal(canOpen(legacyFinancialNoSensitive, '/reports/day-book'), false)

  const legacyFinancial = { roles: ['user'], permissions: ['financial', 'sensitive_data'] }
  assert.equal(canOpen(legacyFinancial, '/reports/profit-loss'), true)
  assert.equal(canOpen(legacyFinancial, '/reports/day-book'), true)
  assert.equal(canOpen(legacyFinancial, '/reports/inventory'), false)
})

test('superadmin can open everything', () => {
  assert.equal(hasPermission({ roles: ['superadmin'], permissions: [] }, 'inventory'), true)
})

test('missing user data denies protected pages', () => {
  assert.equal(canOpen(null, '/reports/profit-loss'), false)
  assert.equal(canOpen(null, '/chatbot'), true)
})

test('chat history is kept per company and survives navigation', () => {
  const messages = [{ role: 'user', content: 'What are my receivables?' }]
  saveChatHistory('ABC Pvt Ltd', 'session-1', messages)

  assert.deepEqual(loadChatHistory('ABC Pvt Ltd'), { sessionId: 'session-1', messages })
  assert.equal(loadChatHistory('Other Co'), null)
})

test('chat history keeps only the newest 100 messages', () => {
  const many = Array.from({ length: 150 }, (_, i) => ({ role: 'user', content: String(i) }))
  saveChatHistory('ABC Pvt Ltd', 'session-2', many)

  const stored = loadChatHistory('ABC Pvt Ltd')
  assert.equal(stored.messages.length, 100)
  assert.equal(stored.messages[0].content, '50')
})

test('logout clears every stored conversation', () => {
  saveChatHistory('ABC Pvt Ltd', 's', [{ role: 'user', content: 'x' }])
  saveChatHistory('Other Co', 's', [{ role: 'user', content: 'y' }])

  clearChatHistory()

  assert.equal(loadChatHistory('ABC Pvt Ltd'), null)
  assert.equal(loadChatHistory('Other Co'), null)
})

test('corrupt stored history starts a fresh conversation', () => {
  sessionStorage.setItem('tfi.chat:ABC Pvt Ltd', '{not json')
  assert.equal(loadChatHistory('ABC Pvt Ltd'), null)
})

test('sidebar hides Reports section when user lacks financial and inventory permissions', () => {
  const sampleSections = [
    {
      label: 'Overview',
      links: [{ to: '/' }, { to: '/chatbot' }],
    },
    {
      label: 'Reports',
      links: [{ to: '/reports/profit-loss' }, { to: '/reports/inventory' }],
    },
    {
      label: 'System',
      links: [{ to: '/tally-status' }, { to: '/admin/users' }],
    },
  ]

  const userWithFinancial = { roles: ['user'], permissions: ['financial', 'sensitive_data'] }
  const visibleA = getVisibleNavSections(sampleSections, userWithFinancial)
  assert.deepEqual(visibleA.map((s) => s.label), ['Overview', 'Reports', 'System'])
  assert.deepEqual(visibleA.find((s) => s.label === 'Reports').links.map((l) => l.to), ['/reports/profit-loss'])
  assert.deepEqual(visibleA.find((s) => s.label === 'System').links.map((l) => l.to), ['/tally-status'])

  const userWithoutReports = { roles: ['user'], permissions: [] }
  const visibleB = getVisibleNavSections(sampleSections, userWithoutReports)
  assert.deepEqual(visibleB.map((s) => s.label), ['Overview', 'System'])
  assert.equal(visibleB.find((s) => s.label === 'Reports'), undefined)
  assert.deepEqual(visibleB.find((s) => s.label === 'Overview').links.map((l) => l.to), ['/chatbot'])
  assert.deepEqual(visibleB.find((s) => s.label === 'System').links.map((l) => l.to), ['/tally-status'])

  const adminUser = { roles: ['admin'], permissions: [] }
  const visibleAdmin = getVisibleNavSections(sampleSections, adminUser)
  assert.deepEqual(
    visibleAdmin.find((s) => s.label === 'System').links.map((l) => l.to),
    ['/tally-status', '/admin/users']
  )
})

test('permission sorting places reports before Sensitive Data Access and flags missing clearance', () => {
  const unordered = [
    { permission_code: 'sensitive_data', permission_name: 'Sensitive Data Access' },
    { permission_code: 'inventory_books', permission_name: 'Inventory Books' },
    { permission_code: 'profit_loss', permission_name: 'Profit & Loss' },
    { permission_code: 'trial_balance', permission_name: 'Trial Balance' },
    { permission_code: 'balance_sheet', permission_name: 'Balance Sheet' },
  ]
  const ordered = sortPermissionsForDisplay(unordered)
  assert.deepEqual(
    ordered.map((p) => p.permission_code),
    ['profit_loss', 'balance_sheet', 'trial_balance', 'inventory_books', 'sensitive_data']
  )

  const mansiPartial = { roles: ['user'], permissions: ['profit_loss', 'inventory_books'] }
  const warningNotice = getUserPermissionNotice(mansiPartial)
  assert.equal(warningNotice.tone, 'warning')
  assert.match(warningNotice.message, /Sensitive Data Access/)

  const mansiFull = { roles: ['user'], permissions: ['profit_loss', 'inventory_books', 'sensitive_data'] }
  assert.equal(getUserPermissionNotice(mansiFull), null)

  const sensitiveOnly = { roles: ['user'], permissions: ['sensitive_data'] }
  const infoNotice = getUserPermissionNotice(sensitiveOnly)
  assert.equal(infoNotice.tone, 'info')

  const adminPartial = { roles: ['admin'], permissions: ['profit_loss'] }
  assert.equal(getUserPermissionNotice(adminPartial), null)
})

test('user management helpers format badges, filter users, and diff permission changes', () => {
  const allPerms = [
    { permission_code: 'profit_loss', permission_name: 'Profit & Loss' },
    { permission_code: 'balance_sheet', permission_name: 'Balance Sheet' },
    { permission_code: 'trial_balance', permission_name: 'Trial Balance' },
    { permission_code: 'inventory_books', permission_name: 'Inventory Books' },
    { permission_code: 'sensitive_data', permission_name: 'Sensitive Data Access' },
  ]

  // 2 visible + +2 more
  const summary4 = formatPermissionBadges(
    ['profit_loss', 'balance_sheet', 'trial_balance', 'inventory_books'],
    allPerms,
    2
  )
  assert.equal(summary4.allGranted, false)
  assert.deepEqual(
    summary4.visible.map((p) => p.permission_code),
    ['profit_loss', 'balance_sheet']
  )
  assert.equal(summary4.extraCount, 2)

  // All 5 permissions collapses cleanly to All Permissions
  const summary5 = formatPermissionBadges(
    ['profit_loss', 'balance_sheet', 'trial_balance', 'inventory_books', 'sensitive_data'],
    allPerms,
    2
  )
  assert.equal(summary5.allGranted, true)

  // Search, role, and status filters
  const users = [
    { username: 'admin', roles: ['admin', 'superadmin'], is_active: true },
    { username: 'mansi', roles: ['user'], is_active: true },
    { username: 'ravi', roles: ['user'], is_active: false },
  ]
  assert.deepEqual(
    filterAdminUsers(users, { search: 'man', role: 'user', status: 'active' }).map((u) => u.username),
    ['mansi']
  )
  assert.deepEqual(
    filterAdminUsers(users, { status: 'inactive' }).map((u) => u.username),
    ['ravi']
  )

  // Permission draft diffing
  const diff = diffPermissionChanges(
    ['financial', 'inventory'],
    ['financial', 'sensitive_data']
  )
  assert.equal(diff.hasChanges, true)
  assert.deepEqual(diff.toAssign, ['sensitive_data'])
  assert.deepEqual(diff.toRemove, ['inventory'])

  // Role hierarchy checks
  const superadminActor = { user_id: 'sa-1', roles: ['superadmin', 'admin'] }
  const adminActor = { user_id: 'ad-1', roles: ['admin'] }
  const superadminTarget = { user_id: 'sa-2', roles: ['superadmin'] }
  const adminTarget = { user_id: 'ad-2', roles: ['admin'] }
  const userTarget = { user_id: 'u-1', roles: ['user'] }

  // Superadmin target can NEVER be modified or have permissions assigned
  const saOnSa = canActorManageTarget(superadminActor, superadminTarget)
  assert.equal(saOnSa.isSuperadminTarget, true)
  assert.equal(saOnSa.canManagePermissions, false)
  assert.equal(saOnSa.canEdit, false)
  assert.equal(saOnSa.canToggleStatus, false)
  assert.equal(saOnSa.canView, true)
  assert.equal(
    formatPermissionBadges([], allPerms, 2, superadminTarget).fullAccess,
    true
  )

  // Superadmin CAN manage Admin & User, but NOT self
  assert.equal(canActorManageTarget(superadminActor, adminTarget).canManagePermissions, true)
  assert.equal(canActorManageTarget(superadminActor, userTarget).canManagePermissions, true)
  assert.equal(canActorManageTarget(superadminActor, superadminActor).canEdit, false)

  // Admin CAN manage User, CANNOT manage Admin or Superadmin or self
  assert.equal(canActorManageTarget(adminActor, userTarget).canManagePermissions, true)
  assert.equal(canActorManageTarget(adminActor, adminTarget).canManagePermissions, false)
  assert.equal(canActorManageTarget(adminActor, superadminTarget).canManagePermissions, false)
  assert.equal(canActorManageTarget(adminActor, adminActor).canEdit, false)
  assert.equal(getUserRoleTier(superadminActor), 'superadmin')
  assert.equal(getUserRoleTier(adminActor), 'admin')
  assert.equal(getUserRoleTier(userTarget), 'user')

  // Company summary formatting
  assert.deepEqual(formatCompanySummary(['ABC Pvt Ltd'], userTarget), {
    label: 'ABC Pvt Ltd',
    title: 'ABC Pvt Ltd',
    count: 1,
  })
  assert.deepEqual(formatCompanySummary(['ABC Pvt Ltd', 'XYZ Corp'], userTarget), {
    label: '2 Companies',
    title: 'ABC Pvt Ltd, XYZ Corp',
    count: 2,
  })
  assert.deepEqual(formatCompanySummary([], superadminTarget), {
    label: 'All Companies',
    title: 'All Companies',
    count: 0,
  })
  assert.deepEqual(formatCompanySummary([], userTarget), {
    label: 'No company',
    title: 'No companies assigned',
    count: 0,
  })
})
