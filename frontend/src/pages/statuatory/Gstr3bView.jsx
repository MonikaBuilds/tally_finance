import StatutoryTable from './StatutoryTable'
import { GSTR3B_ITC, GSTR3B_OUTWARD, MONEY, formatAmount, isGstr3bRelevant, total } from './gstUtils'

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

export default function Gstr3bView({ scoped, company, companyFy, month, openRoute }) {
  const gstin = company?.gstin || companyFy?.gstin || 'Not available'
  const relevant = scoped.filter(isGstr3bRelevant)
  const included = relevant.filter((v) => !v.issue)
  const notRelevant = scoped.filter((v) => !isGstr3bRelevant(v))
  const uncertain = relevant.filter((v) => Boolean(v.issue))

  const makeRow = (label, list, open, extra = {}) => ({
    cells: [label, list.length || '', ...MONEY.map((f) => formatAmount(total(list, f)))],
    open,
    ...extra,
  })

  const outwardRows = [
    ...GSTR3B_OUTWARD.map((s) =>
      makeRow(
        s.label,
        included.filter(s.match),
        openRoute('/reports/statutory/gst/vouchers', { k: s.key, ...(month && { m: month }) })
      )
    ),
    makeRow(
      'Total Outward Supplies',
      included.filter((v) => v.outward),
      openRoute('/reports/statutory/gst/vouchers', { k: 'g3b-out-total', ...(month && { m: month }) }),
      { total: true }
    ),
  ]

  const itcRows = GSTR3B_ITC.map((s) =>
    makeRow(
      s.label,
      included.filter(s.match),
      openRoute('/reports/statutory/gst/vouchers', { k: s.key, ...(month && { m: month }) })
    )
  )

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
          <strong>{notRelevant.length}</strong>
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

      <h3 className="st-subheading">3.1 Outward &amp; Reverse Charge Supplies</h3>
      <StatutoryTable head={GSTR3B_HEAD} rows={outwardRows} />

      <h3 className="st-subheading" style={{ marginTop: 18 }}>
        4. Eligible ITC
      </h3>
      <StatutoryTable head={GSTR3B_HEAD} rows={itcRows} />
    </>
  )
}
