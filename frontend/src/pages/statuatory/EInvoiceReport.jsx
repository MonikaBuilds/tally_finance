import DataTable from '../../components/common/DataTable'
import Card from '../../components/common/Card'
import { formatDate } from '../../utils/format'
import { buildStatutoryUrl } from './gstUtils'

const RESOLUTION_FIELDS = [
  ['name', 'Particulars'],
  ['voucher_count', 'Voucher Count'],
  ['address', 'Address'],
  ['email', 'E-Mail'],
  ['state', 'State'],
  ['registration_type', 'Registration Type'],
  ['assessee_other_territory', 'Assessee of Other Territory'],
  ['gstin', 'GSTIN/UIN'],
]

function raw(row, key) {
  return row?.[key] ?? ''
}

function isoDate(value) {
  const match = String(value || '').match(/^(\d{4})(\d{2})(\d{2})$/)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : value
}

function formatTallyAmount(value) {
  const rawAmount = String(value ?? '').trim()
  if (!rawAmount) return ''

  const match = rawAmount.replaceAll(',', '').match(/^(-?)(\d+)(?:\.(\d+))?$/)
  if (!match) return rawAmount

  const negative = match[1] === '-'
  const whole = match[2]
  const fraction = match[3] ?? '00'
  const grouped = whole.length <= 3
    ? whole
    : `${whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${whole.slice(-3)}`
  return `${negative ? '(-)' : ''}${grouped}.${fraction}`
}

function invoiceAmount(row) {
  if (row?.INVOICEAMOUNT !== undefined && row?.INVOICEAMOUNT !== null && row.INVOICEAMOUNT !== '') {
    return row.INVOICEAMOUNT
  }

  // Older running API processes may still return only Tally's signed
  // party-ledger AMOUNT. Convert that live value to the invoice-side sign;
  // the backend provides INVOICEAMOUNT directly after it reloads.
  const tallyAmount = String(row?.AMOUNT ?? '').trim().replaceAll(',', '')
  if (!tallyAmount) return ''
  const isTallyNegative = tallyAmount.startsWith('-') || tallyAmount.startsWith('(-)')
  const magnitude = tallyAmount.replace(/^\(-\)/, '').replace(/^-/, '')
  return `${isTallyNegative ? '' : '-'}${magnitude}`
}

function voucherUrl(row) {
  const params = new URLSearchParams({
    voucher_type: row.voucher_type || '',
    voucher_number: row.voucher_number || '',
    ledger_name: row.party || '',
  })
  if (row.date) params.set('date', isoDate(row.date))
  return `/reports/voucher?${params.toString()}`
}

