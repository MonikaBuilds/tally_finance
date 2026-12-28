import StatutoryTable from './StatutoryTable'
import { GSTR1, MONEY, formatAmount, isGstr1Relevant, total } from './gstUtils'

const GSTR1_HEAD = [
  'Particulars',
  'Vch Count (Summary)',
  'Taxable amount',
  'IGST',
  'CGST',
  'SGST/UTGST',
  'Cess',
  'Tax amount',
  'Invoice amount',
]

export default function Gstr1View({
  scoped,
  company,
  companyFy,
  hsnSummary = [],
  documentSummary = [],
  month,
  openRoute,
}) {
  const gstin = company?.gstin || companyFy?.gstin || 'Not available'
  const regType = company?.gst_registration_type || companyFy?.gst_registration_type || '—'
  const state = company?.state || companyFy?.state || '—'

  const relevantVouchers = scoped.filter(isGstr1Relevant)
  const included = relevantVouchers.filter((v) => !v.issue)
  const notRelevant = scoped.filter((v) => !isGstr1Relevant(v))
  const uncertain = relevantVouchers.filter((v) => Boolean(v.issue))

  const moneyCells = (list) => MONEY.map((f) => formatAmount(total(list, f)))
  const makeRow = (label, list, open, extra = {}) => ({
    cells: [label, list.length || '', ...moneyCells(list)],
    open,
    ...extra,
  })

  const returnRows = [
    ...GSTR1.map((section) =>
      makeRow(
        section.label,
        included.filter(section.match),
        openRoute(section.register ? '/reports/statutory/gst/vouchers' : '/reports/statutory/gst/gstr-1/summary', {
          k: section.key,
          ...(month && { m: month }),
        })
      )
    ),
    makeRow('Total', included, undefined, { total: true }),
  ]

  const hsnTotals = (hsnSummary || []).reduce(
    (acc, item) => ({
      taxable: acc.taxable + (item.taxable || 0),
      igst: acc.igst + (item.igst || 0),
      cgst: acc.cgst + (item.cgst || 0),
      sgst: acc.sgst + (item.sgst || 0),
      cess: acc.cess + (item.cess || 0),
      tax: acc.tax + (item.tax || 0),
      invoice: acc.invoice + (item.total_value || 0),
    }),
    { taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, tax: 0, invoice: 0 }
  )

  const docTotals = (documentSummary || []).reduce(
    (acc, item) => ({
      total: acc.total + (item.total || 0),
      cancelled: acc.cancelled + (item.cancelled || 0),
      net: acc.net + (item.net_issued || 0),
    }),
    { total: 0, cancelled: 0, net: 0 }
  )

  const summaryRows = [
    {
      cells: [
        'HSN/SAC Summary - 12',
        hsnSummary.length || '',
        formatAmount(hsnTotals.taxable),
        formatAmount(hsnTotals.igst),
        formatAmount(hsnTotals.cgst),
        formatAmount(hsnTotals.sgst),
        formatAmount(hsnTotals.cess),
        formatAmount(hsnTotals.tax),
        formatAmount(hsnTotals.invoice),
      ],
      open: openRoute('/reports/statutory/gst/gstr-1/hsn', { ...(month && { m: month }) }),
    },
    {
      cells: [
        'Document Summary - 13',
        docTotals.net || '',
        docTotals.total ? `${docTotals.total} issued / ${docTotals.cancelled} cancelled` : '',
        '',
        '',
        '',
        '',
        '',
        '',
      ],
      open: openRoute('/reports/statutory/gst/gstr-1/documents', { ...(month && { m: month }) }),
    },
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
        <div className="st-meta-item">
          <span>Last online GST activity</span>
          <strong>No Activity Found</strong>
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
                k: 'gstr1-included',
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
                k: 'gstr1-not-relevant',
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
                k: 'uncertain-gstr1',
                ...(month && { m: month }),
              })}
            >
              {uncertain.length}
            </button>
          </strong>
        </div>
      </div>

      <h3 className="st-subheading">Return View</h3>
      <StatutoryTable head={GSTR1_HEAD} rows={returnRows} />

      <h3 className="st-subheading" style={{ marginTop: 18 }}>
        HSN/SAC &amp; Document Summary
      </h3>
      <StatutoryTable head={GSTR1_HEAD} rows={summaryRows} />
    </>
  )
}
