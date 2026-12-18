import { useNavigate, useSearchParams } from 'react-router'
import { ArrowLeft } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import { formatDate } from '../../utils/format'
import './ratioAnalysis.css'

function isNumericColumn(label) {
  return /day/i.test(label || '')
}

// Prefer Tally's own cell text (e.g. "23.82 days"); only format a number
// ourselves when Tally supplied no text.
function formatDays(value, text) {
  if (text) return text
  if (value === null || value === undefined || value === '') return ''
  return `${Number(value).toFixed(2)} days`
}

/*
 * Tally's Group / Ledger Payment Performance screen, reached from the
 * Ratio Analysis "Recv. Turnover in days" row.
 *
 *  - No `ledger` in the URL: Tally's Group Payment Performance for
 *    Sundry Debtors, one row per debtor plus the group total.
 *  - `ledger` in the URL: Tally's Ledger Payment Performance for that
 *    debtor — the printed formula and the bill-wise ageing.
 *
 * The data comes straight from Tally's native reports, so the days
 * figure is the same one Tally's Ratio Analysis prints.
 */
function PaymentPerformance() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const group = searchParams.get('group') || 'Sundry Debtors'
  const ledger = searchParams.get('ledger') || ''
  const fromDate = searchParams.get('from_date') || ''
  const toDate = searchParams.get('to_date') || ''

  const query = new URLSearchParams({ group })
  if (ledger) query.set('ledger', ledger)
  if (fromDate) query.set('from_date', fromDate)
  if (toDate) query.set('to_date', toDate)

  const { data: response, loading, error } = useFetch(
    `/reports/ratio-analysis/payment-performance?${query.toString()}`,
    { timeoutMs: 60000 },
  )

  const ratioParams = new URLSearchParams()
  if (fromDate) ratioParams.set('from_date', fromDate)
  if (toDate) ratioParams.set('to_date', toDate)
  const ratioPath = `/reports/ratio-analysis${ratioParams.toString() ? `?${ratioParams}` : ''}`

  const groupParams = new URLSearchParams({ group })
  if (fromDate) groupParams.set('from_date', fromDate)
  if (toDate) groupParams.set('to_date', toDate)
  const groupPath = `/reports/ratio-analysis/payment-performance?${groupParams.toString()}`

  const data = response?.data || {}
  const rows = Array.isArray(data.rows) ? data.rows : []
  const bills = Array.isArray(data.bills) ? data.bills : []
  const groupColumns = Array.isArray(data.columns) ? data.columns : []
  const billColumns = Array.isArray(data.bill_columns) ? data.bill_columns : []
  const totalValues = [
    data.total_label,
    formatDays(data.total_days, data.total_days_text),
    formatDays(data.actual_total_days, data.actual_total_days_text),
  ]
  const isLedger = Boolean(ledger)

  function openLedger(row) {
    const params = new URLSearchParams({ group })
    params.set('ledger', row.ledger)
    if (fromDate) params.set('from_date', fromDate)
    if (toDate) params.set('to_date', toDate)
    navigate(`/reports/ratio-analysis/payment-performance?${params.toString()}`)
  }

  const period = fromDate && toDate
    ? `${formatDate(fromDate)} to ${formatDate(toDate)}`
    : undefined

  const subtitleParts = [isLedger ? ledger : group]
  if (isLedger) subtitleParts.push(group)
  if (period) subtitleParts.push(period)

  const header = (
    <PageHeader
      title={isLedger ? 'Ledger Payment Performance' : 'Group Payment Performance'}
      subtitle={subtitleParts.join(' · ')}
      backFallback={isLedger ? groupPath : ratioPath}
      actions={
        isLedger ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => navigate(groupPath)}
          >
            <ArrowLeft size={14} /> Group performance
          </button>
        ) : undefined
      }
    />
  )

  if (loading || (!response && !error)) {
    return <>{header}<Loader /></>
  }

  if (error) return <>{header}<ErrorMessage message={error} /></>

  if (!response?.success) {
    return (
      <>
        {header}
        <ErrorMessage
          message={response?.error || response?.message || 'Payment Performance could not be loaded.'}
        />
      </>
    )
  }

  if (isLedger) {
    return (
      <>
        {header}

        <Card title="Performance by Formula">
          {data.formula_title && (
            <p className="ra-formula-title">{data.formula_title}</p>
          )}
          <p className="ra-formula">
            {data.formula || (
              data.days !== null && data.days !== undefined
                ? formatDays(data.days)
                : ''
            )}
          </p>
        </Card>

        {billColumns.length > 0 && (
          <Card title="Bill-wise Performance">
            <div className="data-table-scroll">
              <table className="data-table ra-table">
                <thead>
                  <tr>
                    {billColumns.map((label) => (
                      <th
                        key={label}
                        className={isNumericColumn(label) ? 'is-numeric' : undefined}
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bills.map((bill, index) => (
                    <tr key={`${bill[billColumns[0]] || 'bill'}-${index}`}>
                      {billColumns.map((label) => (
                        <td
                          key={label}
                          className={isNumericColumn(label) ? 'is-numeric' : undefined}
                        >
                          {bill[label] || ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                {data.average_label && (
                  <tfoot>
                    <tr>
                      <td>{data.average_label}</td>
                      {billColumns.slice(1).map((label, index) => (
                        <td
                          key={label}
                          className={isNumericColumn(label) ? 'is-numeric' : undefined}
                        >
                          {(data.average_values || [])[index] || ''}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </Card>
        )}
      </>
    )
  }

  return (
    <>
      {header}

      <Card title="Payment Performance">
        <p className="table-hint">Click a debtor to open its Ledger Payment Performance.</p>

        {groupColumns.length > 0 && (
          <div className="data-table-scroll">
            <table className="data-table ra-table">
              <thead>
                <tr>
                  {groupColumns.map((label, index) => (
                    <th
                      key={label}
                      className={index === 0 ? undefined : 'is-numeric'}
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const values = [
                    row.ledger,
                    formatDays(row.days, row.days_text),
                    formatDays(row.actual_days, row.actual_days_text),
                  ]

                  return (
                    <tr
                      key={row.ledger}
                      className="data-table-row--clickable"
                      onClick={() => openLedger(row)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          openLedger(row)
                        }
                      }}
                      tabIndex={0}
                    >
                      {groupColumns.map((label, index) => (
                        <td
                          key={label}
                          className={index === 0 ? undefined : 'is-numeric ra-value'}
                        >
                          {values[index] || ''}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  {groupColumns.map((label, index) => (
                    <td
                      key={label}
                      className={index === 0 ? undefined : 'is-numeric ra-value'}
                    >
                      {totalValues[index] || ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}

export default PaymentPerformance
