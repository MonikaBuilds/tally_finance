import { MONEY, formatAmount, formatDay, total } from './gstUtils.js'

const FULL_MONEY_HEAD = ['Taxable amount', 'IGST', 'CGST', 'SGST/UTGST', 'Cess', 'Tax amount', 'Invoice amount']
const IGST_MONEY_HEAD = ['Taxable amount', 'IGST', 'Cess', 'Tax amount', 'Invoice amount']
const IGST_FIELDS = ['taxable', 'igst', 'cess', 'tax', 'invoice']

const moneyCells = (list, fields = MONEY) => fields.map((f) => formatAmount(total(list, f)))
const voucherMoneyCells = (v, fields = MONEY) => fields.map((f) => formatAmount(v[f]))

function supplyTypeLabel(list) {
  const igst = total(list, 'igst')
  const intra = total(list, 'cgst') + total(list, 'sgst')
  if (igst > 0 && intra === 0) return 'Inter-State'
  if (intra > 0 && igst === 0) return 'Intra-State'
  if (igst > 0 && intra > 0) return 'Mixed'
  return '—'
}

function noteTypeLabel(list) {
  const bases = [...new Set(list.map((v) => v.base).filter(Boolean))]
  if (bases.length === 1) return bases[0]
  if (bases.length > 1) return 'Credit & Debit Notes'
  return '—'
}

function exportTypeLabel(list) {
  const hasTax = list.some((v) => (v.tax || 0) > 0)
  const hasZero = list.some((v) => (v.tax || 0) === 0)
  if (hasTax && hasZero) return 'Mixed'
  return hasTax ? 'With Payment of Tax' : 'Without Payment of Tax (LUT/Bond)'
}

function groupBy(list, getKey) {
  const groups = new Map()
  for (const v of list) {
    const key = getKey(v)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(v)
  }
  return [...groups.entries()]
}

export const NIL_RATED_BUCKETS = [
  { key: 'inter-reg', label: 'Interstate supplies to registered person' },
  { key: 'inter-unreg', label: 'Interstate supplies to unregistered person' },
  { key: 'intra-reg', label: 'Intrastate supplies to registered person' },
  { key: 'intra-unreg', label: 'Intrastate supplies to unregistered person' },
]

export function matchNilRatedBucket(v, bucketKey) {
  const isInter = Boolean(v?.is_inter_state)
  const isReg = Boolean(v?.gstin) || /regular|composition|sez|uin|deemed/i.test(v?.reg_type || '')
  switch (bucketKey) {
    case 'inter-reg':
      return isInter && isReg
    case 'inter-unreg':
      return isInter && !isReg
    case 'intra-reg':
      return !isInter && isReg
    case 'intra-unreg':
      return !isInter && !isReg
    default:
      return true
  }
}

function classifyNilTaxability(v) {
  const taxability = String(v?.taxability || '').toLowerCase()
  const regType = String(v?.reg_type || '')
  const vtype = String(v?.type || '')
  const nature = String(v?.nature_of_txn || '')
  if (Boolean(v?.is_non_gst) || taxability === 'non-gst' || /non[\s-]*gst/i.test(`${regType} ${vtype} ${nature}`)) {
    return 'nonGst'
  }
  if (taxability === 'exempt' || /exempt/i.test(`${regType} ${vtype} ${nature}`)) {
    return 'exempted'
  }
  return 'nilRated'
}

function nilRatedSums(list) {
  const nilList = []
  const exemptList = []
  const nonGstList = []
  for (const v of list) {
    const kind = classifyNilTaxability(v)
    if (kind === 'nonGst') nonGstList.push(v)
    else if (kind === 'exempted') exemptList.push(v)
    else nilList.push(v)
  }
  return [
    formatAmount(total(nilList, 'taxable')),
    formatAmount(total(exemptList, 'taxable')),
    formatAmount(total(nonGstList, 'taxable')),
  ]
}

