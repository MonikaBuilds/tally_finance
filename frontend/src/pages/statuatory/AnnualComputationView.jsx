import StatutoryTable from './StatutoryTable'
import {
  ANNUAL,
  MONEY,
  buildHsnSummaryFromVouchers,
  formatAmount,
  isGstr3bRelevant,
  total,
} from './gstUtils'

const ANNUAL_HEAD = [
  'Particulars',
  'Vouchers',
  'Taxable amount',
  'IGST',
  'CGST',
  'SGST/UTGST',
  'Cess',
  'Tax amount',
  'Invoice amount',
]

export default function AnnualComputationView({
  scoped,
  company,
  companyFy,
  hsnOutward = [],
  hsnInward = [],
  month,
  openRoute,
}) {
  const gstin = company?.gstin || companyFy?.gstin || 'Not available'
  const regType = company?.gst_registration_type || companyFy?.gst_registration_type || '—'
  const state = company?.state || companyFy?.state || '—'

  const relevant = scoped.filter(isGstr3bRelevant)
  const included = relevant.filter((v) => !v.issue)
  const notRelevant = scoped.filter((v) => !isGstr3bRelevant(v))
  const uncertain = relevant.filter((v) => Boolean(v.issue))

  const findItem = (key) => ANNUAL.find((x) => x.key === key)
  const payable = findItem('payable')
  const nilItem = findItem('nil')
  const missingItem = findItem('missing-inv')
  const itcItem = findItem('itc')
  const itcRevItem = findItem('itc-reversal')
  const itcNetItem = findItem('itc-net')
  const interestItem = findItem('interest')

  const payableList = included.filter(payable.match)
  // Keep the Tally tax-not-payable classification available for included
  // return vouchers based on live voucher taxability, export/SEZ, and RCM fields.
  const nilList = included.filter(nilItem.match)
  const missingList = included.filter(missingItem.match)
  const totalLiabilityList = [...payableList, ...nilList, ...missingList]

  const itcGrossList = included.filter(itcItem.match)
  const itcRevList = scoped.filter((v) => !v.issue && itcRevItem.match(v))
  const itcNetList = included.filter(itcNetItem.match)
  const interestList = scoped.filter((v) => !v.issue && interestItem.match(v))

  const makeRow = (label, list, open, extra = {}) => ({
    cells: [label, list.length || '', ...MONEY.map((f) => formatAmount(total(list, f)))],
    open,
    ...extra,
  })

  const makePositiveRow = (label, list, open, extra = {}) => ({
    cells: [
      label,
      list.length || '',
      ...MONEY.map((f) => {
        const val = list.reduce(
          (sum, v) => sum + (f === 'tax' ? (v.igst || 0) + (v.cgst || 0) + (v.sgst || 0) + (v.cess || 0) : v[f] || 0),
          0
        )
        return formatAmount(val)
      }),
    ],
    open,
    ...extra,
  })

  const outwardHsnRows = month ? buildHsnSummaryFromVouchers(scoped, { outward: true }) : hsnOutward
  const inwardHsnRows = month ? buildHsnSummaryFromVouchers(scoped, { outward: false }) : hsnInward

  const sumHsn = (rows) =>
    rows.reduce(
      (acc, r) => ({
        count: acc.count + (r.count || 0),
        taxable: acc.taxable + (r.taxable || 0),
        igst: acc.igst + (r.igst || 0),
        cgst: acc.cgst + (r.cgst || 0),
        sgst: acc.sgst + (r.sgst || 0),
        cess: acc.cess + (r.cess || 0),
        tax: acc.tax + (r.tax || 0),
        invoice: acc.invoice + (r.total_value || 0),
      }),
      { count: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, tax: 0, invoice: 0 }
    )

  const outHsnTotals = sumHsn(outwardHsnRows)
  const inHsnTotals = sumHsn(inwardHsnRows)

  const hsnRow = (label, totals, side) => ({
    cells: [
      label,
      totals.count || '',
      formatAmount(totals.taxable),
      formatAmount(totals.igst),
      formatAmount(totals.cgst),
      formatAmount(totals.sgst),
      formatAmount(totals.cess),
      formatAmount(totals.tax),
      formatAmount(totals.invoice),
    ],
    open: openRoute('/reports/statutory/gst/annual-computation/hsn', {
      k: side,
      ...(month && { m: month }),
    }),
  })

  const rows = [
    { cells: ['Liability', '', '', '', '', '', '', '', ''], section: true },
    makeRow(
      payable.label,
      payableList,
      openRoute('/reports/statutory/gst/annual-computation/summary', { k: payable.key, ...(month && { m: month }) })
    ),
    makeRow(
      nilItem.label,
      nilList,
      openRoute('/reports/statutory/gst/annual-computation/summary', { k: nilItem.key, ...(month && { m: month }) })
    ),
    makeRow(
      missingItem.label,
      missingList,
      openRoute('/reports/statutory/gst/vouchers', { k: missingItem.key, ...(month && { m: month }) })
    ),
    makeRow('Total Liability', totalLiabilityList, undefined, { total: true }),

    { cells: ['Input Tax Credit', '', '', '', '', '', '', '', ''], section: true },
    makeRow(
      itcItem.label,
      itcGrossList,
      openRoute('/reports/statutory/gst/annual-computation/summary', { k: itcItem.key, ...(month && { m: month }) })
    ),
    makePositiveRow(
      itcRevItem.label,
      itcRevList,
      openRoute('/reports/statutory/gst/annual-computation/summary', { k: itcRevItem.key, ...(month && { m: month }) })
    ),
    makeRow('Total Input Tax Credit After Reversal & Ineligible Input Tax Credit', itcNetList, undefined, {
      total: true,
    }),

    makeRow(
      interestItem.label,
      interestList,
      openRoute('/reports/statutory/gst/annual-computation/summary', { k: interestItem.key, ...(month && { m: month }) })
    ),

    { cells: ['HSN/SAC Summary', '', '', '', '', '', '', '', ''], section: true },
    hsnRow('Summary of Outward Supplies', outHsnTotals, 'outward'),
    hsnRow('Summary of Inward Supplies', inHsnTotals, 'inward'),
  ]

  return (
    <>
      <div className="st-meta-grid">
        <div className="st-meta-item">
          <span>GST Registration</span>
          <strong>{gstin}</strong>
        </div>
        <div className="st-meta-item">
          <span>Registration Type</span>
          <strong>{regType}</strong>
        </div>
        <div className="st-meta-item">
          <span>State / Place</span>
          <strong>{state}</strong>
        </div>
      </div>

      <div className="st-counts-grid">
        <div className="st-count">
          <span>Total Vouchers</span>
          <strong>{scoped.length}</strong>
        </div>
        <div className="st-count">
          <span>Included in Return</span>
          <strong>
            <button
              type="button"
              onClick={openRoute('/reports/statutory/gst/vouchers', {
                k: 'all',
                ...(month && { m: month }),
              })}
            >
              {included.length}
            </button>
          </strong>
        </div>
        <div className="st-count">
          <span>Not Relevant for This Return</span>
          <strong>
            <button
              type="button"
              onClick={openRoute('/reports/statutory/gst/vouchers', {
                k: 'not-relevant',
                ...(month && { m: month }),
              })}
            >
              {notRelevant.length}
            </button>
          </strong>
        </div>
        <div className={`st-count${uncertain.length > 0 ? ' st-count--warn' : ''}`}>
          <span>Uncertain Transactions (Corrections needed)</span>
          <strong>
            <button
              type="button"
              onClick={openRoute('/reports/statutory/gst/vouchers', {
                k: 'uncertain',
                ...(month && { m: month }),
              })}
            >
              {uncertain.length}
            </button>
          </strong>
        </div>
      </div>

      <StatutoryTable head={ANNUAL_HEAD} rows={rows} />
    </>
  )
}
