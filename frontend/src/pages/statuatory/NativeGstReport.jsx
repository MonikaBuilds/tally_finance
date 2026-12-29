import { useSearchParams } from 'react-router'
import { useFetch } from '../../hooks/useFetch'
import './nativeGst.css'
import ErrorMessage from '../../components/common/ErrorMessage'
import Loader from '../../components/common/Loader'

export const NATIVE_GST_REPORTS = {
  track: { title: 'Track GST Return Activities', apiKey: 'track' },
  'eway-bill': { title: 'e-Way Bill', apiKey: 'eway-bill' },
  'gstr1-reconciliation': { title: 'GSTR-1 Reconciliation', apiKey: 'gstr1-reconciliation' },
  'gstr2a-reconciliation': { title: 'GSTR-2A Reconciliation', apiKey: 'gstr2a-reconciliation' },
  'gstr2b-reconciliation': { title: 'GSTR-2B Reconciliation', apiKey: 'gstr2b-reconciliation' },
  'challan-reconciliation': { title: 'Challan Reconciliation', apiKey: 'challan-reconciliation' },
  ims: { title: 'Invoice Management System (IMS)', apiKey: 'ims' },
  utilities: { title: 'GST Utilities', apiKey: 'gst-utilities' },
  other: { title: 'Other GST Reports', apiKey: 'other-gst-reports' },
}

const AMOUNTS = ['Taxable Amount', 'IGST', 'CGST', 'SGST/UTGST', 'Cess', 'Tax Amount']
const RETURN_COLS = ['Particulars', 'Voucher Count', ...AMOUNTS, 'Invoice Amount', 'Status']
const PARTY_COLS = ['Particulars', 'Party Name', 'Voucher Count', ...AMOUNTS]
const CHALLAN_COLS = ['Date', 'Particulars', 'Vch Type', 'Vch No.', 'Type of Tax Payment', 'Period From', 'Period To',
  'Type of Payment', 'Mode of Payment', 'Bank Name', 'CPIN', 'CIN', 'BRN/UTR', 'Instrument Number',
  'Instrument Date', 'Payment Date', 'Amount']
const STATUS = ['Reconciled', 'Unreconciled', 'Uncertain Transactions (Corrections needed)']

// Section names follow TallyPrime's screen layout. All values come from Tally.
const leaf = (label) => ({ label })
const LAYOUTS = {
  'eway-bill': { columns: ['Particulars', 'Voucher Count'] },
  'challan-reconciliation': { columns: CHALLAN_COLS },
  'gstr1-reconciliation': { columns: RETURN_COLS, status: true, sections: [
    'B2B Invoices - 4A, 4B, 4C, 6B, 6C', 'B2C (Large) Invoices - 5A, 5B', 'Exports Invoices - 6A',
    'Credit or Debit Notes (Registered) - 9B', 'Credit or Debit Notes (Unregistered) - 9B',
    'Amended B2B Invoices - 9A', 'Amended B2C (Large) Invoices - 9A', 'Amended Exports Invoices - 9A'].map(leaf) },
  'gstr2a-reconciliation': { columns: RETURN_COLS, status: true, sections: [
    'B2B Invoices', 'Amendments to B2B Invoices', 'Credit/Debit Notes', 'Amendments to Credit/Debit Notes',
    'ISD Credits', 'Import of Goods from overseas on Bill of Entry',
    'Import of Goods from SEZ Units/Developers on Bill of Entry'].map(leaf) },
  'gstr2b-reconciliation': { columns: RETURN_COLS, status: true, sections: [
    { label: 'All other ITC from Registered Persons (Excluding Reverse Charge)',
      sections: ['B2B Invoices', 'B2B Debit Notes', 'Amended B2B Invoices', 'Amended B2B Debit Notes'].map(leaf) }] },
}

const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '')
const matches = (cell, label) => [label, label.split(' - ')[0]].some((l) => norm(l) === norm(cell))
const isHeader = (cells) => ['particulars', 'date', 'from', ''].includes(norm(cells[0]))
const allLabels = (sections = []) => sections.flatMap((s) => [s.label, ...allLabels(s.sections)])

// Picks (never adds up) the rows Tally lists beneath the chosen section.
function rowsUnder(rows, path, labels) {
  let at = -1
  for (const node of path) {
    at = rows.findIndex((r, i) => i > at && matches(r[0], node.label))
    if (at < 0) return []
  }
  const rest = rows.slice(at + 1)
  const end = rest.findIndex((r) => norm(r[0]).startsWith('total') || labels.some((l) => matches(r[0], l)))
  return end < 0 ? rest : rest.slice(0, end)
}

