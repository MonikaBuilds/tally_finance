import { useSearchParams } from 'react-router'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import StatCard from '../../components/common/StatCard'
import BillsOutstandingTable from '../../components/common/BillsOutstandingTable'
import AsOnDateFilter from '../../components/common/AsOnDateFilter'
import { useCompanyFinancialYear } from '../trialBalance/useCompanyFinancialYear'
import { formatDate, financialYearRange } from '../../utils/format'
import ExceptionReportTabs from './ExceptionReportTabs'

// Overdue Bills Receivable / Payable. Uses the existing /reports/receivables
// and /reports/payables endpoints and keeps only the bills past their due date.
function OverdueBills({ type }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const financialYear = useCompanyFinancialYear()

  const isReceivable = type === 'receivables'
  const title = isReceivable ? 'Overdue Receivables' : 'Overdue Payables'
  const label = isReceivable ? 'Overdue Bills Receivable' : 'Overdue Bills Payable'

  const asOn = searchParams.get('as_on') || ''
  const toDate = asOn || financialYear.to || financialYearRange(0).to

  const { data: response, loading, error } = useFetch(
    toDate
      ? `/reports/exception-reports/overdue-bills?bill_type=${encodeURIComponent(type)}&as_on=${encodeURIComponent(toDate)}`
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
      idPrefix={`overdue-${type}`}
      showFyPresets
    />
  )

  const header = (
    <PageHeader
      title={title}
      subtitle={toDate ? `${label} as on ${formatDate(toDate)}` : label}
      backFallback="/reports"
    />
  )

  const tabs = <ExceptionReportTabs />

  if (!toDate || loading || (!response && !error)) {
    return <>{header}{tabs}{dateFilter}<Loader /></>
  }

  if (error) return <>{header}{tabs}{dateFilter}<ErrorMessage message={error} /></>

  if (!response?.success) {
    return <>{header}{tabs}{dateFilter}<ErrorMessage message={response?.error || response?.message || 'Unable to fetch bills.'} /></>
  }

  const bills = Array.isArray(response.data?.bills) ? response.data.bills : []
  const overdue = bills.filter((bill) => Number(bill.overdue_days) > 0)
  const total = overdue.reduce((sum, bill) => sum + (Number(bill.outstanding_amount) || 0), 0)

  return (
    <>
      {header}
      {tabs}
      {dateFilter}

      <div className="stat-grid">
        <StatCard
          label={`Total ${isReceivable ? 'Overdue Receivable' : 'Overdue Payable'}`}
          value={total}
          tone="warning"
          icon={isReceivable ? ArrowDownLeft : ArrowUpRight}
        />
      </div>

      <Card title={`${label} (${overdue.length})`}>
        <BillsOutstandingTable bills={overdue} />
      </Card>
    </>
  )
}

export default OverdueBills
