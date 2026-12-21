import { formatDate } from './format.js'

export const AGEING_BUCKET_OPTIONS = [
  { key: 'all', label: 'All Bills' },
  { key: 'not_due', label: 'Not Due' },
  { key: '1_30', label: '1–30 Days' },
  { key: '31_60', label: '31–60 Days' },
  { key: '61_90', label: '61–90 Days' },
  { key: 'over_90', label: '90+ Days' },
]

export const SORT_FIELDS = [
  { key: 'overdue_days', label: 'Overdue Days' },
  { key: 'outstanding_amount', label: 'Outstanding Amount' },
  { key: 'due_date', label: 'Due Date' },
  { key: 'bill_date', label: 'Bill Date' },
  { key: 'party', label: 'Party Name' },
]

const VALID_BUCKETS = new Set(['not_due', '1_30', '31_60', '61_90', 'over_90'])

const inrNumberFormat = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export function formatBillAmount(value) {
  if (value === undefined || value === null || value === '') return ''
  return inrNumberFormat.format(Number(value) || 0)
}

export function getBillAgeingBucket(bill) {
  if (bill?.ageing_bucket && VALID_BUCKETS.has(bill.ageing_bucket)) {
    return bill.ageing_bucket
  }
  const rawDays = bill?.overdue_days ?? bill?.days_overdue
  if (rawDays === null || rawDays === undefined || rawDays === '') {
    return 'not_due'
  }
  const days = Number(rawDays)
  if (!Number.isFinite(days) || days <= 0) return 'not_due'
  if (days <= 30) return '1_30'
  if (days <= 60) return '31_60'
  if (days <= 90) return '61_90'
  return 'over_90'
}

export function getBillStatusMeta(bill) {
  const rawDays = bill?.overdue_days ?? bill?.days_overdue
  const hasDueDate = Boolean(bill?.due_date)
  const numericDays = rawDays === null || rawDays === undefined || rawDays === ''
    ? null
    : Number(rawDays)

  if (!hasDueDate && (numericDays === null || !Number.isFinite(numericDays))) {
    return {
      bucket: 'not_due',
      label: 'No due date',
      tone: 'neutral',
      isCritical90Plus: false,
      overdueDays: 0,
    }
  }

  const days = Number.isFinite(numericDays) ? numericDays : 0
  const bucket = getBillAgeingBucket({ ...bill, overdue_days: days })

  if (days <= 0) {
    return {
      bucket: 'not_due',
      label: 'Not Due',
      tone: 'due',
      isCritical90Plus: false,
      overdueDays: 0,
    }
  }

  if (days > 90) {
    return {
      bucket: 'over_90',
      label: `90+ Days Overdue (${days}d)`,
      tone: 'critical',
      isCritical90Plus: true,
      overdueDays: days,
    }
  }

  if (days > 60) {
    return {
      bucket: '61_90',
      label: `${days}d Overdue`,
      tone: 'overdue',
      isCritical90Plus: false,
      overdueDays: days,
    }
  }

  return {
    bucket,
    label: `${days}d Overdue`,
    tone: 'warn',
    isCritical90Plus: false,
    overdueDays: days,
  }
}

export function computeAgeingSummary(bills) {
  const map = new Map(
    AGEING_BUCKET_OPTIONS.filter((opt) => opt.key !== 'all').map((opt) => [
      opt.key,
      { key: opt.key, label: opt.label, count: 0, amount: 0 },
    ])
  )

  for (const bill of bills || []) {
    const key = getBillAgeingBucket(bill)
    const entry = map.get(key)
    if (!entry) continue
    entry.count += 1
    entry.amount += Number(bill?.outstanding_amount ?? bill?.amount) || 0
  }

  const buckets = Array.from(map.values()).map((b) => ({
    ...b,
    amount: Math.round(b.amount * 100) / 100,
  }))

  return {
    allCount: (bills || []).length,
    buckets,
    byKey: Object.fromEntries(buckets.map((b) => [b.key, b])),
  }
}

