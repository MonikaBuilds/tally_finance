import test from 'node:test'
import assert from 'node:assert/strict'

import { ALL_REPORTS } from '../src/reportsConfig.js'
import { REPORT_CATEGORIES } from '../src/components/layout/navigation/reportGroupsConfig.js'
import {
  buildGroupedReportSections,
  findActiveCategoryKey,
} from '../src/components/layout/navigation/navigationUtils.js'
import { canOpen } from '../src/utils/permissions.js'
import {
  ANNUAL,
  GSTR1,
  GSTR3B_EXTRAS,
  GSTR3B_ITC,
  GSTR3B_OUTWARD,
  buildHsnSummaryFromVouchers,
  buildStatutoryUrl,
  isGstr1Relevant,
  total,
} from '../src/pages/statuatory/gstUtils.js'
import {
  buildGstr1SummaryTable,
  buildVoucherRegisterTable,
  matchDocumentVoucher,
  matchHsnVoucher,
} from '../src/pages/statuatory/gstr1Drilldown.js'
import {
  buildGstr3bRegisterTable,
  getGstr3bGroupLabel,
  isGstr3bSectionKey,
} from '../src/pages/statuatory/gstr3bDrilldown.js'
import { computeLiveCompanyPeriod } from '../src/utils/companyDateState.js'

test('statutory routes belong to statutory-reports sidebar category and enforce trial_balance permission', () => {
  const allLinks = ALL_REPORTS.map((r) => ({ to: r.to, label: r.label }))
  const groups = buildGroupedReportSections(allLinks, REPORT_CATEGORIES)

  assert.equal(findActiveCategoryKey(groups, '/reports/statutory'), 'statutory-reports')
  assert.equal(findActiveCategoryKey(groups, '/reports/statutory/gst'), 'statutory-reports')
  assert.equal(findActiveCategoryKey(groups, '/reports/statutory/gst/gstr-1'), 'statutory-reports')
  assert.equal(findActiveCategoryKey(groups, '/reports/statutory/tds'), 'statutory-reports')

  const allowed = { roles: ['user'], permissions: ['trial_balance', 'sensitive_data'] }
  const blocked = { roles: ['user'], permissions: ['inventory_books'] }
  for (const path of [
    '/reports/statutory',
    '/reports/statutory/gst',
    '/reports/statutory/gst/gstr-1',
    '/reports/statutory/tds',
  ]) {
    assert.equal(canOpen(allowed, path), true)
    assert.equal(canOpen(blocked, path), false)
  }
})

test('GSTR1 classification handles B2B, B2C, Credit Notes, Nil Rated, and relevance', () => {
  const b2bSale = {
    outward: true,
    relevant: true,
    gstr1_relevant: true,
    base: 'Sales',
    gstin: '27AABCU9603R1ZM',
    country: 'India',
    taxable: 1500000,
    igst: 0,
    cgst: 135000,
    sgst: 135000,
    cess: 0,
    invoice: 1770000,
    is_nil_exempt: false,
  }
  const purchase = {
    outward: false,
    relevant: true,
    gstr1_relevant: false,
    base: 'Purchase',
    gstin: '27AAACA1234B1Z5',
    country: 'India',
    taxable: 100000,
    igst: 0,
    cgst: 9000,
    sgst: 9000,
    cess: 0,
    invoice: 118000,
  }
  const creditNote = {
    ...b2bSale,
    base: 'Credit Note',
    taxable: 50000,
    cgst: 4500,
    sgst: 4500,
    invoice: 59000,
  }

  assert.equal(isGstr1Relevant(b2bSale), true)
  assert.equal(isGstr1Relevant(purchase), false)

  const b2bSection = GSTR1.find((s) => s.key === 'b2b')
  const cdnrSection = GSTR1.find((s) => s.key === 'cdnr')
  assert.equal(b2bSection.match(b2bSale), true)
  assert.equal(b2bSection.match(creditNote), false)
  assert.equal(cdnrSection.match(creditNote), true)
  assert.equal(GSTR1.length, 14)

  assert.equal(total([b2bSale, creditNote], 'taxable'), 1450000)
  assert.equal(total([b2bSale, creditNote], 'tax'), 261000)
})

