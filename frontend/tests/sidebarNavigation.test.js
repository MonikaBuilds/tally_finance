import test from 'node:test'
import assert from 'node:assert/strict'

import { ALL_REPORTS } from '../src/reportsConfig.js'
import { REPORT_CATEGORIES } from '../src/components/layout/navigation/reportGroupsConfig.js'
import {
  buildGroupedReportSections,
  findActiveCategoryKey,
  isPathInGroup,
  toggleCategoryKey,
  readExpandedGroups,
  writeExpandedGroups,
} from '../src/components/layout/navigation/navigationUtils.js'

const fakeStorage = () => {
  const store = new Map()
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    clear: () => store.clear(),
  }
}

test('REPORT_CATEGORIES covers every report in ALL_REPORTS without duplicates', () => {
  const configuredRoutes = REPORT_CATEGORIES.flatMap((c) => c.routes)
  assert.equal(
    new Set(configuredRoutes).size,
    configuredRoutes.length,
    'Duplicate routes found in REPORT_CATEGORIES'
  )

  const expectedRoutes = ALL_REPORTS.map((r) => r.to)
  for (const route of expectedRoutes) {
    assert.ok(
      configuredRoutes.includes(route),
      `Missing report route in REPORT_CATEGORIES: ${route}`
    )
  }
})

test('buildGroupedReportSections filters by visible links and hides empty categories', () => {
  const visibleLinks = [
    { to: '/reports/profit-loss', label: 'Profit & Loss' },
    { to: '/reports/day-book', label: 'Day Book' },
    { to: '/reports/custom-new-report', label: 'Custom Report' },
  ]

  const grouped = buildGroupedReportSections(visibleLinks, REPORT_CATEGORIES)
  assert.deepEqual(
    grouped.map((g) => g.key),
    ['financial-statements', 'books-registers', 'other-reports']
  )
  assert.deepEqual(
    grouped[0].links.map((l) => l.to),
    ['/reports/profit-loss']
  )
  assert.deepEqual(
    grouped[1].links.map((l) => l.to),
    ['/reports/day-book']
  )
  assert.deepEqual(
    grouped[2].links.map((l) => l.to),
    ['/reports/custom-new-report']
  )
})

test('findActiveCategoryKey and isPathInGroup match top-level and drill-down routes', () => {
  const allLinks = ALL_REPORTS.map((r) => ({ to: r.to, label: r.label }))
  const groups = buildGroupedReportSections(allLinks, REPORT_CATEGORIES)

  assert.equal(findActiveCategoryKey(groups, '/reports/profit-loss'), 'financial-statements')
  assert.equal(findActiveCategoryKey(groups, '/reports/balance-sheet/group'), 'financial-statements')
  assert.equal(findActiveCategoryKey(groups, '/reports/cash-flow/summary'), 'financial-statements')
  assert.equal(findActiveCategoryKey(groups, '/reports/account-books/ledger'), 'books-registers')
  assert.equal(findActiveCategoryKey(groups, '/reports/voucher'), 'books-registers')
  assert.equal(findActiveCategoryKey(groups, '/reports/receivables'), 'outstanding-bills')
  assert.equal(findActiveCategoryKey(groups, '/reports/stock-item-monthly'), 'inventory')
  assert.equal(findActiveCategoryKey(groups, '/'), null)

  const booksGroup = groups.find((g) => g.key === 'books-registers')
  assert.equal(isPathInGroup(booksGroup, '/reports/account-books/group-vouchers'), true)
  assert.equal(isPathInGroup(booksGroup, '/reports/profit-loss'), false)
})

test('toggleCategoryKey and localStorage helpers handle persistence safely', () => {
  assert.deepEqual(toggleCategoryKey(['financial-statements'], 'books-registers'), [
    'financial-statements',
    'books-registers',
  ])
  assert.deepEqual(toggleCategoryKey(['financial-statements', 'books-registers'], 'financial-statements'), [
    'books-registers',
  ])

  const prevStorage = globalThis.localStorage
  globalThis.localStorage = fakeStorage()
  try {
    assert.deepEqual(readExpandedGroups('test.key', ['financial-statements']), ['financial-statements'])
    writeExpandedGroups('test.key', ['books-registers', 'inventory'])
    assert.deepEqual(readExpandedGroups('test.key', []), ['books-registers', 'inventory'])

    globalThis.localStorage.setItem('test.key', '{invalid-json')
    assert.deepEqual(readExpandedGroups('test.key', ['fallback']), ['fallback'])
  } finally {
    globalThis.localStorage = prevStorage
  }
})
