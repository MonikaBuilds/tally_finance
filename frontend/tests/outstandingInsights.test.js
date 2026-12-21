import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildPartyStatementCsv,
  buildPartyStatementData,
  buildPartySummaryMap,
  computeAgeingSummary,
  filterAndSortBills,
  formatPartyStatementText,
  getBillAgeingBucket,
  getBillStatusMeta,
} from '../src/utils/outstandingUtils.js'

const SAMPLE_BILLS = [
  {
    party: 'Alpha Traders',
    bill_reference: 'INV-101',
    bill_date: '2025-01-10',
    due_date: '2025-02-10',
    outstanding_amount: 75000,
    overdue_days: 120,
    original_voucher_type: 'Sales',
    original_voucher_number: 'S-10',
  },
  {
    party: 'Alpha Traders',
    bill_reference: 'INV-102',
    bill_date: '2025-04-01',
    due_date: '2025-05-01',
    outstanding_amount: 25000,
    overdue_days: 15,
  },
  {
    party: 'Beta Supplies',
    bill_reference: 'INV-201',
    bill_date: '2025-05-10',
    due_date: '2025-06-10',
    outstanding_amount: 40000,
    overdue_days: 0,
  },
  {
    party: 'Gamma Services',
    bill_reference: 'INV-301',
    bill_date: '2025-05-12',
    due_date: null,
    outstanding_amount: 12000,
    overdue_days: null,
  },
]

test('getBillAgeingBucket and getBillStatusMeta classify buckets and missing due dates safely', () => {
  assert.equal(getBillAgeingBucket(SAMPLE_BILLS[0]), 'over_90')
  assert.equal(getBillAgeingBucket(SAMPLE_BILLS[1]), '1_30')
  assert.equal(getBillAgeingBucket(SAMPLE_BILLS[2]), 'not_due')
  assert.equal(getBillAgeingBucket(SAMPLE_BILLS[3]), 'not_due')

  const critical = getBillStatusMeta(SAMPLE_BILLS[0])
  assert.equal(critical.isCritical90Plus, true)
  assert.equal(critical.tone, 'critical')

  const missingDue = getBillStatusMeta(SAMPLE_BILLS[3])
  assert.equal(missingDue.label, 'No due date')
  assert.equal(missingDue.tone, 'neutral')
})

test('computeAgeingSummary and filterAndSortBills support bucket, search, breach, and sorting', () => {
  const summary = computeAgeingSummary(SAMPLE_BILLS)
  assert.equal(summary.allCount, 4)
  assert.equal(summary.byKey.over_90.count, 1)
  assert.equal(summary.byKey.over_90.amount, 75000)
  assert.equal(summary.byKey.not_due.count, 2)

  const partyMap = buildPartySummaryMap(SAMPLE_BILLS, [
    {
      party: 'Alpha Traders',
      current_outstanding: 100000,
      credit_limit: 80000,
      exceeded_amount: 20000,
      credit_limit_exceeded: true,
    },
    {
      party: 'Beta Supplies',
      current_outstanding: 40000,
      credit_limit: null,
      exceeded_amount: null,
      credit_limit_exceeded: false,
    },
  ])

  assert.equal(partyMap.get('beta supplies').credit_limit, null)

  const only90Plus = filterAndSortBills(SAMPLE_BILLS, { bucket: 'over_90' })
  assert.equal(only90Plus.length, 1)
  assert.equal(only90Plus[0].bill_reference, 'INV-101')

  const breached = filterAndSortBills(SAMPLE_BILLS, {
    breachedOnly: true,
    partySummaryMap: partyMap,
  })
  assert.equal(breached.length, 2)

  const searched = filterAndSortBills(SAMPLE_BILLS, { search: 'S-10' })
  assert.equal(searched.length, 1)
  assert.equal(searched[0].party, 'Alpha Traders')

  const byPartyAsc = filterAndSortBills(SAMPLE_BILLS, { sortBy: 'party', sortDir: 'asc' })
  assert.equal(byPartyAsc[3].party, 'Gamma Services')
})

test('party follow-up statement produces copyable text and downloadable CSV', () => {
  const statement = buildPartyStatementData({
    party: 'Alpha Traders',
    bills: SAMPLE_BILLS,
    partySummary: {
      party: 'Alpha Traders',
      credit_limit: 80000,
    },
    reportType: 'receivable',
    asOn: '2025-05-20',
  })

  assert.equal(statement.billCount, 2)
  assert.equal(statement.totalPending, 100000)
  assert.equal(statement.overdueAmount, 100000)
  assert.equal(statement.creditLimitExceeded, true)
  assert.equal(statement.exceededAmount, 20000)

  const text = formatPartyStatementText(statement, { companyName: 'ABC Pvt Ltd' })
  assert.match(text, /PARTY OUTSTANDING STATEMENT \(Receivables\)/)
  assert.match(text, /Company: ABC Pvt Ltd/)
  assert.match(text, /Credit Limit \(Tally\): INR 80,000\.00 \(EXCEEDED by INR 20,000\.00\)/)
  assert.match(text, /INV-101/)

  const csv = buildPartyStatementCsv(statement, { companyName: 'ABC Pvt Ltd' })
  assert.match(csv, /^\uFEFFParty Name,Alpha Traders/)
  assert.match(csv, /INV-101,Sales #S-10/)
  assert.match(csv, /Credit Limit Exceeded \(INR\),20000\.00/)
})