test('buildStatutoryUrl preserves period and query parameters', () => {
  assert.equal(
    buildStatutoryUrl('/reports/statutory/gst/gstr-1', {
      from: '2025-04-01',
      to: '2026-03-31',
      m: '2025-04',
    }),
    '/reports/statutory/gst/gstr-1?from=2025-04-01&to=2026-03-31&m=2025-04'
  )
})

test('ANNUAL sections and HSN summary handle outward, inward, and uncertain exclusions', () => {
  const keys = ANNUAL.map((s) => s.key)
  assert.deepEqual(keys, ['payable', 'nil', 'missing-inv', 'itc', 'itc-reversal', 'itc-net', 'interest'])

  const vouchers = [
    {
      outward: true,
      relevant: true,
      base: 'Sales',
      type: 'Sales',
      taxable: 1500000,
      igst: 0,
      cgst: 135000,
      sgst: 135000,
      cess: 0,
      invoice: 1770000,
      issue: '',
      hsn_items: [],
    },
    {
      outward: false,
      relevant: true,
      base: 'Purchase',
      type: 'Purchase',
      taxable: 100000,
      igst: 0,
      cgst: 9000,
      sgst: 9000,
      cess: 0,
      invoice: 118000,
      issue: '',
      hsn_items: [],
    },
    {
      outward: true,
      relevant: true,
      base: 'Sales',
      type: 'Sales',
      taxable: 50000,
      igst: 0,
      cgst: 4500,
      sgst: 4500,
      cess: 0,
      invoice: 59000,
      issue: 'Registered party without GSTIN',
      hsn_items: [],
    },
  ]

  const outHsn = buildHsnSummaryFromVouchers(vouchers, { outward: true })
  const inHsn = buildHsnSummaryFromVouchers(vouchers, { outward: false })
  assert.equal(outHsn.length, 1)
  assert.equal(outHsn[0].taxable, 1500000)
  assert.equal(inHsn.length, 1)
  assert.equal(inHsn[0].taxable, 100000)
})

test('GSTR-1 drill-down builds section-specific summaries, registers, and voucher links', () => {
  const routes = []
  const openRoute = (pathname, extra) => () => {
    routes.push(buildStatutoryUrl(pathname, { from: '2025-04-01', to: '2026-03-31', ...extra }))
  }

  const b2csVouchers = [
    {
      date: '2025-04-12',
      party: 'Walk-in Customer',
      place_of_supply: 'Maharashtra',
      type: 'Sales',
      base: 'Sales',
      number: 'POS-01',
      outward: true,
      relevant: true,
      taxable: 10000,
      igst: 0,
      cgst: 900,
      sgst: 900,
      cess: 0,
      tax: 1800,
      invoice: 11800,
      hsn_items: [{ hsn: '8471', description: 'Laptop' }],
    },
  ]

  const b2csSummary = buildGstr1SummaryTable('b2cs', b2csVouchers, { month: '2025-04', openRoute })
  assert.equal(b2csSummary.head[0], 'Place of Supply')
  assert.equal(b2csSummary.head[1], 'Supply Type')
  assert.equal(b2csSummary.rows.length, 2) // 1 state row + Total
  assert.equal(b2csSummary.rows[0].cells[0], 'Maharashtra')
  assert.equal(b2csSummary.rows[0].cells[1], 'Intra-State')
  b2csSummary.rows[0].open()
  assert.equal(
    routes[0],
    '/reports/statutory/gst/vouchers?from=2025-04-01&to=2026-03-31&m=2025-04&k=b2cs&pos=Maharashtra'
  )

  const expSummary = buildGstr1SummaryTable(
    'exp',
    [
      {
        date: '2025-04-15',
        party: 'Global Tech Inc',
        country: 'United States',
        type: 'Sales',
        base: 'Sales',
        number: 'EXP-01',
        outward: true,
        relevant: true,
        taxable: 500000,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
        tax: 0,
        invoice: 500000,
      },
    ],
    { openRoute }
  )
  assert.deepEqual(expSummary.head.slice(0, 4), ['Particulars', 'Country', 'Export Type', 'Vouchers'])
  assert.equal(expSummary.rows[0].cells[1], 'United States')
  assert.equal(expSummary.rows[0].cells[2], 'Without Payment of Tax (LUT/Bond)')

  const opened = []
  const reg = buildVoucherRegisterTable('b2cs', b2csVouchers, {
    openVoucher: (v) => opened.push(v),
  })
  assert.equal(reg.rows.length, 2) // 1 voucher + Total
  reg.rows[0].open()
  assert.equal(opened.length, 1)
  assert.equal(opened[0].number, 'POS-01')

  assert.equal(matchHsnVoucher(b2csVouchers[0], '8471', 'Laptop'), true)
  assert.equal(matchHsnVoucher(b2csVouchers[0], '9999', 'Other'), false)
  assert.equal(matchDocumentVoucher(b2csVouchers[0], 'Invoices for outward supply'), true)
  assert.equal(matchDocumentVoucher(b2csVouchers[0], 'Credit Note'), false)
})