export function buildPartySummaryMap(bills, serverPartySummaries) {
  const map = new Map()

  if (Array.isArray(serverPartySummaries) && serverPartySummaries.length > 0) {
    for (const item of serverPartySummaries) {
      const name = String(item?.party || '').trim()
      if (!name) continue
      map.set(name.toLowerCase(), item)
    }
    return map
  }

  for (const bill of bills || []) {
    const name = String(bill?.party || '').trim()
    if (!name) continue
    const key = name.toLowerCase()
    const amount = Number(bill?.outstanding_amount ?? bill?.amount) || 0
    const days = Number(bill?.overdue_days ?? bill?.days_overdue) || 0
    const existing = map.get(key) || {
      party: name,
      bill_count: 0,
      current_outstanding: 0,
      overdue_amount: 0,
      over_90_amount: 0,
      over_90_count: 0,
      max_overdue_days: 0,
      credit_limit: null,
      exceeded_amount: null,
      credit_limit_exceeded: false,
      utilization_pct: null,
    }
    existing.bill_count += 1
    existing.current_outstanding = Math.round((existing.current_outstanding + amount) * 100) / 100
    if (days > 0) {
      existing.overdue_amount = Math.round((existing.overdue_amount + amount) * 100) / 100
    }
    if (days > 90) {
      existing.over_90_amount = Math.round((existing.over_90_amount + amount) * 100) / 100
      existing.over_90_count += 1
    }
    if (days > existing.max_overdue_days) {
      existing.max_overdue_days = days
    }
    map.set(key, existing)
  }

  return map
}

function compareDateValues(a, b, dir) {
  const aStr = a ? String(a) : ''
  const bStr = b ? String(b) : ''
  if (!aStr && !bStr) return 0
  if (!aStr) return 1
  if (!bStr) return -1
  return dir === 'asc' ? aStr.localeCompare(bStr) : bStr.localeCompare(aStr)
}

export function filterAndSortBills(
  bills,
  {
    search = '',
    bucket = 'all',
    sortBy = 'overdue_days',
    sortDir = 'desc',
    partyFilter = '',
    breachedOnly = false,
    partySummaryMap = null,
  } = {}
) {
  const query = String(search || '').trim().toLowerCase()
  const exactParty = String(partyFilter || '').trim().toLowerCase()

  const filtered = (bills || []).filter((bill) => {
    const partyName = String(bill?.party || '').trim()
    const partyKey = partyName.toLowerCase()

    if (exactParty && partyKey !== exactParty) return false
    if (bucket && bucket !== 'all' && getBillAgeingBucket(bill) !== bucket) return false

    if (breachedOnly && partySummaryMap) {
      const summary = partySummaryMap.get(partyKey)
      if (!summary?.credit_limit_exceeded) return false
    }

    if (query) {
      const ref = String(bill?.bill_reference || bill?.reference || '').toLowerCase()
      const voucher = String(bill?.original_voucher_number || '').toLowerCase()
      if (!partyKey.includes(query) && !ref.includes(query) && !voucher.includes(query)) {
        return false
      }
    }

    return true
  })

  const dirFactor = sortDir === 'asc' ? 1 : -1

  return [...filtered].sort((a, b) => {
    switch (sortBy) {
      case 'outstanding_amount': {
        const av = Number(a?.outstanding_amount ?? a?.amount) || 0
        const bv = Number(b?.outstanding_amount ?? b?.amount) || 0
        return (av - bv) * dirFactor
      }
      case 'due_date':
        return compareDateValues(a?.due_date, b?.due_date, sortDir)
      case 'bill_date':
        return compareDateValues(a?.bill_date, b?.bill_date, sortDir)
      case 'party': {
        const ap = String(a?.party || '').toLowerCase()
        const bp = String(b?.party || '').toLowerCase()
        return ap.localeCompare(bp) * dirFactor
      }
      case 'overdue_days':
      default: {
        const ad = Number(a?.overdue_days ?? a?.days_overdue) || 0
        const bd = Number(b?.overdue_days ?? b?.days_overdue) || 0
        if (ad !== bd) return (ad - bd) * dirFactor
        const av = Number(a?.outstanding_amount ?? a?.amount) || 0
        const bv = Number(b?.outstanding_amount ?? b?.amount) || 0
        return (av - bv) * dirFactor
      }
    }
  })
}

