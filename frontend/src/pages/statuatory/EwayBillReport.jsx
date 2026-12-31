import DataTable from '../../components/common/DataTable'
import StatutoryTable from './StatutoryTable'
import { buildStatutoryUrl, formatAmount, formatDay } from './gstUtils'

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

export default function EwayBillReport({
  data,
  companyFy,
  from,
  to,
  statusFilter,
  isVouchersView,
  navigate,
}) {
  const company = data?.company || {}
  const gstin = company.gstin || companyFy?.gstin || 'Not specified by Tally'
  const regType = company.gst_registration_type || companyFy?.gst_registration_type || '—'
  const state = company.state || companyFy?.state || '—'
  const summaryRows = data?.summary_rows || []
  const allVouchers = data?.vouchers || []
  const vouchers = statusFilter
    ? allVouchers.filter((v) => v.status === statusFilter)
    : allVouchers

  const goVouchers = (status) => () =>
    navigate(
      buildStatutoryUrl('/reports/statutory/gst/e-way-bill/vouchers', {
        from,
        to,
        ...(status ? { status } : {}),
      })
    )

  const detailColumns = [
    { key: 'date', label: 'Date', render: (r) => formatDay(r.date) },
    { key: 'party', label: 'Particulars', render: (r) => r.party || '—' },
    { key: 'voucher_type', label: 'Vch Type', render: (r) => r.voucher_type || '' },
    { key: 'voucher_number', label: 'Vch No.', render: (r) => r.voucher_number || '' },
    { key: 'party_gstin', label: 'Party GSTIN', render: (r) => r.party_gstin || '—' },
    { key: 'place_of_supply', label: 'Place of Supply', render: (r) => r.place_of_supply || '—' },
    {
      key: 'invoice_amount',
      label: 'Invoice Amount',
      align: 'right',
      render: (r) => (r.invoice_amount ? formatAmount(r.invoice_amount) : r.amount || ''),
    },
    { key: 'eway_bill_no', label: 'e-Way Bill No.', render: (r) => r.eway_bill_no || '—' },
    { key: 'eway_bill_date', label: 'e-Way Bill Date', render: (r) => formatDay(r.eway_bill_date) },
    { key: 'valid_upto', label: 'Valid Upto', render: (r) => r.valid_upto || '—' },
    { key: 'document_type', label: 'Document Type', render: (r) => r.document_type || '—' },
    { key: 'sub_type', label: 'Sub Type', render: (r) => r.sub_type || '—' },
    { key: 'transport_mode', label: 'Mode', render: (r) => r.transport_mode || '—' },
    { key: 'transporter_name', label: 'Transporter Name', render: (r) => r.transporter_name || '—' },
    { key: 'transporter_id', label: 'Transporter ID', render: (r) => r.transporter_id || '—' },
    { key: 'vehicle_number', label: 'Vehicle No.', render: (r) => r.vehicle_number || '—' },
    { key: 'vehicle_type', label: 'Vehicle Type', render: (r) => r.vehicle_type || '—' },
    { key: 'lr_number', label: 'LR / Doc No.', render: (r) => r.lr_number || '—' },
    { key: 'distance', label: 'Distance (km)', align: 'right', render: (r) => r.distance || '—' },
    { key: 'from_place', label: 'From Place', render: (r) => r.from_place || '—' },
    { key: 'to_place', label: 'To Place', render: (r) => r.to_place || '—' },
    { key: 'status', label: 'Status', render: (r) => r.status || '—' },
    { key: 'error_message', label: 'Exception', render: (r) => r.error_message || '' },
  ]

  const metaGrid = (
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
        <span>Total e-Way Bill Vouchers</span>
        <strong>{allVouchers.length}</strong>
      </div>
    </div>
  )

  if (isVouchersView) {
    return (
      <div className="native-gst-report">
        {metaGrid}
        <h3 className="st-subheading">
          {statusFilter ? `e-Way Bill — ${statusFilter}` : 'All e-Way Bill Vouchers'}
        </h3>
        <DataTable
          columns={detailColumns}
          rows={vouchers}
          onRowClick={(row) => openVoucher(navigate, row)}
          isRowClickable={(row) => Boolean(row.voucher_type && row.voucher_number)}
          emptyMessage="Tally returned no e-Way Bill vouchers for this status and period."
        />
      </div>
    )
  }

  const tableRows = [
    ...summaryRows.map((r) => ({
      cells: [r.particulars, r.voucher_count],
      open: goVouchers(r.particulars),
    })),
    ...(allVouchers.length > 0
      ? [{ cells: ['Total', allVouchers.length], open: goVouchers(''), total: true }]
      : []),
  ]

  return (
    <div className="native-gst-report">
      {metaGrid}
      <StatutoryTable head={['Particulars', 'Voucher Count']} rows={tableRows} />

      {allVouchers.length > 0 && (
        <>
          <h3 className="st-subheading" style={{ marginTop: 18 }}>
            e-Way Bill Voucher Details
          </h3>
          <DataTable
            columns={detailColumns}
            rows={allVouchers}
            onRowClick={(row) => openVoucher(navigate, row)}
            isRowClickable={(row) => Boolean(row.voucher_type && row.voucher_number)}
            emptyMessage="Tally returned no e-Way Bill vouchers for this period."
          />
        </>
      )}
    </div>
  )
}