test('GSTR-3B sections cover 3.1, 4, 5, 5.1, and 6.1 with section-specific drill-down tables', () => {
  assert.equal(GSTR3B_OUTWARD.length, 5)
  assert.equal(GSTR3B_ITC.length, 1)
  assert.equal(GSTR3B_EXTRAS.length, 16)
  assert.equal(isGstr3bSectionKey('g3b-out-taxable'), true)
  assert.equal(isGstr3bSectionKey('b2b'), false)
  assert.equal(getGstr3bGroupLabel('g3b-pay-igst'), '6.1 Payment of Tax')
  assert.equal(getGstr3bGroupLabel('g3b-in-exempt-inter'), '5. Exempt, Nil-rated and Non-GST Inward Supplies')

  const paymentVouchers = [
    {
      date: '2025-04-20',
      number: 'PMT-01',
      type: 'Payment',
      party: 'HDFC Bank',
      particulars: 'Output IGST',
      is_tax_payment: true,
      igst: 50000,
      cgst: 0,
      sgst: 0,
      cess: 0,
      tax: 50000,
      paid_cash: 50000,
      paid_itc: 0,
    },
  ]
  const paySection = GSTR3B_EXTRAS.find((s) => s.key === 'g3b-pay-igst')
  assert.equal(paySection.match(paymentVouchers[0]), true)

  const opened = []
  const payTable = buildGstr3bRegisterTable('g3b-pay-igst', paymentVouchers, {
    openVoucher: (v) => opened.push(v),
  })
  assert.deepEqual(payTable.head, [
    'Date',
    'Voucher Number',
    'Voucher Type',
    'Party/Ledger Name',
    'Particulars',
    'Tax Payable / Paid',
    'Paid through Cash',
    'Paid through ITC',
    'Total Tax',
  ])
  assert.equal(payTable.rows.length, 2) // 1 voucher + Total
  assert.equal(payTable.rows[0].cells[6], '50,000.00')
  payTable.rows[0].open()
  assert.equal(opened[0].number, 'PMT-01')

  const zeroTable = buildGstr3bRegisterTable('g3b-out-zero', [
    {
      date: '2025-04-18',
      number: 'EXP-1',
      type: 'Sales',
      party: 'Overseas Buyer',
      gstin: '',
      particulars: 'Export Sales',
      taxable: 100000,
      igst: 18000,
      cess: 0,
      tax: 18000,
      invoice: 118000,
    },
  ], { openVoucher: () => {} })
  assert.equal(zeroTable.head.includes('CGST'), false)
  assert.equal(zeroTable.head.includes('IGST'), true)
})

