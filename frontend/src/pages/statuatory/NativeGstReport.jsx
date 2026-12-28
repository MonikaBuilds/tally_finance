import { useMemo } from 'react'
import { useFetch } from '../../hooks/useFetch'
import DataTable from '../../components/common/DataTable'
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

export default function NativeGstReport({ report, query }) {
  const { data, loading, error } = useFetch(
    report ? `/reports/gst/native/${report.apiKey}?${query}` : null
  )
  const rows = data?.rows || []
  const columns = useMemo(() => {
    const width = Math.max(0, ...rows.map((row) => row.length))
    return Array.from({ length: width }, (_, index) => ({
      key: `tally-column-${index}`,
      label: index === 0 ? 'Tally report' : `Tally column ${index + 1}`,
      render: (row) => row.cells[index] || '',
    }))
  }, [rows])

  if (loading) return <Loader />
  if (error) return <ErrorMessage message={error} />
  return (
    <section className="card native-gst-report">
      <div className="native-gst-report__source">Values shown are exported from the selected TallyPrime report.</div>
      <DataTable
        columns={columns}
        rows={rows.map((cells, index) => ({ cells, index }))}
        emptyMessage="Tally returned no rows for this report and period."
      />
    </section>
  )
}
