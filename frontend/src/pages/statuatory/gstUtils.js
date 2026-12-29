export const MONEY = ['taxable', 'igst', 'cgst', 'sgst', 'cess', 'tax', 'invoice']

export const formatAmount = (n) =>
  n ? Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''

export const formatDay = (iso) => {
  if (!iso) return '—'
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
  })
}

// Credit notes reduce outward totals; debit notes reduce inward totals.
const sign = (v) => (v.base === (v.outward ? 'Credit Note' : 'Debit Note') ? -1 : 1)
const value = (v, f) => (f === 'tax' ? (v.igst || 0) + (v.cgst || 0) + (v.sgst || 0) + (v.cess || 0) : (v[f] || 0))
export const total = (list, f) => list.reduce((sum, v) => sum + sign(v) * value(v, f), 0)

export const inMonth = (v, m) => String(v.date || '').startsWith(m)
export const monthName = (m) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })

export function monthsBetween(from, to) {
  if (!from || !to) return []
  const months = []
  let [y, m] = from.split('-').map(Number)
  while (`${y}-${String(m).padStart(2, '0')}` <= to.slice(0, 7)) {
    months.push(`${y}-${String(m).padStart(2, '0')}`)
    if (++m > 12) {
      m = 1
      y += 1
    }
  }
  return months
}

export function buildStatutoryUrl(pathname, { from, to, m, k, party, pos, hsn, desc, nature, group, ledger, mode, refresh } = {}) {
  const p = new URLSearchParams()
  if (from) p.set('from', from)
  if (to) p.set('to', to)
  if (m) p.set('m', m)
  if (k) p.set('k', k)
  if (party !== undefined && party !== null && party !== '') p.set('party', party)
  if (pos !== undefined && pos !== null && pos !== '') p.set('pos', pos)
  if (hsn !== undefined && hsn !== null && hsn !== '') p.set('hsn', hsn)
  if (desc !== undefined && desc !== null && desc !== '') p.set('desc', desc)
  if (nature !== undefined && nature !== null && nature !== '') p.set('nature', nature)
  if (group !== undefined && group !== null && group !== '') p.set('group', group)
  if (ledger !== undefined && ledger !== null && ledger !== '') p.set('ledger', ledger)
  if (mode !== undefined && mode !== null && mode !== '') p.set('mode', mode)
  if (refresh) p.set('refresh', String(refresh))
  const qs = p.toString()
  return qs ? `${pathname}?${qs}` : pathname
}

export const isGstr1Relevant = (v) => Boolean(v?.gstr1_relevant ?? v?.outward)
export const isGstr3bRelevant = (v) => Boolean(v?.relevant)

const note = (v) => v.base === 'Credit Note' || v.base === 'Debit Note'
const tax = (v) => value(v, 'tax')
const exp = (v) => v.outward && v.country !== '' && v.country !== 'India'
const sez = (v) => v.outward && String(v.reg_type || '').includes('SEZ')
const deemed = (v) => v.outward && String(v.reg_type || '').includes('Deemed')
const b2b = (v) => v.outward && Boolean(v.gstin) && !exp(v)
const b2c = (v) => v.outward && !v.gstin && !exp(v)
const large = (v) => b2c(v) && !note(v) && (v.igst || 0) > 0 && (v.invoice || 0) > 100000
const nilExempt = (v) => Boolean(v.is_nil_exempt)
const none = () => false
const s = (key, label, match, extra) => ({ key, label, match, ...extra })