function Table({ columns, rows, onOpen, empty = 'Tally returned no rows for this page and period.' }) {
  return (
    <div className="ngst-scroll">
      <table className="ngst-table">
        <thead><tr>{columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>
          {rows.map((cells, r) => (
            <tr key={r}>
              {columns.map((_, i) => (
                <td key={i}>
                  {i === 0 && onOpen?.(cells[0])
                    ? <button type="button" onClick={onOpen(cells[0])}>{cells[0]}</button>
                    : cells[i] || ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && empty && <p className="empty-state">{empty}</p>}
    </div>
  )
}

const generic = (rows) => Array.from({ length: Math.max(1, ...rows.map((r) => r.length)) },
  (_, i) => `Tally column ${i + 1}`)

export default function NativeGstReport({ report, query }) {
  const [params, setParams] = useSearchParams()
  const layout = LAYOUTS[report?.apiKey]

  const path = []
  let level = layout?.sections
  for (const name of params.getAll('section')) {
    const node = level?.find((s) => s.label === name)
    if (!node) break
    path.push(node)
    level = node.sections
  }
  const current = path[path.length - 1]
  const detail = Boolean(current && !current.sections)

  const { data, loading, error } = useFetch(
    report ? `/reports/gst/native/${report.apiKey}?${query}&v=2${detail ? '&explode=true' : ''}` : null
  )

  const go = (names) => () => {
    const next = new URLSearchParams(params)
    next.delete('section')
    names.forEach((n) => next.append('section', n))
    setParams(next)
  }

  if (loading) return <Loader />
  // Tally refuses some report names: show the page layout, clearly marked as having no values.
  const unavailable = Boolean(layout) && String(error || '').includes('Could not find Report')
  if (error && !unavailable) return <ErrorMessage message={error} />
  const empty = unavailable ? '' : undefined
  const rows = data?.rows || []
  const names = path.map((p) => p.label)

  let body
  if (!layout) {
    body = <Table columns={generic(rows)} rows={rows} />
  } else if (detail) {
    const found = rowsUnder(rows, path, allLabels(layout.sections))
    const columns = [PARTY_COLS, RETURN_COLS].find((c) => found.every((r) => r.length === c.length))
    body = <Table columns={columns || generic(found)} rows={found} empty={empty} />
  } else {
    const labels = (level || []).map((s) => s.label)
    let shown = current ? rowsUnder(rows, path, allLabels(layout.sections)) : rows.filter((r) => !isHeader(r))
    const status = layout.status && !current
      ? STATUS.map((s) => [s, shown.find((r) => matches(r[0], s))?.slice(1).filter(Boolean)[0]])
      : null
    if (status) shown = shown.filter((r) => !STATUS.some((s) => matches(r[0], s)))
    if (labels.length) {
      const listed = labels.map((l) => [l, ...(shown.find((r) => matches(r[0], l))?.slice(1) || [])])
      const extra = shown.filter((r) => !labels.some((l) => matches(r[0], l)))
      shown = [...listed, ...extra]
    }
    const fits = shown.every((r) => r.length <= layout.columns.length)
    const open = (cell) => (labels.includes(cell) ? go([...names, cell]) : null)
    body = (
      <>
        {status && <Table columns={['Particulars', 'Voucher Count']} rows={status} />}
        {status && <h4>Return View (Comparison of Books &amp; Portal Values)</h4>}
        <Table columns={fits ? layout.columns : generic(shown)} rows={shown} onOpen={open} empty={empty} />
      </>
    )
  }

  return (
    <section className="card native-gst-report">
      <div className="ngst-head">
        {data?.gstin && <span>GST Registration: <strong>{data.gstin}</strong></span>}
        <span>{data?.from_date || params.get('from')} to {data?.to_date || params.get('to')}</span>
      </div>
      {data?.tally_to_date && data.tally_to_date !== data.to_date && (
        <p role="alert">Tally reported a different period: {data.tally_from_date} to {data.tally_to_date}.</p>
      )}
      {unavailable && (
        <p role="alert">
          Values not available: Tally does not provide this report to the app. Blank does not mean zero,
          so check the figures in TallyPrime.
        </p>
      )}
      {current && (
        <div className="ngst-head">
          <button type="button" className="btn btn-sm btn-secondary" onClick={go(names.slice(0, -1))}>Back</button>
          <span>Details of: <strong>{names.join(' › ')}</strong></span>
        </div>
      )}
      {body}
    </section>
  )
}