export function buildPartyStatementData({
  party,
  bills,
  partySummary = null,
  reportType = 'receivable',
  asOn = '',
}) {
  const targetKey = String(party || '').trim().toLowerCase()
  const partyBills = (bills || [])
    .filter((bill) => String(bill?.party || '').trim().toLowerCase() === targetKey)
    .map((bill) => {
      const status = getBillStatusMeta(bill)
      const voucherRef = bill?.original_voucher_number
        ? `${bill.original_voucher_type ? `${bill.original_voucher_type} ` : ''}#${bill.original_voucher_number}`
        : ''
      return {
        party: bill.party || party,
        billReference: bill.bill_reference || bill.reference || '-',
        voucherReference: voucherRef,
        billDate: bill.bill_date || '',
        dueDate: bill.due_date || '',
        pendingAmount: Number(bill.outstanding_amount ?? bill.amount) || 0,
        overdueDays: status.overdueDays,
        statusLabel: status.label,
        isCritical90Plus: status.isCritical90Plus,
      }
    })
    .sort((a, b) => b.overdueDays - a.overdueDays || String(a.billDate).localeCompare(String(b.billDate)))

  const totalPending = Math.round(
    partyBills.reduce((sum, item) => sum + item.pendingAmount, 0) * 100
  ) / 100

  const overdueAmount = Math.round(
    partyBills
      .filter((item) => item.overdueDays > 0)
      .reduce((sum, item) => sum + item.pendingAmount, 0) * 100
  ) / 100

  const creditLimit =
    partySummary?.credit_limit !== null && partySummary?.credit_limit !== undefined
      ? Number(partySummary.credit_limit)
      : null
  const exceededAmount =
    creditLimit !== null && totalPending > creditLimit
      ? Math.round((totalPending - creditLimit) * 100) / 100
      : creditLimit !== null
        ? 0
        : null

  return {
    party: partyBills[0]?.party || party,
    reportType,
    asOn,
    billCount: partyBills.length,
    totalPending,
    overdueAmount,
    creditLimit,
    exceededAmount,
    creditLimitExceeded: creditLimit !== null && totalPending > creditLimit,
    bills: partyBills,
  }
}

export function formatPartyStatementText(statement, { companyName = '' } = {}) {
  const kindLabel = statement.reportType === 'payable' ? 'Payables' : 'Receivables'
  const lines = [
    `PARTY OUTSTANDING STATEMENT (${kindLabel})`,
    companyName ? `Company: ${companyName}` : null,
    `Party: ${statement.party}`,
    statement.asOn ? `As on: ${formatDate(statement.asOn)}` : null,
    `Total Pending: INR ${formatBillAmount(statement.totalPending)}`,
    `Total Overdue: INR ${formatBillAmount(statement.overdueAmount)}`,
    statement.creditLimit !== null
      ? `Credit Limit (Tally): INR ${formatBillAmount(statement.creditLimit)}${
          statement.creditLimitExceeded
            ? ` (EXCEEDED by INR ${formatBillAmount(statement.exceededAmount)})`
            : ''
        }`
      : null,
    '',
    'Pending Bills:',
    'Date | Ref No. | Voucher | Due Date | Pending (INR) | Overdue Days | Status',
  ].filter((line) => line !== null)

  for (const bill of statement.bills) {
    lines.push(
      [
        formatDate(bill.billDate),
        bill.billReference,
        bill.voucherReference || '-',
        formatDate(bill.dueDate),
        formatBillAmount(bill.pendingAmount),
        bill.overdueDays > 0 ? `${bill.overdueDays} days` : '0',
        bill.statusLabel,
      ].join(' | ')
    )
  }

  if (statement.bills.length === 0) {
    lines.push('No pending bills found for this party.')
  }

  return lines.join('\n')
}

function escapeCsvCell(value) {
  const str = String(value ?? '')
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function buildPartyStatementCsv(statement, { companyName = '' } = {}) {
  const rows = [
    ['Party Name', statement.party],
    ['Report', statement.reportType === 'payable' ? 'Bills Payable' : 'Bills Receivable'],
    ...(companyName ? [['Company', companyName]] : []),
    ...(statement.asOn ? [['As On', formatDate(statement.asOn)]] : []),
    ['Total Pending (INR)', statement.totalPending.toFixed(2)],
    ['Total Overdue (INR)', statement.overdueAmount.toFixed(2)],
    ...(statement.creditLimit !== null
      ? [
          ['Credit Limit (INR)', statement.creditLimit.toFixed(2)],
          ['Credit Limit Exceeded (INR)', (statement.exceededAmount || 0).toFixed(2)],
        ]
      : []),
    [],
    [
      'Party Name',
      'Ref No.',
      'Voucher',
      'Date',
      'Due Date',
      'Pending Amount (INR)',
      'Overdue Days',
      'Status',
    ],
    ...statement.bills.map((bill) => [
      bill.party,
      bill.billReference,
      bill.voucherReference || '',
      formatDate(bill.billDate),
      formatDate(bill.dueDate),
      bill.pendingAmount.toFixed(2),
      String(bill.overdueDays),
      bill.statusLabel,
    ]),
    ['Total', '', '', '', '', statement.totalPending.toFixed(2), '', ''],
  ]

  return `\uFEFF${rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')}`
}
