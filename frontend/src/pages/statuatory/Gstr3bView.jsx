import StatutoryTable from './StatutoryTable'
import {
  GSTR3B_EXTRAS,
  GSTR3B_INTERSTATE,
  GSTR3B_ITC,
  GSTR3B_ITC_DETAILS,
  GSTR3B_OUTWARD,
  MONEY,
  formatAmount,
  isGstr3bRelevant,
  total,
} from './gstUtils'

const GSTR3B_HEAD = [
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

const PAYMENT_HEAD = [
  'Particulars',
  'Vouchers',
  'Tax Payable / Paid',
  'Paid through Cash',
  'Paid through ITC',
  'Total Tax',
]

const findExtra = (key) =>
  GSTR3B_EXTRAS.find((s) => s.key === key) ||
  GSTR3B_ITC_DETAILS.find((s) => s.key === key)

export default function Gstr3bView({ scoped, company, companyFy, month, openRoute }) {
  const gstin = company?.gstin || companyFy?.gstin || 'Not available'
  const relevant = scoped.filter(isGstr3bRelevant)
  const included = relevant.filter((v) => !v.issue)
  const notRelevant = scoped.filter((v) => !isGstr3bRelevant(v))
  const uncertain = relevant.filter((v) => Boolean(v.issue))
  const nonErrorScoped = scoped.filter((v) => !v.issue)

  const openVoucherList = (k, extra = {}) =>
    openRoute('/reports/statutory/gst/vouchers', {
      k,
      ...(month && { m: month }),
      ...extra,
    })

  const makeRow = (label, list, open, extra = {}) => ({
    cells: [label, list.length || '', ...MONEY.map((f) => formatAmount(total(list, f)))],
    open,
    ...extra,
  })

  const outwardRows = [
    ...GSTR3B_OUTWARD.map((s) =>
      makeRow(s.label, included.filter(s.match), openVoucherList(s.key))
    ),
    makeRow(
      'Total Outward Supplies',
      included.filter((v) => v.outward),
      openVoucherList('g3b-out-total'),
      { total: true }
    ),
  ]

  // 3.2 Inter-State Supplies with Place-of-Supply breakdown when present
  const interstateRows = GSTR3B_INTERSTATE.flatMap((s) => {
    const matched = included.filter(s.match)
    const headerRow = makeRow(s.label, matched, openVoucherList(s.key))
    if (matched.length === 0) return [headerRow]

    const byPos = new Map()
    for (const v of matched) {
      const pos = v.place_of_supply || 'Not specified'
      if (!byPos.has(pos)) byPos.set(pos, [])
      byPos.get(pos).push(v)
    }
    const posRows = [...byPos.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([pos, list]) =>
        makeRow(`  Place of Supply: ${pos}`, list, openVoucherList(s.key, { pos }))
      )
    return [headerRow, ...posRows]
  })

  // 4. Eligible ITC (A, B, C, D)
  const itcAvailableKeys = [
    'g3b-itc-imp-goods',
    'g3b-itc-imp-services',
    'g3b-itc-rcm',
    'g3b-itc-isd',
  ]
  const itcAvailableSections = [
    ...itcAvailableKeys.map(findExtra).filter(Boolean),
    ...GSTR3B_ITC,
  ]
  const itcAvailableMatched = itcAvailableSections.map((s) => ({
    section: s,
    list: included.filter(s.match),
  }))
  const itcAvailableAll = itcAvailableMatched.flatMap((x) => x.list)

  const revRulesSec = findExtra('g3b-itc-rev-rules')
  const revOthersSec = findExtra('g3b-itc-rev-others')
  const revAllSec = findExtra('g3b-itc-reversed')
  const reclaimedSec = findExtra('g3b-itc-reclaimed')
  const ineligibleSec = findExtra('g3b-itc-ineligible')

  const revRulesList = revRulesSec ? included.filter(revRulesSec.match) : []
  const revOthersList = revOthersSec ? included.filter(revOthersSec.match) : []
  const revAllList = revAllSec ? included.filter(revAllSec.match) : []
  const reclaimedList = reclaimedSec ? included.filter(reclaimedSec.match) : []
  const ineligibleList = ineligibleSec ? included.filter(ineligibleSec.match) : []

  const netItcCells = MONEY.map((f) =>
    formatAmount(total(itcAvailableAll, f) - total(revAllList, f))
  )

  const itcRows = [
    ...itcAvailableMatched.map(({ section, list }) =>
      makeRow(section.label, list, openVoucherList(section.key))
    ),
    makeRow(
      '4(A) Input Tax Credit Available (either in part or in full)',
      itcAvailableAll,
      undefined,
      { total: true }
    ),
    ...(revRulesSec
      ? [makeRow(revRulesSec.label, revRulesList, openVoucherList(revRulesSec.key))]
      : []),
    ...(revOthersSec
      ? [makeRow(revOthersSec.label, revOthersList, openVoucherList(revOthersSec.key))]
      : []),
    ...(revAllSec
      ? [
          makeRow(
            '4(B) Input Tax Credit Reversed',
            revAllList,
            openVoucherList(revAllSec.key),
            { total: true }
          ),
        ]
      : []),
    {
      cells: [
        '4(C) Net Input Tax Credit Available (A) - (B)',
        itcAvailableAll.length + revAllList.length || '',
        ...netItcCells,
      ],
      open: openVoucherList('g3b-itc-net'),
      total: true,
    },
    ...(reclaimedSec
      ? [makeRow(reclaimedSec.label, reclaimedList, openVoucherList(reclaimedSec.key))]
      : []),
    ...(ineligibleSec
      ? [
          makeRow(
            '4(D)(2) Ineligible ITC',
            ineligibleList,
            openVoucherList(ineligibleSec.key)
          ),
        ]
      : []),
  ]

  // 5. Exempt, Nil-rated and Non-GST Inward Supplies
  const exemptInwardRows = ['g3b-in-exempt-inter', 'g3b-in-exempt-intra']
    .map(findExtra)
    .filter(Boolean)
    .map((s) => makeRow(s.label, included.filter(s.match), openVoucherList(s.key)))

  // 5.1 Interest and Late Fee
  const interestFeeRows = ['g3b-interest', 'g3b-late-fee']
    .map(findExtra)
    .filter(Boolean)
    .map((s) => makeRow(s.label, nonErrorScoped.filter(s.match), openVoucherList(s.key)))

  // 6.1 Payment of Tax
  const paymentRows = ['g3b-pay-igst', 'g3b-pay-cgst', 'g3b-pay-sgst', 'g3b-pay-cess']
    .map(findExtra)
    .filter(Boolean)
    .map((s) => {
      const list = nonErrorScoped.filter(s.match)
      const headAmt = list.reduce((sum, v) => sum + (v[s.taxField] || 0), 0)
      const cashAmt = list.reduce((sum, v) => {
        const share = v.tax > 0 ? (v[s.taxField] || 0) / v.tax : 0
        return sum + (v.paid_cash || 0) * share
      }, 0)
      const itcAmt = list.reduce((sum, v) => {
        const share = v.tax > 0 ? (v[s.taxField] || 0) / v.tax : 0
        return sum + (v.paid_itc || 0) * share
      }, 0)
      const totalTaxAmt = list.reduce((sum, v) => sum + (v.tax || 0), 0)
      return {
        cells: [
          s.label,
          list.length || '',
          formatAmount(headAmt),
          formatAmount(cashAmt),
          formatAmount(itcAmt),
          formatAmount(totalTaxAmt),
        ],
        open: openVoucherList(s.key),
      }
    })

  return (
    <>
      <div className="st-meta-grid">
        <div className="st-meta-item">
          <span>GST Registration</span>
          <strong>{gstin}</strong>
        </div>
        <div className="st-meta-item">
          <span>Status</span>
          <strong>Not Filed</strong>
        </div>
        <div className="st-meta-item">
          <span>ARN</span>
          <strong>—</strong>
        </div>
        <div className="st-meta-item">
          <span>ARN Date</span>
          <strong>—</strong>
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
              onClick={openVoucherList('all')}
            >
              {included.length}
            </button>
          </strong>
        </div>
        <div className="st-count">
          <span>Not Relevant for This Return</span>
          <strong>{notRelevant.length}</strong>
        </div>
        <div className={`st-count${uncertain.length > 0 ? ' st-count--warn' : ''}`}>
          <span>Uncertain Transactions (Corrections needed)</span>
          <strong>
            <button
              type="button"
              onClick={openVoucherList('uncertain')}
            >
              {uncertain.length}
            </button>
          </strong>
        </div>
      </div>

      <h3 className="st-subheading">3.1 Outward &amp; Reverse Charge Supplies</h3>
      <StatutoryTable head={GSTR3B_HEAD} rows={outwardRows} />

      <h3 className="st-subheading" style={{ marginTop: 18 }}>
        3.2 Inter-State Supplies
      </h3>
      <StatutoryTable head={GSTR3B_HEAD} rows={interstateRows} />

      <h3 className="st-subheading" style={{ marginTop: 18 }}>
        4. Eligible ITC
      </h3>
      <StatutoryTable head={GSTR3B_HEAD} rows={itcRows} />

      <h3 className="st-subheading" style={{ marginTop: 18 }}>
        5. Exempt, Nil-rated and Non-GST Inward Supplies
      </h3>
      <StatutoryTable head={GSTR3B_HEAD} rows={exemptInwardRows} />

      <h3 className="st-subheading" style={{ marginTop: 18 }}>
        5.1 Interest and Late Fee
      </h3>
      <StatutoryTable head={GSTR3B_HEAD} rows={interestFeeRows} />

      <h3 className="st-subheading" style={{ marginTop: 18 }}>
        6.1 Payment of Tax
      </h3>
      <StatutoryTable head={PAYMENT_HEAD} rows={paymentRows} />
    </>
  )
}
