import { MONEY, formatAmount, formatDay, total } from './gstUtils.js'

const FULL_TAX_FIELDS = ['taxable', 'igst', 'cgst', 'sgst', 'cess', 'tax', 'invoice']
const FULL_TAX_HEAD = ['Taxable Amount', 'IGST', 'CGST', 'SGST/UTGST', 'Cess', 'Tax Amount', 'Invoice Amount']

const IGST_FIELDS = ['taxable', 'igst', 'cess', 'tax', 'invoice']
const IGST_HEAD = ['Taxable Amount', 'IGST', 'Cess', 'Tax Amount', 'Invoice Amount']

const NO_TAX_FIELDS = ['taxable', 'invoice']
const NO_TAX_HEAD = ['Taxable Amount', 'Invoice Amount']

const FEE_FIELDS = ['igst', 'cgst', 'sgst', 'cess', 'tax', 'invoice']
const FEE_HEAD = ['IGST', 'CGST', 'SGST/UTGST', 'Cess', 'Tax Amount', 'Invoice Amount']

const PAYMENT_HEAD_FIELD = {
  'g3b-pay-igst': 'igst',
  'g3b-pay-cgst': 'cgst',
  'g3b-pay-sgst': 'sgst',
  'g3b-pay-cess': 'cess',
}

const voucherMoney = (v, fields = MONEY) => fields.map((f) => formatAmount(v[f]))
const totalMoney = (list, fields = MONEY) => fields.map((f) => formatAmount(total(list, f)))
const particularsText = (v) => v.particulars || v.type || '—'

export function isGstr3bSectionKey(key) {
  return Boolean(key && key.startsWith('g3b-'))
}

export function getGstr3bGroupLabel(key) {
  if (!key) return ''
  if (key.startsWith('g3b-out-') || key === 'g3b-in-rcm' || key === 'g3b-non-gst') {
    return '3.1 Outward & Reverse Charge Supplies'
  }
  if (key.startsWith('g3b-32-')) return '3.2 Inter-State Supplies'
  if (key.startsWith('g3b-itc-')) return '4. Eligible ITC'
  if (key.startsWith('g3b-in-exempt-')) return '5. Exempt, Nil-rated and Non-GST Inward Supplies'
  if (key === 'g3b-interest' || key === 'g3b-late-fee') return '5.1 Interest and Late Fee'
  if (key.startsWith('g3b-pay-')) return '6.1 Payment of Tax'
  return ''
}

/**
 * Build a section-specific voucher register table for any GSTR-3B drill-down key.
 */