export const GSTR1 = [
  s('b2b', 'B2B Invoices - 4A, 4B, 4C, 6B, 6C', (v) => b2b(v) && !note(v) && !nilExempt(v)),
  s('b2cl', 'B2C (Large) Invoices - 5A, 5B', large, { register: true }),
  s('exp', 'Exports Invoices - 6A', (v) => exp(v) && !note(v)),
  s('cdnr', 'Credit or Debit Notes (Registered) - 9B', (v) => b2b(v) && note(v)),
  s('cdnur', 'Credit or Debit Notes (Unregistered) - 9B', (v) => b2c(v) && note(v)),
  s('ab2b', 'Amended B2B Invoices - 9A', (v) => Boolean(v.amended) && b2b(v) && !note(v)),
  s('ab2cl', 'Amended B2C (Large) Invoices - 9A', (v) => Boolean(v.amended) && large(v)),
  s('aexp', 'Amended Exports Invoices - 9A', (v) => Boolean(v.amended) && exp(v) && !note(v)),
  s('acdnr', 'Amended Credit or Debit Notes (Registered) - 9C', (v) => Boolean(v.amended) && b2b(v) && note(v)),
  s('acdnur', 'Amended Credit or Debit Notes (Unregistered) - 9C', (v) => Boolean(v.amended) && b2c(v) && note(v)),
  s('b2cs', 'B2C (Small) Invoices - 7', (v) => b2c(v) && !note(v) && !large(v) && !nilExempt(v)),
  s('nil-rated', 'Nil Rated Invoices - 8A, 8B, 8C, 8D', (v) => v.outward && nilExempt(v)),
  s('adv-rec', 'Advance Received - 11A(1), 11A(2)', none, { register: true }),
  s('adv-adj', 'Adjustment of Advance - 11B(1), 11B(2)', none, { register: true }),
]

export const GSTR3B_OUTWARD = [
  s(
    'g3b-out-taxable',
    '3.1(a) Outward taxable supplies (other than zero rated, nil rated and exempted)',
    (v) => v.outward && !exp(v) && !sez(v) && !nilExempt(v) && !v.is_non_gst && tax(v) > 0
  ),
  s(
    'g3b-out-zero',
    '3.1(b) Outward taxable supplies (zero rated)',
    (v) => v.outward && (exp(v) || sez(v))
  ),
  s(
    'g3b-out-nil',
    '3.1(c) Other outward supplies (Nil rated, exempted)',
    (v) => v.outward && nilExempt(v) && !exp(v) && !sez(v) && !v.is_non_gst
  ),
  s(
    'g3b-in-rcm',
    '3.1(d) Inward supplies (liable to reverse charge)',
    (v) => !v.outward && Boolean(v.is_rcm)
  ),
  s(
    'g3b-non-gst',
    '3.1(e) Non-GST outward supplies',
    (v) => v.outward && Boolean(v.is_non_gst)
  ),
]

export const GSTR3B_ITC = [
  s(
    'g3b-itc-all',
    '4(A)(5) All other ITC (Inward supplies as per books)',
    (v) =>
      v.relevant &&
      !v.outward &&
      tax(v) > 0 &&
      !v.is_import_goods &&
      !v.is_import_services &&
      !v.is_rcm &&
      !v.is_isd &&
      !v.is_itc_reversal &&
      !v.is_itc_ineligible
  ),
]

