import test from 'node:test'
import assert from 'node:assert/strict'

import {
  clearDashboardFilter,
  getInitialDashboardFilter,
  hasSavedCompanyFilter,
  saveDashboardFilter,
} from '../src/utils/dashboardDateFilter.js'

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial))
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  }
}

test('restores saved dashboard filter when active company matches', () => {
  const storage = createMemoryStorage()
  saveDashboardFilter(
    { fromDate: '2020-04-01', toDate: '2021-03-31', selectedPreset: 'fy' },
    'INFINTRIX GLOBAL FINTECH',
    storage,
  )

  const loaded = getInitialDashboardFilter('INFINTRIX GLOBAL FINTECH', storage)
  assert.deepEqual(loaded, {
    fromDate: '2020-04-01',
    toDate: '2021-03-31',
    selectedPreset: 'fy',
  })
})

test('ignores stale saved dashboard filter after switching companies', () => {
  const storage = createMemoryStorage()
  saveDashboardFilter(
    { fromDate: '2025-04-01', toDate: '2026-03-31', selectedPreset: 'fy' },
    'ABC Pvt Ltd',
    storage,
  )

  const loaded = getInitialDashboardFilter('INFINTRIX GLOBAL FINTECH', storage)
  const fallback = getInitialDashboardFilter(null, createMemoryStorage())
  assert.deepEqual(loaded, fallback)

  clearDashboardFilter(storage)
  assert.equal(storage.getItem('tfi.dashboard.date_filter'), null)
})

test('hasSavedCompanyFilter is false after switching to a different company', () => {
  const storage = createMemoryStorage()
  assert.equal(hasSavedCompanyFilter('ABC Pvt Ltd', storage), false)

  saveDashboardFilter(
    { fromDate: '2025-04-01', toDate: '2026-03-31', selectedPreset: 'fy' },
    'ABC Pvt Ltd',
    storage,
  )

  assert.equal(hasSavedCompanyFilter('ABC Pvt Ltd', storage), true)
  assert.equal(hasSavedCompanyFilter('INFINTRIX GLOBAL FINTECH', storage), false)
})