test('MSME statutory routes belong to statutory-reports and preserve group/ledger/mode params', () => {
  const allLinks = ALL_REPORTS.map((r) => ({ to: r.to, label: r.label }))
  const groups = buildGroupedReportSections(allLinks, REPORT_CATEGORIES)
  const allowed = { roles: ['user'], permissions: ['trial_balance', 'sensitive_data'] }
  const blocked = { roles: ['user'], permissions: ['inventory_books'] }

  for (const path of [
    '/reports/statutory/msme',
    '/reports/statutory/msme/form-1',
    '/reports/statutory/msme/party-details',
    '/reports/statutory/msme/party-details/ledger',
  ]) {
    assert.equal(findActiveCategoryKey(groups, path), 'statutory-reports')
    assert.equal(canOpen(allowed, path), true)
    assert.equal(canOpen(blocked, path), false)
  }

  assert.equal(
    buildStatutoryUrl('/reports/statutory/msme/party-details', {
      from: '2025-10-01',
      to: '2026-03-31',
      group: 'Branch / Divisions',
      ledger: 'Branch Mumbai',
      mode: 'all',
    }),
    '/reports/statutory/msme/party-details?from=2025-10-01&to=2026-03-31&group=Branch+%2F+Divisions&ledger=Branch+Mumbai&mode=all'
  )
})

test('GST reconciliation and e-Way Bill URLs preserve section, sub, and status params', () => {
  assert.equal(
    buildStatutoryUrl('/reports/statutory/gst/gstr-2b-reconciliation/summary', {
      from: '2026-02-01',
      to: '2026-02-28',
      section: 'all-other-itc',
      sub: 'b2b',
    }),
    '/reports/statutory/gst/gstr-2b-reconciliation/summary?from=2026-02-01&to=2026-02-28&section=all-other-itc&sub=b2b'
  )
  assert.equal(
    buildStatutoryUrl('/reports/statutory/gst/e-way-bill/vouchers', {
      from: '2026-02-01',
      to: '2026-02-28',
      status: 'e-Way Bill Generated',
    }),
    '/reports/statutory/gst/e-way-bill/vouchers?from=2026-02-01&to=2026-02-28&status=e-Way+Bill+Generated'
  )
  assert.equal(
    buildStatutoryUrl('/reports/statutory/gst/ims/summary', {
      from: '2026-02-01',
      to: '2026-02-28',
      section: 'b2b',
    }),
    '/reports/statutory/gst/ims/summary?from=2026-02-01&to=2026-02-28&section=b2b'
  )
  assert.equal(
    buildStatutoryUrl('/reports/statutory/gst/ims/vouchers', {
      from: '2026-02-01',
      to: '2026-02-28',
      filing: 'Filed',
      action: 'Action Taken - Uploaded',
    }),
    '/reports/statutory/gst/ims/vouchers?from=2026-02-01&to=2026-02-28&action=Action+Taken+-+Uploaded&filing=Filed'
  )
})

test('computeLiveCompanyPeriod uses Tally live current date / last voucher date within company FY', () => {
  assert.deepEqual(
    computeLiveCompanyPeriod({
      starting_from: '2026-04-01',
      books_from: '2024-04-01',
      ending_at: '2027-03-31',
      tally_current_date: '2026-12-31',
      last_voucher_date: '2026-12-28',
    }),
    { liveFrom: '2026-04-01', liveTo: '2026-12-31' }
  )

  assert.deepEqual(
    computeLiveCompanyPeriod({
      starting_from: '2025-04-01',
      ending_at: '2026-03-31',
      tally_current_date: '2026-12-31',
      last_voucher_date: '2026-03-25',
    }),
    { liveFrom: '2025-04-01', liveTo: '2026-03-31' }
  )

  assert.deepEqual(
    computeLiveCompanyPeriod({
      starting_from: '2025-04-01',
      ending_at: '2026-03-31',
      last_voucher_date: '2025-11-18',
    }),
    { liveFrom: '2025-04-01', liveTo: '2025-11-18' }
  )
})