function buildTotalRow(prefixCount, list, fields = MONEY) {
  if (list.length === 0) return null
  return {
    cells: ['Total', ...Array(Math.max(prefixCount - 1, 0)).fill(''), list.length, ...moneyCells(list, fields)],
    total: true,
  }
}

/**
 * Build TallyPrime-aligned section summary table (head + rows) for GSTR-1 drill-down.
 */
export function buildGstr1SummaryTable(sectionKey, list, { month, openRoute }) {
  const drillToVouchers = (extra) =>
    openRoute('/reports/statutory/gst/vouchers', {
      k: sectionKey,
      ...(month && { m: month }),
      ...extra,
    })

  if (sectionKey === 'b2cs' || sectionKey === 'ab2cl') {
    const isLargeAmended = sectionKey === 'ab2cl'
    const fields = isLargeAmended ? IGST_FIELDS : MONEY
    const head = isLargeAmended
      ? ['Place of Supply', 'Vouchers', ...IGST_MONEY_HEAD]
      : ['Place of Supply', 'Supply Type', 'Vouchers', ...FULL_MONEY_HEAD]

    const grouped = groupBy(list, (v) => v.place_of_supply || 'Not specified')
    const rows = grouped.map(([pos, posList]) => ({
      cells: isLargeAmended
        ? [pos, posList.length || '', ...moneyCells(posList, fields)]
        : [pos, supplyTypeLabel(posList), posList.length || '', ...moneyCells(posList, fields)],
      open: drillToVouchers({ pos }),
    }))
    const totalRow = buildTotalRow(isLargeAmended ? 1 : 2, list, fields)
    if (totalRow) rows.push(totalRow)
    return { head, rows }
  }

  if (sectionKey === 'exp' || sectionKey === 'aexp') {
    const head = ['Particulars', 'Country', 'Export Type', 'Vouchers', ...IGST_MONEY_HEAD]
    const grouped = groupBy(list, (v) => v.party || '(no party)')
    const rows = grouped.map(([party, partyList]) => {
      const sample = partyList[0] || {}
      return {
        cells: [
          party,
          sample.country || '—',
          exportTypeLabel(partyList),
          partyList.length || '',
          ...moneyCells(partyList, IGST_FIELDS),
        ],
        open: drillToVouchers({ party }),
      }
    })
    const totalRow = buildTotalRow(3, list, IGST_FIELDS)
    if (totalRow) rows.push(totalRow)
    return { head, rows }
  }

  if (sectionKey === 'cdnr' || sectionKey === 'acdnr') {
    const head = ['Particulars', 'GSTIN/UIN', 'Place of Supply', 'Note Type', 'Vouchers', ...FULL_MONEY_HEAD]
    const grouped = groupBy(list, (v) => v.party || '(no party)')
    const rows = grouped.map(([party, partyList]) => {
      const sample = partyList[0] || {}
      return {
        cells: [
          party,
          sample.gstin || '—',
          sample.place_of_supply || '—',
          noteTypeLabel(partyList),
          partyList.length || '',
          ...moneyCells(partyList),
        ],
        open: drillToVouchers({ party }),
      }
    })
    const totalRow = buildTotalRow(4, list)
    if (totalRow) rows.push(totalRow)
    return { head, rows }
  }

  if (sectionKey === 'cdnur' || sectionKey === 'acdnur') {
    const head = ['Particulars', 'Place of Supply', 'Note Type', 'Vouchers', ...FULL_MONEY_HEAD]
    const grouped = groupBy(list, (v) => v.party || '(no party)')
    const rows = grouped.map(([party, partyList]) => {
      const sample = partyList[0] || {}
      return {
        cells: [
          party,
          sample.place_of_supply || '—',
          noteTypeLabel(partyList),
          partyList.length || '',
          ...moneyCells(partyList),
        ],
        open: drillToVouchers({ party }),
      }
    })
    const totalRow = buildTotalRow(3, list)
    if (totalRow) rows.push(totalRow)
    return { head, rows }
  }

  if (sectionKey === 'nil-rated') {
    const head = ['Particulars', 'Nil Rated', 'Exempted', 'Non-GST']
    const rows = [
      { cells: ['Nil Rated Summary', '', '', ''], section: true },
      ...NIL_RATED_BUCKETS.map((bucket) => {
        const bucketList = list.filter((v) => matchNilRatedBucket(v, bucket.key))
        return {
          cells: [bucket.label, ...nilRatedSums(bucketList)],
          open: drillToVouchers({ sub: bucket.key }),
        }
      }),
    ]
    if (list.length > 0) {
      rows.push({
        cells: ['Total', ...nilRatedSums(list)],
        total: true,
      })
    }
    return { head, rows }
  }

  // Default: B2B & Amended B2B
  const head = ['Particulars', 'GSTIN/UIN', 'Registration Type', 'Place of Supply', 'Vouchers', ...FULL_MONEY_HEAD]
  const grouped = groupBy(list, (v) => v.party || '(no party)')
  const rows = grouped.map(([party, partyList]) => {
    const sample = partyList[0] || {}
    return {
      cells: [
        party,
        sample.gstin || '—',
        sample.reg_type || '—',
        sample.place_of_supply || '—',
        partyList.length || '',
        ...moneyCells(partyList),
      ],
      open: drillToVouchers({ party }),
    }
  })
  const totalRow = buildTotalRow(4, list)
  if (totalRow) rows.push(totalRow)
  return { head, rows }
}