export default function EInvoiceReport({ data, pathname, from, to, navigate }) {
  const vouchers = data?.vouchers || []
  const company = data?.company || {}
  const uncertain = vouchers.filter((voucher) =>
    String(voucher.ISOUTWARDSUPPLY || '').toLowerCase() === 'yes' && (
      String(voucher.VCHGSTSTATUSISUNCERTAIN || '').toLowerCase() === 'yes' ||
      Boolean(voucher.ExchErrorMsg || voucher.exceptions?.length || voucher.ExchErrorCode)
    )
  )
  const rowPath = (row) => voucherUrl(row)
  const goUncertain = () =>
    navigate(buildStatutoryUrl('/reports/statutory/gst/e-invoice/uncertain', { from, to }))
  const goResolution = () =>
    navigate(buildStatutoryUrl('/reports/statutory/gst/e-invoice/uncertain/transactions', { from, to }))
  const goRegistrationResolution = () =>
    navigate(buildStatutoryUrl('/reports/statutory/gst/e-invoice/uncertain/company-registration', { from, to }))

  const view = pathname.endsWith('/uncertain/company-registration')
    ? 'registration-resolution'
    : pathname.endsWith('/uncertain/transactions')
      ? 'resolution'
      : pathname.endsWith('/uncertain')
        ? 'uncertain'
        : 'summary'
  const columns = [
    ['date', 'Date'],
    ['party', 'Particulars'],
    ['voucher_type', 'Vch Type'],
    ['voucher_number', 'Vch No.'],
    ['INVOICEAMOUNT', 'Invoice Amount'],
    ['VCHGSTSTATUSISUNCERTAIN', 'Tally Uncertain Status'],
    ['exception_count', 'No. of Exceptions'],
    ['ExchErrorMsg', 'Exception'],
  ].map(([key, label]) => ({
    key,
    label,
    render: (row) => key === 'exception_count'
      ? String(row.exceptions?.length || (row.VCHGSTSTATUSISUNCERTAIN?.toLowerCase() === 'yes' || row.ExchErrorMsg || row.ExchErrorCode ? 1 : 0))
      : key === 'INVOICEAMOUNT'
        ? formatTallyAmount(invoiceAmount(row))
      : key === 'date'
        ? formatDate(isoDate(row.date))
      : key === 'ExchErrorMsg'
        ? (row.ExchErrorMsg || row.VCHGSTSTATUSISUNCERTAIN?.toLowerCase() === 'yes')
          ? <button type="button" className="st-inline-link" onClick={(event) => { event.stopPropagation(); goRegistrationResolution() }}>{row.ExchErrorMsg || 'GST Registration Details'}</button>
          : ''
        : raw(row, key),
  }))
  const resolutionRows = uncertain.map((row) => ({ ...row, _href: rowPath(row) }))
  const registrationRows = (company.registrations || []).map((row) => ({
    ...row,
    voucher_count: uncertain.length,
  }))

  return (
    <div className="native-gst-report">
      <Card>
        <div className="st-meta-grid">
          <div className="st-meta-item">
            <span>GST Registration</span>
            <strong>{company.gstin || 'Not specified by Tally'}</strong>
          </div>
        </div>
      </Card>
      {view === 'summary' && (
        <Card>
          <button type="button" className="st-link-row" onClick={goUncertain}>
            <span>Uncertain Transactions (Corrections needed)</span>
            <strong>{uncertain.length}</strong>
          </button>
        </Card>
      )}
      {view === 'uncertain' && (
        <Card>
          <button type="button" className="st-link-row" onClick={goResolution}>
            <span>Transactions with Incomplete/Mismatch in Information</span>
            <strong>{uncertain.length}</strong>
          </button>
          {uncertain.length > 0 && (
            <div className="st-einvoice-hierarchy">
              <div className="st-einvoice-category">Outward Supplies</div>
              <div className="st-einvoice-category st-einvoice-category--nested">
                Invalid or Missing Information
              </div>
              <button
                type="button"
                className="st-einvoice-reason"
                onClick={goRegistrationResolution}
              >
                <span>GST Registration Details of the Company are invalid or not specified</span>
                <strong>{uncertain.length}</strong>
              </button>
            </div>
          )}
        </Card>
      )}
      {view === 'resolution' && (
        <Card>
          <h2>Transactions with Incomplete/Mismatch in Information</h2>
        </Card>
      )}
      {view === 'resolution' && (
        <Card>
          <DataTable
            columns={columns}
            rows={resolutionRows}
            onRowClick={(row) => navigate(row._href)}
            isRowClickable={(row) => Boolean(row.guid)}
            emptyMessage="Tally returned no matching e-Invoice vouchers."
          />
        </Card>
      )}
      {view === 'registration-resolution' && (
        <>
          <Card>
            <p><strong>Details of:</strong> GST Registration Details of the Company are invalid or not specified</p>
          </Card>
          <Card>
            <DataTable
              columns={RESOLUTION_FIELDS.map(([key, label]) => ({
                key,
                label,
                render: (row) => raw(row, key),
              }))}
              rows={registrationRows}
              emptyMessage="Tally returned no GST registration detail rows."
            />
          </Card>
        </>
      )}
    </div>
  )
}
