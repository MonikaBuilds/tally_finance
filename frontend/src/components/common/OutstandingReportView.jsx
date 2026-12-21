import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  FileText,
  ShieldAlert,
} from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import { formatCurrencyExact, formatDate } from '../../utils/format'
import { getStoredSelectedCompany } from '../../utils/companySelection'
import {
  buildPartyStatementData,
  buildPartySummaryMap,
  computeAgeingSummary,
} from '../../utils/outstandingUtils'
import PageHeader from '../layout/PageHeader'
import Loader from './Loader'
import ErrorMessage from './ErrorMessage'
import Card from './Card'
import StatCard from './StatCard'
import BillsOutstandingTable from './BillsOutstandingTable'
import ExportButtons from './ExportButtons'
import AsOnDateFilter from './AsOnDateFilter'
import PartyStatementModal from './PartyStatementModal'

function OutstandingReportView({ kind }) {
  const isReceivable = kind === 'receivable'
  const endpoint = isReceivable ? 'receivables' : 'payables'
  const title = isReceivable ? 'Receivables' : 'Payables'
  const totalLabel = isReceivable ? 'Total Receivable' : 'Total Payable'
  const cardTitle = isReceivable ? 'Bills Receivable' : 'Bills Payable'
  const totalField = isReceivable ? 'total_receivable' : 'total_payable'

  const [searchParams, setSearchParams] = useSearchParams()
  const [partyFilter, setPartyFilter] = useState('')
  const [breachedOnly, setBreachedOnly] = useState(false)
  const [statementParty, setStatementParty] = useState('')
  const [selectedStatementParty, setSelectedStatementParty] = useState('')

  const asOn = searchParams.get('as_on') || ''
  const path = asOn
    ? `/reports/${endpoint}?as_on=${encodeURIComponent(asOn)}`
    : `/reports/${endpoint}`

  const { data: response, loading, error } = useFetch(path)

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
      idPrefix={`${endpoint}-on`}
      showFyPresets
    />
  )

  const header = (
    <PageHeader
      title={title}
      subtitle={asOn ? `As on ${formatDate(asOn)}` : undefined}
      actions={
        <ExportButtons
          basePath={`/reports/${endpoint}/export`}
          filenameBase={endpoint}
          params={asOn ? { as_on: asOn } : {}}
        />
      }
    />
  )

  const data = response?.data || {}
  const bills = useMemo(() => (Array.isArray(data.bills) ? data.bills : []), [data.bills])
  const partySummaryMap = useMemo(
    () => buildPartySummaryMap(bills, data.party_summaries),
    [bills, data.party_summaries]
  )
  const partyList = useMemo(
    () =>
      Array.from(partySummaryMap.values()).sort((a, b) =>
        a.party.localeCompare(b.party)
      ),
    [partySummaryMap]
  )
  const ageingSummary = useMemo(() => computeAgeingSummary(bills), [bills])

  if (loading) return <>{header}{dateFilter}<Loader /></>
  if (error) return <>{header}{dateFilter}<ErrorMessage message={error} /></>
  if (!response?.success) {
    return (
      <>
        {header}
        {dateFilter}
        <ErrorMessage message={response?.error || response?.message} />
      </>
    )
  }

  const totalAmount = data[totalField] ?? 0
  const overdueAmount = bills
    .filter((b) => (Number(b.overdue_days) || 0) > 0)
    .reduce((sum, b) => sum + (Number(b.outstanding_amount) || 0), 0)
  const over90Bucket = ageingSummary.byKey.over_90 || { amount: 0, count: 0 }
  const creditAlerts = Array.isArray(data.credit_limit_alerts)
    ? data.credit_limit_alerts
    : Array.from(partySummaryMap.values()).filter((p) => p.credit_limit_exceeded)

  const activeStatementParty = statementParty || selectedStatementParty
  const statementData = statementParty
    ? buildPartyStatementData({
        party: statementParty,
        bills,
        partySummary: partySummaryMap.get(statementParty.trim().toLowerCase()) || null,
        reportType: kind,
        asOn,
      })
    : null

  return (
    <>
      {header}
      {dateFilter}

      <div className="stat-grid">
        <StatCard
          label={totalLabel}
          value={totalAmount}
          tone={isReceivable ? 'info' : 'warning'}
          icon={isReceivable ? ArrowDownLeft : ArrowUpRight}
        />
        <StatCard
          label="Total Overdue"
          value={overdueAmount}
          tone={overdueAmount > 0 ? 'warning' : 'positive'}
          icon={Clock}
        />
        <StatCard
          label={`90+ Days Overdue (${over90Bucket.count})`}
          value={over90Bucket.amount}
          tone={over90Bucket.amount > 0 ? 'negative' : 'positive'}
          icon={AlertTriangle}
        />
        <StatCard
          label="Credit Limit Alerts"
          value={creditAlerts.length}
          format="number"
          tone={creditAlerts.length > 0 ? 'negative' : 'default'}
          icon={ShieldAlert}
        />
      </div>

      {creditAlerts.length > 0 && (
        <Card title={`Credit Limit Breaches (${creditAlerts.length})`}>
          <div className="credit-alerts-list">
            {creditAlerts.map((alert) => (
              <div key={alert.party} className="credit-alert-row">
                <div className="credit-alert-main">
                  <span className="credit-alert-title">
                    <AlertTriangle size={15} aria-hidden="true" />
                    <strong>{alert.party}</strong>
                  </span>
                  <div className="credit-alert-metrics">
                    <span>
                      Credit Limit: <strong>{formatCurrencyExact(alert.credit_limit)}</strong>
                    </span>
                    <span>
                      Current Outstanding:{' '}
                      <strong>{formatCurrencyExact(alert.current_outstanding)}</strong>
                    </span>
                    <span className="is-danger-text">
                      Exceeded by:{' '}
                      <strong>{formatCurrencyExact(alert.exceeded_amount)}</strong>
                    </span>
                  </div>
                </div>
                <div className="credit-alert-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      setPartyFilter((prev) =>
                        prev.toLowerCase() === alert.party.toLowerCase() ? '' : alert.party
                      )
                    }
                  >
                    {partyFilter.toLowerCase() === alert.party.toLowerCase()
                      ? 'Show All'
                      : 'View Bills'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--outline btn-sm"
                    onClick={() => setStatementParty(alert.party)}
                  >
                    <FileText size={13} />
                    <span>Statement</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {data.credit_limits_available &&
        creditAlerts.length === 0 &&
        (data.credit_limits_configured_count ?? 0) === 0 &&
        bills.length > 0 && (
          <div className="credit-limit-info-note" role="status">
            No credit limits are configured in Tally for these party ledgers. Set a Credit Limit
            in TallyPrime Ledger Master to enable breach tracking.
          </div>
        )}

      <Card
        title={cardTitle}
        actions={
          partyList.length > 0 && (
            <div className="party-statement-picker">
              <select
                aria-label="Select party for follow-up statement"
                className="bills-select"
                value={activeStatementParty}
                onChange={(e) => setSelectedStatementParty(e.target.value)}
              >
                <option value="">Select party for statement…</option>
                {partyList.map((item) => (
                  <option key={item.party} value={item.party}>
                    {item.party}
                    {item.credit_limit_exceeded ? ' (Over Credit Limit)' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn--outline btn-sm"
                disabled={!activeStatementParty}
                onClick={() => setStatementParty(activeStatementParty)}
              >
                <FileText size={14} />
                <span>Party Statement</span>
              </button>
            </div>
          )
        }
      >
        <BillsOutstandingTable
          bills={bills}
          reportType={kind}
          asOn={asOn}
          partySummaries={data.party_summaries}
          partyFilter={partyFilter}
          onClearPartyFilter={() => setPartyFilter('')}
          breachedOnly={breachedOnly}
          onToggleBreachedOnly={() => setBreachedOnly((prev) => !prev)}
          onOpenStatement={(party) => setStatementParty(party)}
        />
      </Card>

      {statementData && (
        <PartyStatementModal
          statement={statementData}
          companyName={getStoredSelectedCompany() || ''}
          onClose={() => setStatementParty('')}
        />
      )}
    </>
  )
}

export default OutstandingReportView