export function buildGstr3bRegisterTable(sectionKey, list, { openVoucher }) {
  const makeOpen = (v) => (v.type && v.number ? () => openVoucher(v) : undefined)

  if (sectionKey in PAYMENT_HEAD_FIELD) {
    const taxField = PAYMENT_HEAD_FIELD[sectionKey]
    const head = [
      'Date',
      'Voucher Number',
      'Voucher Type',
      'Party/Ledger Name',
      'Particulars',
      'Tax Payable / Paid',
      'Paid through Cash',
      'Paid through ITC',
      'Total Tax',
    ]

    let sumHead = 0
    let sumCash = 0
    let sumItc = 0
    let sumTotalTax = 0

    const rows = list.map((v) => {
      const headAmt = v[taxField] || 0
      const share = v.tax > 0 ? headAmt / v.tax : 0
      const cashAmt = Math.round((v.paid_cash || 0) * share * 100) / 100
      const itcAmt = Math.round((v.paid_itc || 0) * share * 100) / 100
      sumHead += headAmt
      sumCash += cashAmt
      sumItc += itcAmt
      sumTotalTax += v.tax || 0
      return {
        cells: [
          formatDay(v.date),
          v.number || '—',
          v.type,
          v.party || '—',
          particularsText(v),
          formatAmount(headAmt),
          formatAmount(cashAmt),
          formatAmount(itcAmt),
          formatAmount(v.tax),
        ],
        open: makeOpen(v),
      }
    })

    if (list.length > 0) {
      rows.push({
        cells: [
          'Total',
          '',
          '',
          '',
          '',
          formatAmount(sumHead),
          formatAmount(sumCash),
          formatAmount(sumItc),
          formatAmount(sumTotalTax),
        ],
        total: true,
      })
    }

    return { head, rows }
  }

  if (sectionKey === 'g3b-interest' || sectionKey === 'g3b-late-fee') {
    const head = ['Date', 'Voucher Number', 'Voucher Type', 'Party/Ledger Name', 'Particulars', ...FEE_HEAD]
    const rows = list.map((v) => ({
      cells: [
        formatDay(v.date),
        v.number || '—',
        v.type,
        v.party || '—',
        particularsText(v),
        ...voucherMoney(v, FEE_FIELDS),
      ],
      open: makeOpen(v),
    }))
    if (list.length > 0) {
      rows.push({ cells: ['Total', '', '', '', '', ...totalMoney(list, FEE_FIELDS)], total: true })
    }
    return { head, rows }
  }

  if (sectionKey === 'g3b-out-zero' || sectionKey === 'g3b-itc-imp-goods' || sectionKey === 'g3b-itc-imp-services') {
    const includeGstin = sectionKey === 'g3b-out-zero'
    const head = includeGstin
      ? ['Date', 'Voucher Number', 'Voucher Type', 'Party/Ledger Name', 'GSTIN', 'Particulars', ...IGST_HEAD]
      : ['Date', 'Voucher Number', 'Voucher Type', 'Party/Ledger Name', 'Particulars', ...IGST_HEAD]
    const prefix = includeGstin ? 6 : 5
    const rows = list.map((v) => ({
      cells: includeGstin
        ? [formatDay(v.date), v.number || '—', v.type, v.party || '—', v.gstin || '—', particularsText(v), ...voucherMoney(v, IGST_FIELDS)]
        : [formatDay(v.date), v.number || '—', v.type, v.party || '—', particularsText(v), ...voucherMoney(v, IGST_FIELDS)],
      open: makeOpen(v),
    }))
    if (list.length > 0) {
      rows.push({ cells: ['Total', ...Array(prefix - 1).fill(''), ...totalMoney(list, IGST_FIELDS)], total: true })
    }
    return { head, rows }
  }

  if (
    sectionKey === 'g3b-out-nil' ||
    sectionKey === 'g3b-non-gst' ||
    sectionKey === 'g3b-in-exempt-inter' ||
    sectionKey === 'g3b-in-exempt-intra'
  ) {
    const isInwardExempt = sectionKey.startsWith('g3b-in-exempt-')
    const head = isInwardExempt
      ? ['Date', 'Voucher Number', 'Voucher Type', 'Party/Ledger Name', 'GSTIN', 'Particulars', 'Supply Nature', ...NO_TAX_HEAD]
      : ['Date', 'Voucher Number', 'Voucher Type', 'Party/Ledger Name', 'GSTIN', 'Particulars', ...NO_TAX_HEAD]
    const prefix = isInwardExempt ? 7 : 6
    const rows = list.map((v) => ({
      cells: isInwardExempt
        ? [
            formatDay(v.date),
            v.number || '—',
            v.type,
            v.party || '—',
            v.gstin || '—',
            particularsText(v),
            v.is_non_gst ? 'Non-GST' : v.reg_type || 'Exempt / Nil Rated',
            ...voucherMoney(v, NO_TAX_FIELDS),
          ]
        : [
            formatDay(v.date),
            v.number || '—',
            v.type,
            v.party || '—',
            v.gstin || '—',
            particularsText(v),
            ...voucherMoney(v, NO_TAX_FIELDS),
          ],
      open: makeOpen(v),
    }))
    if (list.length > 0) {
      rows.push({ cells: ['Total', ...Array(prefix - 1).fill(''), ...totalMoney(list, NO_TAX_FIELDS)], total: true })
    }
    return { head, rows }
  }

  // Standard GSTR-3B supply/ITC register: 3.1(a), 3.1(d), Total Outward, 4(A)(3)-(5), 4(B), 4(C), 4(D)
  const head = [
    'Date',
    'Voucher Number',
    'Voucher Type',
    'Party/Ledger Name',
    'GSTIN',
    'Particulars',
    ...FULL_TAX_HEAD,
  ]
  const rows = list.map((v) => ({
    cells: [
      formatDay(v.date),
      v.number || '—',
      v.type,
      v.party || '—',
      v.gstin || '—',
      particularsText(v),
      ...voucherMoney(v, FULL_TAX_FIELDS),
    ],
    open: makeOpen(v),
  }))
  if (list.length > 0) {
    rows.push({ cells: ['Total', '', '', '', '', '', ...totalMoney(list, FULL_TAX_FIELDS)], total: true })
  }
  return { head, rows }
}
