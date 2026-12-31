import { useEffect, useMemo } from 'react'
import { useFetch } from '../../hooks/useFetch'
import DataTable from '../../components/common/DataTable'
import ErrorMessage from '../../components/common/ErrorMessage'
import Loader from '../../components/common/Loader'

export const NATIVE_GST_REPORTS = {
  utilities: { title: 'GST Utilities', apiKey: 'gst-utilities' },
  other: { title: 'Other GST Reports', apiKey: 'other-gst-reports' },
}

export default function NativeGstReport({ report, query, onPeriodResolved }) {
  const { data, loading, error } = useFetch(
    report ? `/reports/gst/native/${report.apiKey}?${query}&v=3` : null
  )

  useEffect(() => {
    if (data?.from_date && data?.to_date && onPeriodResolved) {
      onPeriodResolved({ from: data.from_date, to: data.to_date })
    }
  }, [data?.from_date, data?.to_date, onPeriodResolved])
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
  if (data?.records) {
    const keys = [...new Set(data.records.flatMap((record) => Object.keys(record)))]
    return (
      <section className="card native-gst-report">
        <div className="native-gst-report__source">Voucher details as saved in TallyPrime.</div>
        <DataTable
          columns={keys.map((key) => ({ key, label: key, render: (row) => row[key] || '' }))}
          rows={data.records.map((record, index) => ({ ...record, index }))}
          emptyMessage="Tally returned no vouchers with these details for this period."
        />
      </section>
    )
  }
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