export const GSTR3B_EXTRAS = [
  s(
    'g3b-out-total',
    'Total Outward Supplies',
    (v) => v.outward,
    { group: '3.1 Outward & Reverse Charge Supplies', requireRelevant: true }
  ),
  s(
    'g3b-itc-imp-goods',
    '4(A)(1) Import of goods',
    (v) => v.relevant && !v.outward && Boolean(v.is_import_goods) && tax(v) > 0,
    { group: '4. Eligible ITC', requireRelevant: true }
  ),
  s(
    'g3b-itc-imp-services',
    '4(A)(2) Import of services',
    (v) => v.relevant && !v.outward && Boolean(v.is_import_services) && tax(v) > 0,
    { group: '4. Eligible ITC', requireRelevant: true }
  ),
  s(
    'g3b-itc-rcm',
    '4(A)(3) Inward supplies liable to reverse charge',
    (v) => v.relevant && !v.outward && Boolean(v.is_rcm) && tax(v) > 0,
    { group: '4. Eligible ITC', requireRelevant: true }
  ),
  s(
    'g3b-itc-isd',
    '4(A)(4) Input Service Distributor (ISD)',
    (v) => v.relevant && !v.outward && Boolean(v.is_isd) && tax(v) > 0,
    { group: '4. Eligible ITC', requireRelevant: true }
  ),
  s(
    'g3b-itc-reversed',
    '4(B) ITC Reversed',
    (v) => v.relevant && !v.outward && Boolean(v.is_itc_reversal) && tax(v) > 0,
    { group: '4. Eligible ITC', requireRelevant: true }
  ),
  s(
    'g3b-itc-net',
    '4(C) Net ITC Available',
    (v) => v.relevant && !v.outward && !v.is_itc_ineligible && tax(v) > 0,
    { group: '4. Eligible ITC', requireRelevant: true }
  ),
  s(
    'g3b-itc-ineligible',
    '4(D) Ineligible ITC',
    (v) => v.relevant && !v.outward && Boolean(v.is_itc_ineligible) && tax(v) > 0,
    { group: '4. Eligible ITC', requireRelevant: true }
  ),
  s(
    'g3b-in-exempt-inter',
    '5. Exempt, Nil-rated & Non-GST Inward Supplies (Inter-state)',
    (v) => v.relevant && !v.outward && Boolean(v.is_inward_nil_exempt) && Boolean(v.is_inter_state),
    { group: '5. Exempt, Nil-rated and Non-GST Inward Supplies', requireRelevant: true }
  ),
  s(
    'g3b-in-exempt-intra',
    '5. Exempt, Nil-rated & Non-GST Inward Supplies (Intra-state)',
    (v) => v.relevant && !v.outward && Boolean(v.is_inward_nil_exempt) && !v.is_inter_state,
    { group: '5. Exempt, Nil-rated and Non-GST Inward Supplies', requireRelevant: true }
  ),
  s(
    'g3b-interest',
    '5.1 Interest payable',
    (v) => Boolean(v.is_interest),
    { group: '5.1 Interest and Late Fee', requireRelevant: false }
  ),
  s(
    'g3b-late-fee',
    '5.1 Late fee payable',
    (v) => Boolean(v.is_late_fee),
    { group: '5.1 Interest and Late Fee', requireRelevant: false }
  ),
  s(
    'g3b-pay-igst',
    '6.1 Payment of Tax — Integrated Tax (IGST)',
    (v) => Boolean(v.is_tax_payment) && (v.igst || 0) > 0,
    { group: '6.1 Payment of Tax', taxField: 'igst', requireRelevant: false }
  ),
  s(
    'g3b-pay-cgst',
    '6.1 Payment of Tax — Central Tax (CGST)',
    (v) => Boolean(v.is_tax_payment) && (v.cgst || 0) > 0,
    { group: '6.1 Payment of Tax', taxField: 'cgst', requireRelevant: false }
  ),
  s(
    'g3b-pay-sgst',
    '6.1 Payment of Tax — State/UT Tax (SGST/UTGST)',
    (v) => Boolean(v.is_tax_payment) && (v.sgst || 0) > 0,
    { group: '6.1 Payment of Tax', taxField: 'sgst', requireRelevant: false }
  ),
  s(
    'g3b-pay-cess',
    '6.1 Payment of Tax — Cess',
    (v) => Boolean(v.is_tax_payment) && (v.cess || 0) > 0,
    { group: '6.1 Payment of Tax', taxField: 'cess', requireRelevant: false }
  ),
]

// Each group splits into supplies, credit notes and debit notes.
const split = (key, label, match, who) =>
  s(key, label, match, {
    children: [
      s(`${key}-s`, `${who} supplies`, (v) => match(v) && !note(v)),
      s(`${key}-c`, `Credit notes: ${who}`, (v) => match(v) && v.base === 'Credit Note'),
      s(`${key}-d`, `Debit notes: ${who}`, (v) => match(v) && v.base === 'Debit Note'),
    ],
  })
const taxed = (test) => (v) => test(v) && tax(v) > 0
const special = (v) => sez(v) || deemed(v)

