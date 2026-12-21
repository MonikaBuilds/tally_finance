import test from 'node:test'
import assert from 'node:assert/strict'

import { resolveRegisterDisplay } from '../src/utils/accountRegisterColumns.js'
import { getBrowserCacheNoticeState } from '../src/utils/browserCacheNotice.js'
import {
  clearBrowserCache,
  getStaleBrowserCacheEntries,
  updateBrowserCacheStatus,
} from '../src/utils/browserCache.js'

const fmt = (val) => Number(val).toLocaleString('en-IN')

test('resolveRegisterDisplay: drives amount columns from backend metadata without hardcoding register keys', () => {
  const futureAmountRegisterResponse = {
    register_key: 'debit-note',
    show_amounts: true,
    columns: [
      { key: 'month', label: 'Particulars' },
      { key: 'debit', label: 'Debit', align: 'right' },
      { key: 'credit', label: 'Credit', align: 'right' },
      { key: 'closing_balance', label: 'Closing Balance', align: 'right' },
    ],
  }

  const display = resolveRegisterDisplay(futureAmountRegisterResponse, fmt)
  assert.equal(display.showAmounts, true)
  assert.deepEqual(
    display.columns.map((c) => c.key),
    ['month', 'debit', 'credit', 'closing_balance']
  )

  const closingCol = display.columns.find((c) => c.key === 'closing_balance')
  assert.equal(closingCol.render({ closing_balance: 5000, balance_type: 'Cr' }), '5,000 Cr')
})

test('resolveRegisterDisplay: renders count columns when backend marks show_amounts=false', () => {
  const countResponse = {
    register_key: 'contra',
    show_amounts: false,
    columns: [
      { key: 'month', label: 'Particulars' },
      { key: 'total_vouchers', label: 'Total Vouchers', align: 'right' },
      { key: 'cancelled_vouchers', label: '(cancelled)', align: 'right' },
    ],
  }

  const display = resolveRegisterDisplay(countResponse, fmt)
  assert.equal(display.showAmounts, false)
  assert.deepEqual(
    display.columns.map((c) => c.key),
    ['month', 'total_vouchers', 'cancelled_vouchers']
  )
})

test('getBrowserCacheNoticeState: shows updating notice while stale cache refreshes in background', () => {
  clearBrowserCache()
  const cachedAt = Date.UTC(2026, 11, 21, 7, 30, 0)

  updateBrowserCacheStatus('key-1', { cachedAt, refreshing: true })
  const refreshingNotice = getBrowserCacheNoticeState(getStaleBrowserCacheEntries())
  assert.equal(refreshingNotice.variant, 'refreshing')
  assert.match(refreshingNotice.message, /Showing saved data .* while updating live from Tally/)

  updateBrowserCacheStatus('key-1', { cachedAt, refreshing: false })
  const failureNotice = getBrowserCacheNoticeState(getStaleBrowserCacheEntries())
  assert.equal(failureNotice.variant, 'warning')
  assert.match(failureNotice.message, /Tally could not refresh this report\. Showing saved data/)

  updateBrowserCacheStatus('key-1', null)
  assert.equal(getBrowserCacheNoticeState(getStaleBrowserCacheEntries()), null)
})