/**
 * Filter vouchers for HSN or Document Summary drill-down keys.
 */
export function matchHsnVoucher(v, hsn, desc) {
  if (!v.outward || !v.relevant || v.issue) return false
  const items = Array.isArray(v.hsn_items) ? v.hsn_items : []
  if (items.length === 0) {
    return hsn === 'Not specified' && (!desc || (v.type || 'Supplies') === desc)
  }
  return items.some(
    (item) => (item.hsn || 'Not specified') === hsn && (!desc || (item.description || 'Supplies') === desc)
  )
}

export function matchDocumentVoucher(v, nature) {
  if (!v.outward) return false
  if (nature === 'Credit Note') return v.base === 'Credit Note'
  if (nature === 'Debit Note') return v.base === 'Debit Note'
  return v.base !== 'Credit Note' && v.base !== 'Debit Note'
}

/**
 * Build section-specific Voucher Register table with click-to-open VoucherDetail.
 */
export function buildVoucherRegisterTable(sectionKey, list, { hsn, openVoucher, isAnnual = false }) {
  const makeOpen = (v) =>
    v.type && v.number
      ? () => openVoucher(v)
      : undefined

  let head
  let buildCells
  let fields = MONEY
  let prefixCols = 6

  if (isAnnual) {
    fields = ['taxable', 'igst', 'cgst', 'sgst', 'cess']
    prefixCols = 4
    head = ['Date', 'Particulars', 'Vch Type', 'Vch No.', 'Taxable Amount', 'IGST', 'CGST', 'SGST/UTGST', 'Cess']
    buildCells = (v) => [
      formatDay(v.date),
      v.party || v.particulars || '—',
      v.type,
      v.number || '—',
      ...voucherMoneyCells(v, fields),
    ]
  } else if (sectionKey === 'exp' || sectionKey === 'aexp') {
    fields = IGST_FIELDS
    prefixCols = 6
    head = ['Date', 'Particulars', 'Country', 'Export Type', 'Voucher type', 'Voucher no.', ...IGST_MONEY_HEAD]
    buildCells = (v) => [
      formatDay(v.date),
      v.party || '—',
      v.country || '—',
      (v.tax || 0) > 0 ? 'With Payment of Tax' : 'Without Payment of Tax',
      v.type,
      v.number || '—',
      ...voucherMoneyCells(v, fields),
    ]
  } else if (sectionKey === 'b2cl' || sectionKey === 'ab2cl') {
    fields = IGST_FIELDS
    prefixCols = 5
    head = ['Date', 'Particulars', 'Place of Supply', 'Voucher type', 'Voucher no.', ...IGST_MONEY_HEAD]
    buildCells = (v) => [
      formatDay(v.date),
      v.party || '—',
      v.place_of_supply || '—',
      v.type,
      v.number || '—',
      ...voucherMoneyCells(v, fields),
    ]
  } else if (sectionKey === 'b2cs' || sectionKey === 'cdnur' || sectionKey === 'acdnur') {
    prefixCols = 5
    head = ['Date', 'Particulars', 'Place of Supply', 'Voucher type', 'Voucher no.', ...FULL_MONEY_HEAD]
    buildCells = (v) => [
      formatDay(v.date),
      v.party || '—',
      v.place_of_supply || '—',
      v.type,
      v.number || '—',
      ...voucherMoneyCells(v),
    ]
  } else if (sectionKey === 'nil-rated') {
    fields = ['taxable', 'invoice']
    prefixCols = 7
    head = ['Date', 'Particulars', 'GSTIN/UIN', 'Registration Type', 'Place of Supply', 'Voucher type', 'Voucher no.', 'Taxable / Nil Value', 'Invoice amount']
    buildCells = (v) => [
      formatDay(v.date),
      v.party || '—',
      v.gstin || '—',
      v.reg_type || '—',
      v.place_of_supply || '—',
      v.type,
      v.number || '—',
      ...voucherMoneyCells(v, fields),
    ]
  } else if (sectionKey === 'adv-rec' || sectionKey === 'adv-adj') {
    prefixCols = 6
    head = ['Date', 'Particulars', 'GSTIN/UIN', 'Place of Supply', 'Voucher type', 'Voucher no.', 'Advance amount', 'IGST', 'CGST', 'SGST/UTGST', 'Cess', 'Tax amount', 'Invoice amount']
    buildCells = (v) => [
      formatDay(v.date),
      v.party || '—',
      v.gstin || '—',
      v.place_of_supply || '—',
      v.type,
      v.number || '—',
      ...voucherMoneyCells(v),
    ]
  } else if (sectionKey === 'hsn') {
    prefixCols = 7
    head = ['Date', 'Particulars', 'GSTIN/UIN', 'Place of Supply', 'Voucher type', 'Voucher no.', 'HSN/SAC', ...FULL_MONEY_HEAD]
    buildCells = (v) => [
      formatDay(v.date),
      v.party || '—',
      v.gstin || '—',
      v.place_of_supply || '—',
      v.type,
      v.number || '—',
      hsn || '—',
      ...voucherMoneyCells(v),
    ]
  } else if (sectionKey === 'uncertain' || sectionKey === 'uncertain-gstr1') {
    prefixCols = 6
    head = ['Date', 'Particulars', 'GSTIN/UIN', 'Place of Supply', 'Voucher type', 'Voucher no.', ...FULL_MONEY_HEAD, 'Correction needed']
    buildCells = (v) => [
      formatDay(v.date),
      v.party || '—',
      v.gstin || '—',
      v.place_of_supply || '—',
      v.type,
      v.number || '—',
      ...voucherMoneyCells(v),
      v.issue || '',
    ]
  } else {
    prefixCols = 6
    head = ['Date', 'Particulars', 'GSTIN/UIN', 'Place of Supply', 'Voucher type', 'Voucher no.', ...FULL_MONEY_HEAD]
    buildCells = (v) => [
      formatDay(v.date),
      v.party || '—',
      v.gstin || '—',
      v.place_of_supply || '—',
      v.type,
      v.number || '—',
      ...voucherMoneyCells(v),
    ]
  }

  const rows = list.map((v) => ({
    cells: buildCells(v),
    open: makeOpen(v),
  }))

  if (list.length > 0) {
    const trailingEmpty = sectionKey === 'uncertain' || sectionKey === 'uncertain-gstr1' ? [''] : []
    rows.push({
      cells: ['Total', ...Array(prefixCols - 1).fill(''), ...moneyCells(list, fields), ...trailingEmpty],
      total: true,
    })
  }

  return { head, rows }
}