const payable = [
  split('a-b2c', 'Supplies to Unregistered Persons Including Credit/Debit Note (B2C)', taxed(b2c), 'B2C'),
  split('a-b2b', 'Supplies to Registered Persons Including Credit/Debit Note (B2B)', taxed((v) => b2b(v) && !special(v)), 'B2B'),
  split('a-exp', 'Exports with Payment of Tax Including Credit/Debit Note', taxed(exp), 'Export'),
  split('a-sez', 'SEZ Supplies with Payment of Tax Including Credit/Debit Note', taxed(sez), 'SEZ'),
  split('a-dee', 'Deemed Exports Including Credit/Debit Note', taxed(deemed), 'Deemed export'),
  s('a-rcm', 'Inward Supplies on Which Tax Is to Be Paid on Reverse Charge Basis', (v) => !v.outward && Boolean(v.is_rcm) && tax(v) > 0),
]
const exempt = (v) => v.outward && tax(v) === 0
const taxability = (v) => String(v.taxability || '').toLowerCase()
const nature = (v) => String(v.nature_of_txn || '').toLowerCase()
const registrationType = (v) => String(v.reg_type || '').toLowerCase()
const country = (v) => String(v.country || '').toLowerCase()
const nilRated = (v) =>
  exempt(v) && (taxability(v).includes('nil') || registrationType(v).includes('nil') || nature(v).includes('nil') || String(v.type || '').toLowerCase().includes('nil'))
const exemptRated = (v) =>
  exempt(v) && !nilRated(v) && (taxability(v).includes('exempt') || registrationType(v).includes('exempt') || nature(v).includes('exempt') || String(v.type || '').toLowerCase().includes('exempt') || v.is_nil_exempt)
const exportWithoutTax = (v) =>
  v.outward && tax(v) === 0 && (nature(v).includes('export') || (country(v) && country(v) !== 'india'))
const exportInvoiceWithoutTax = (v) => exportWithoutTax(v) && !note(v)
const exportCreditNoteWithoutTax = (v) => exportWithoutTax(v) && v.base === 'Credit Note'
const exportDebitNoteWithoutTax = (v) => exportWithoutTax(v) && v.base === 'Debit Note'
const sezWithoutTax = (v) =>
  v.outward && tax(v) === 0 && (registrationType(v).includes('sez') || nature(v).includes('sez'))
const outwardReverseCharge = (v) => v.outward && Boolean(v.is_rcm)
const nonPayable = (v) =>
  exportWithoutTax(v) || sezWithoutTax(v) || outwardReverseCharge(v) || exemptRated(v) || nilRated(v)
const itc = (v) => v.relevant && !v.outward && v.base !== 'Debit Note' && tax(v) > 0
const itcReversal = (v) => v.relevant && !v.outward && v.base === 'Debit Note' && tax(v) > 0
const itcNet = (v) => v.relevant && !v.outward && tax(v) > 0

export const ANNUAL = [
  s('payable', 'Outward and Inward Supplies on Which Tax is Payable (Including Advances)', (v) => v.outward && tax(v) > 0, {
    children: payable,
  }),
  s('nil', 'Outward Supplies on Which Tax Is Not Payable', nonPayable, {
    children: [
      s('nil-export', 'Exports without Payment of Tax Including Credit/Debit Note', exportWithoutTax, {
        children: [
          s('nil-export-invoices', 'Exports without Payment of Tax', exportInvoiceWithoutTax),
          s('nil-export-credit-notes', 'Credit Notes Issued for Exports without Payment of Tax', exportCreditNoteWithoutTax),
          s('nil-export-debit-notes', 'Debit Notes Issued for Exports without Payment of Tax', exportDebitNoteWithoutTax),
        ],
      }),
      split('nil-sez', 'SEZ Supplies without Payment of Tax Including Credit/Debit Note', sezWithoutTax, 'SEZ'),
      split('nil-rcm', 'Outward Supplies Subject to Reverse Charge Including Credit/Debit Note', outwardReverseCharge, 'Reverse charge'),
      split('nil-exempt', 'Exempted Supplies Including Credit/Debit Note', exemptRated, 'Exempted'),
      split('nil-rated', 'Nil Rated Supplies Including Credit/Debit Note', nilRated, 'Nil rated'),
    ],
  }),
  s('missing-inv', 'Missing Invoice Reported in Current Period', none),
  s('itc', 'Input Tax Credit', itc, {
    children: [s('itc-s', 'Input tax credit on inward supplies', itc)],
  }),
  s('itc-reversal', 'Reversal of Input Tax Credit, Adjusted and Ineligible Input Tax Credit Declared', itcReversal, {
    children: [s('itc-rev-d', 'Inward debit notes / ITC reversal', itcReversal)],
  }),
  s('itc-net', 'Total Input Tax Credit After Reversal & Ineligible Input Tax Credit', itcNet),
  s('interest', 'Interest, Late Fee, Penalty and Others', (v) => Boolean(v.is_interest_fee)),
]

