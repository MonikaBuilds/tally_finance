import { formatAmount, formatDay } from './gstUtils'

function openVoucher(navigate, row) {
  if (!row?.voucher_type || !row?.voucher_number) return
  const vp = new URLSearchParams({
    voucher_type: row.voucher_type,
    voucher_number: row.voucher_number,
  })
  if (row.date) vp.set('date', row.date)
  if (row.party) vp.set('ledger_name', row.party)
  navigate(`/reports/voucher?${vp.toString()}`)
}

export default function ChallanReconciliationReport({ data, companyFy, navigate }) {
  const company = data?.company || {}
  const gstin = company.gstin || companyFy?.gstin || 'Not available'
  const records = data?.records || []

  const totalAmount = records.reduce((sum, r) => sum + (Number(r.amount) || 0), 0)

  const columns = [
    { key: 'date', render: (r) => (r._isTotal ? <strong>Total</strong> : formatDay(r.date)) },
    { key: 'particulars', render: (r) => (r._isTotal ? '' : r.particulars || '—') },
    { key: 'voucher_type', render: (r) => r.voucher_type || '' },
    { key: 'voucher_number', render: (r) => r.voucher_number || '' },
    { key: 'type_of_tax_payment', render: (r) => r.type_of_tax_payment || '' },
    { key: 'period_from', render: (r) => (r.period_from ? formatDay(r.period_from) : '') },
    { key: 'period_to', render: (r) => (r.period_to ? formatDay(r.period_to) : '') },
    { key: 'type_of_payment', render: (r) => r.type_of_payment || '' },
    { key: 'mode_of_payment', render: (r) => r.mode_of_payment || '' },
    { key: 'bank_name', render: (r) => r.bank_name || '' },
    { key: 'cpin', render: (r) => r.cpin || '' },
    { key: 'cin', render: (r) => r.cin || '' },
    { key: 'brn_utr', render: (r) => r.brn_utr || '' },
    { key: 'instrument_number', render: (r) => r.instrument_number || '' },
    { key: 'instrument_date', render: (r) => (r.instrument_date ? formatDay(r.instrument_date) : '') },
    { key: 'payment_date', render: (r) => (r.payment_date ? formatDay(r.payment_date) : '') },
    {
      key: 'amount',
      align: 'right',
      render: (r) =>
        r._isTotal ? (
          <strong>{formatAmount(totalAmount)}</strong>
        ) : r.amount ? (
          formatAmount(r.amount)
        ) : (
          ''
        ),
    },
  ]

  const rows = records.length > 0 ? [...records, { _isTotal: true }] : []

  const handleRowKeyDown = (event, row) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      openVoucher(navigate, row)
    }
  }

  return (
    <div className="native-gst-report">
      <div className="st-meta-grid">
        <div className="st-meta-item">
          <span>GST Registration</span>
          <strong>{gstin}</strong>
        </div>
        <div className="st-meta-item">
          <span>Report Mode</span>
          <strong>Reconciliation</strong>
        </div>
        <div className="st-meta-item">
          <span>Challans Found</span>
          <strong>{records.length}</strong>
        </div>
      </div>

      <h3 className="st-subheading">(Reconciliation)</h3>

      <div className="data-table-scroll st-table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th rowSpan={2}>Date</th>
              <th rowSpan={2}>Particulars</th>
              <th rowSpan={2}>Vch Type</th>
              <th rowSpan={2}>Vch No.</th>
              <th rowSpan={2}>Type of Tax Payment</th>
              <th colSpan={2} style={{ textAlign: 'center' }}>Payment Period</th>
              <th rowSpan={2}>Type of Payment</th>
              <th rowSpan={2}>Mode of payment</th>
              <th rowSpan={2}>Bank Name</th>
              <th rowSpan={2}>Common Portal Identification Number (CPIN)</th>
              <th rowSpan={2}>Challan Identification Number (CIN)</th>
              <th rowSpan={2}>BRN / UTR</th>
              <th rowSpan={2}>Instrument Number</th>
              <th rowSpan={2}>Instrument Date</th>
              <th rowSpan={2}>Payment Date</th>
              <th rowSpan={2} className="is-numeric">Amount</th>
            </tr>
            <tr>
              <th>From</th>
              <th>To</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="empty-state">
                  Tally returned no GST challan payments for this period.
                </td>
              </tr>
            ) : (
              rows.map((row, index) => {
                const clickable = Boolean(!row._isTotal && row.voucher_type && row.voucher_number)
                return (
                  <tr
                    key={row.guid || index}
                    className={`${clickable ? 'data-table-row--clickable' : ''}${row._isTotal ? ' st-total' : ''}`.trim()}
                    onClick={clickable ? () => openVoucher(navigate, row) : undefined}
                    onKeyDown={clickable ? (event) => handleRowKeyDown(event, row) : undefined}
                    tabIndex={clickable ? 0 : undefined}
                    role={clickable ? 'button' : undefined}
                  >
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className={column.align === 'right' ? 'is-numeric' : undefined}
                      >
                        {column.render(row)}
                      </td>
                    ))}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
