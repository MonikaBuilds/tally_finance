import StatutoryTable from './StatutoryTable'
import { buildStatutoryUrl } from './gstUtils'

export default function TrackGstActivitiesReport({ data, companyFy, from, to, navigate }) {
  const company = data?.company || {}
  const gstin = company.gstin || companyFy?.gstin || 'Not available'
  const reportsToDisplay = company.reports_to_display || 'All Returns'
  const periods = data?.periods || []

  const head = [
    'Particulars',
    'Corrections Needed',
    'Pending for Upload',
    'Exceptions in Reconciliation',
    'Pending to Be Filed',
  ]

  const rows = periods.flatMap((period) => [
    {
      key: `period-${period.month}`,
      cells: [period.label, '', '', '', ''],
      section: true,
    },
    ...(period.returns || []).map((ret) => ({
      key: `${period.month}-${ret.key}`,
      cells: [
        `  ${ret.label}`,
        ret.corrections_needed || '',
        ret.pending_for_upload || '',
        ret.exceptions_in_reconciliation || '',
        ret.pending_to_be_filed || '',
      ],
      open: ret.route
        ? () =>
            navigate(
              buildStatutoryUrl(ret.route, {
                from: ret.from_date || from,
                to: ret.to_date || to,
              })
            )
        : undefined,
    })),
  ])

  return (
    <div className="native-gst-report">
      <div className="st-meta-grid">
        <div className="st-meta-item">
          <span>GST Registration</span>
          <strong>{gstin}</strong>
        </div>
        <div className="st-meta-item">
          <span>Reports to Display</span>
          <strong>{reportsToDisplay}</strong>
        </div>
      </div>

      <StatutoryTable head={head} rows={rows} />
    </div>
  )
}