export function buildHsnSummaryFromVouchers(vouchers = [], { outward = true } = {}) {
  const buckets = new Map()
  for (const v of vouchers) {
    if (Boolean(v.outward) !== outward || !v.relevant || v.issue) continue
    const rowSign = v.base === (outward ? 'Credit Note' : 'Debit Note') ? -1 : 1
    const items = Array.isArray(v.hsn_items) ? v.hsn_items : []
    if (items.length === 0) {
      const hsn = 'Not specified'
      const desc = v.type || 'Supplies'
      const key = `${hsn}::${desc}`
      const cur = buckets.get(key) || {
        hsn,
        description: desc,
        uqc: '—',
        count: 0,
        total_value: 0,
        taxable: 0,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
        tax: 0,
      }
      cur.count += 1
      cur.total_value += rowSign * (v.invoice || 0)
      cur.taxable += rowSign * (v.taxable || 0)
      cur.igst += rowSign * (v.igst || 0)
      cur.cgst += rowSign * (v.cgst || 0)
      cur.sgst += rowSign * (v.sgst || 0)
      cur.cess += rowSign * (v.cess || 0)
      cur.tax = cur.igst + cur.cgst + cur.sgst + cur.cess
      buckets.set(key, cur)
      continue
    }

    const totalItemTaxable = items.reduce((sum, i) => sum + (i.taxable || 0), 0) || v.taxable || 1
    for (const item of items) {
      const share = totalItemTaxable ? (item.taxable || 0) / totalItemTaxable : 1 / items.length
      const hsn = item.hsn || 'Not specified'
      const desc = item.description || 'Supplies'
      const key = `${hsn}::${desc}`
      const cur = buckets.get(key) || {
        hsn,
        description: desc,
        uqc: item.uqc || '—',
        quantity: 0,
        count: 0,
        total_value: 0,
        taxable: 0,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
        tax: 0,
      }
      cur.count += 1
      cur.quantity += rowSign * (Number.parseFloat(item.qty_text || '') || 0)
      cur.total_value += rowSign * (v.invoice || 0) * share
      cur.taxable += rowSign * (item.taxable || (v.taxable || 0) * share)
      cur.igst += rowSign * (v.igst || 0) * share
      cur.cgst += rowSign * (v.cgst || 0) * share
      cur.sgst += rowSign * (v.sgst || 0) * share
      cur.cess += rowSign * (v.cess || 0) * share
      cur.tax = cur.igst + cur.cgst + cur.sgst + cur.cess
      buckets.set(key, cur)
    }
  }
  return [...buckets.values()].map((row) => ({
    ...row,
    tax_rate: row.taxable ? ((row.igst + row.cgst + row.sgst) * 100) / row.taxable : 0,
  }))
}

export function buildDocumentSummaryFromVouchers(vouchers = []) {
  const buckets = new Map()
  for (const v of vouchers) {
    if (!v.outward) continue
    const nature =
      v.base === 'Credit Note'
        ? 'Credit Note'
        : v.base === 'Debit Note'
          ? 'Debit Note'
          : 'Invoices for outward supply'
    const cur = buckets.get(nature) || {
      nature,
      numbers: [],
      total: 0,
      cancelled: 0,
    }
    cur.total += 1
    if (v.number) cur.numbers.push(v.number)
    buckets.set(nature, cur)
  }
  return [...buckets.values()].map((b) => ({
    nature: b.nature,
    sr_from: b.numbers[0] || '—',
    sr_to: b.numbers[b.numbers.length - 1] || '—',
    total: b.total,
    cancelled: b.cancelled,
    net_issued: Math.max(b.total - b.cancelled, 0),
  }))
}
