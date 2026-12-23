import { useSearchParams } from 'react-router'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import AsOnDateFilter from '../../components/common/AsOnDateFilter'
import { useCompanyFinancialYear } from '../trialBalance/useCompanyFinancialYear'
import { formatCurrencyExact, formatDate, formatQuantity, financialYearRange } from '../../utils/format'
import ExceptionReportTabs from './ExceptionReportTabs'

// Tally's Exception Reports > Negative Stock. Reads the existing
// /reports/negative-stock endpoint (inventory_books permission).
function NegativeStock() {
  const [searchParams, setSearchParams] = useSearchParams()
  const financialYear = useCompanyFinancialYear()

  const asOn = searchParams.get('as_on') || ''
  const toDate = asOn || financialYear.to || financialYearRange(0).to

  const { data: response, loading, error } = useFetch(
    toDate
      ? `/reports/exception-reports/negative-stock?to_date=${encodeURIComponent(toDate)}`
      : null,
  )

  function applyDate(value) {
    setSearchParams({ as_on: value }, { replace: true })
  }

  function resetDate() {
    setSearchParams({}, { replace: true })
  }

  const dateFilter = (
    <AsOnDateFilter
      asOn={asOn}
      onApply={applyDate}
      onReset={resetDate}
      idPrefix="negative-stock-on"
      showFyPresets
    />
  )

  const header = (
    <PageHeader
      title="Negative Stock"
      subtitle={toDate ? `List of negative stock items as on ${formatDate(toDate)}` : 'List of negative stock items'}
      backFallback="/reports"
    />
  )

  const tabs = <ExceptionReportTabs />

  if (!toDate || loading || (!response && !error)) {
    return <>{header}{tabs}{dateFilter}<Loader /></>
  }

  if (error) return <>{header}{tabs}{dateFilter}<ErrorMessage message={error} /></>

  if (!response?.success) {
    return <>{header}{tabs}{dateFilter}<ErrorMessage message={response?.error || response?.message || 'Unable to fetch Negative Stock.'} /></>
  }

  const rows = Array.isArray(response.report) ? response.report : []

  return (
    <>
      {header}
      {tabs}
      {dateFilter}

      <Card title={`List of Negative Stock Items (${rows.length})`}>
        <div className="data-table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Particulars</th>
                <th>Stock Group</th>
                <th className="is-numeric">Quantity</th>
                <th className="is-numeric">Rate</th>
                <th className="is-numeric">Value</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="empty-state">
                      <span>No negative stock items as on {formatDate(toDate)}.</span>
                    </div>
                  </td>
                </tr>
              ) : rows.map((row, index) => (
                <tr key={`${row.stock_item}-${index}`}>
                  <td>{row.stock_item}</td>
                  <td>{row.stock_group || ''}</td>
                  <td className="is-numeric">
                    {formatQuantity(row.closing_quantity)} {row.unit || ''}
                  </td>
                  <td className="is-numeric">
                    {row.closing_rate != null ? formatCurrencyExact(row.closing_rate) : ''}
                  </td>
                  <td className="is-numeric">
                    {row.closing_value != null ? formatCurrencyExact(row.closing_value) : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  )
}

export default NegativeStock
