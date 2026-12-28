import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeTaxTab } from '../src/pages/taxCenter/taxCenterConfig.js'
import {
  buildTaxLedgerLink,
  filterTaxLedgers,
  formatTaxBalance,
} from '../src/pages/taxCenter/taxCenterUtils.js'
import { canOpen } from '../src/utils/permissions.js'
import { shouldResetDateOnCompanySwitch } from '../src/utils/companyDateState.js'

test('normalizeTaxTab defaults safely to gst and accepts tds', () => {
  assert.equal(normalizeTaxTab('gst'), 'gst')
  assert.equal(normalizeTaxTab('TDS'), 'tds')
  assert.equal(normalizeTaxTab('unknown'), 'gst')
  assert.equal(normalizeTaxTab(null), 'gst')
})

test('filterTaxLedgers filters by ledger name, parent group, or tax head', () => {
  const rows = [
    { name: 'Output CGST', parent: 'Duties & Taxes', head: 'CGST' },
    { name: 'Input SGST', parent: 'Duties & Taxes', head: 'SGST' },
    { name: 'TDS 194C', parent: 'Current Liabilities', head: 'TDS' },
  ]
  assert.equal(filterTaxLedgers(rows, '').length, 3)
  assert.equal(filterTaxLedgers(rows, 'cgst').length, 1)
  assert.equal(filterTaxLedgers(rows, 'liabilities').length, 1)
})

test('formatTaxBalance and buildTaxLedgerLink format cleanly', () => {
  assert.equal(formatTaxBalance(0, null), '0.00')
  assert.ok(formatTaxBalance(450000, 'Cr').endsWith('Cr'))

  const url = buildTaxLedgerLink('Output CGST', '2026-03-31', {
    from: '2025-04-01',
    to: '2026-03-31',
  })
  assert.equal(
    url,
    '/reports/account-books/ledger?ledger=Output+CGST&from=2025-04-01&to=2026-03-31'
  )
})

test('canOpen gates /reports/tax-center with tax_center + sensitive_data', () => {
  const allowed = { roles: ['user'], permissions: ['tax_center', 'sensitive_data'] }
  const trialBalanceOnly = { roles: ['user'], permissions: ['trial_balance', 'sensitive_data'] }
  const blocked = { roles: ['user'], permissions: ['inventory_books'] }
  assert.equal(canOpen(allowed, '/reports/tax-center'), true)
  assert.equal(canOpen(trialBalanceOnly, '/reports/tax-center'), false)
  assert.equal(canOpen(blocked, '/reports/tax-center'), false)
})

test('shouldResetDateOnCompanySwitch resets stale As-on dates only when company changes', () => {
  const store = new Map()
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  }
  const key = 'tfi.dateCompany.taxCenter'

  // First load for Company A keeps any bookmarked/explicit date.
  assert.equal(shouldResetDateOnCompanySwitch(key, 'Company A', mockStorage), false)
  // Staying on Company A keeps the date.
  assert.equal(shouldResetDateOnCompanySwitch(key, 'Company A', mockStorage), false)
  // Switching to Company B triggers reset so Company A's date is cleared.
  assert.equal(shouldResetDateOnCompanySwitch(key, 'Company B', mockStorage), true)
  // Staying on Company B keeps Company B's date.
  assert.equal(shouldResetDateOnCompanySwitch(key, 'Company B', mockStorage), false)
  // Switching back to Company A resets Company B's date.
  assert.equal(shouldResetDateOnCompanySwitch(key, 'Company A', mockStorage), true)
})
