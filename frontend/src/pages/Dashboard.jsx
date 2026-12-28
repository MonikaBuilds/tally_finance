import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  ClipboardList,
  FileSpreadsheet,
  HandCoins,
  IndianRupee,
  Landmark,
  Loader2,
  RefreshCw,
  Scale,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'

import { downloadFile } from '../api/client'
import { hasPermission, readCurrentUser } from '../utils/permissions'
import { useFetch } from '../hooks/useFetch'
import { useCompanyFinancialYear } from './trialBalance/useCompanyFinancialYear'
import {
  clearDashboardFilter,
  getInitialDashboardFilter,
  getPresetDateRange,
  hasSavedCompanyFilter,
  reportPathWithPeriod,
  saveDashboardFilter,
} from '../utils/dashboardDateFilter'
import {
  getStoredSelectedCompany,
  normalizeCompanyName,
} from '../utils/companySelection'
import DashboardToolbar from '../components/dashboard/DashboardToolbar'
import KpiCard from '../components/dashboard/KpiCard'
import Panel from '../components/dashboard/Panel'
import IncomeExpenseChart from '../components/dashboard/IncomeExpenseChart'
import BreakdownList from '../components/dashboard/BreakdownList'
import OutstandingTable from '../components/dashboard/OutstandingTable'
import ReceivablePayableDonut from '../components/dashboard/ReceivablePayableDonut'
import CashBankList from '../components/dashboard/CashBankList'
import AgeingBar from '../components/dashboard/AgeingBar'
import PeriodNotice from '../components/dashboard/PeriodNotice'
import useAutoHide from '../hooks/useAutoHide'
import ExportButtons from '../components/common/ExportButtons'
import CompareWithControl from '../components/common/CompareWithControl'
import {
  ChangePctBadge,
  VarianceBadge,
} from '../components/common/ComparisonCells'
import { formatComparisonNumber } from '../utils/comparisonFormat'
import { SensitiveFigure } from '../components/dashboard/SensitiveValue'
import { formatAmount, formatDay, describeUnverifiedMonths, isNumber } from '../components/dashboard/format'
import '../components/dashboard/dashboard.css'
import '../components/dashboard/dashboard-theme.css'

// A full financial year means one Tally P&L request per month, and
// Tally answers one request at a time.
const SUMMARY_TIMEOUT_MS = 60000

const REPORT_NAMES = {
  profit_loss: 'Profit & Loss',
  profit_loss_totals: 'Profit & Loss totals',
  groups: 'Cash and bank groups',
  ledgers: 'Ledger balances',
  receivables: 'Bills receivable',
  payables: 'Bills payable',
}

// Net profit and net loss come from Tally as two figures; exactly one
// of them is non-zero, so they share a single card.
function netResult(data) {
  if (isNumber(data.net_loss) && data.net_loss > 0) {
    return { label: 'Net Loss', key: 'net_loss', value: data.net_loss, tone: 'negative', icon: AlertTriangle }
  }

  if (isNumber(data.net_profit)) {
    return { label: 'Net Profit', key: 'net_profit', value: data.net_profit, tone: 'positive', icon: TrendingUp }
  }

  return { label: 'Net Profit / Loss', key: 'net_profit', value: null, tone: 'neutral', icon: TrendingUp }
}

// "FY 2024-25" for a whole Indian financial year, otherwise the dates.
function periodLabel(from, to) {
  const fy = /^(\d{4})-04-01$/.exec(from || '')
  if (fy && to === `${Number(fy[1]) + 1}-03-31`) {
    return `FY ${fy[1]}-${String(Number(fy[1]) + 1).slice(-2)}`
  }
  return `${formatDay(from)} – ${formatDay(to)}`
}

// "▲ 12% vs FY 2024-25". goodWhenUp picks the colour: true for sales,
// null where a rise is neither good nor bad (purchases).
function percentChange(current, previous, label, goodWhenUp) {
  if (!isNumber(current) || !isNumber(previous)) return null
  if (previous === 0) {
    return { text: current === 0 ? `No change vs ${label}` : `Nil in ${label}`, tone: 'flat' }
  }

  const change = ((current - previous) / Math.abs(previous)) * 100
  const size = Math.abs(change)
  const text = `${change > 0 ? '▲' : change < 0 ? '▼' : ''} ${size < 10 ? size.toFixed(1) : Math.round(size)}% vs ${label}`.trim()

  if (goodWhenUp === null || change === 0) return { text, tone: 'flat' }
  return { text, tone: (change > 0) === goodWhenUp ? 'up' : 'down' }
}

function netAmount(figures) {
  if (!isNumber(figures.net_profit) && !isNumber(figures.net_loss)) return null
  return (figures.net_profit || 0) - (figures.net_loss || 0)
}

function netChange(data, previous, label) {
  const current = netAmount(data)
  const before = netAmount(previous)
  if (current === null || before === null) return null

  return {
    text: `${before < 0 ? 'Loss' : 'Profit'} of ${formatAmount(Math.abs(before))} in ${label}`,
    tone: current > before ? 'up' : current < before ? 'down' : 'flat',
  }
}

const STATUS_KEY = 'tfi.dashboard.tally_status'

function readTallyStatus() {
  try {
    return sessionStorage.getItem(STATUS_KEY)
  } catch {
    return null
  }
}

function outstandingEmpty(data, key, { loading, offline, noun }) {
  const bills = data[`top_${key}`]

  if (loading && bills === undefined) return 'loading'
  if (Array.isArray(bills)) return bills.length ? null : `No pending ${noun} in Tally.`
  if (offline) return 'Tally could not be reached.'

  const context = data.report_contexts?.[key]
  if (context?.to_date && !context.matches_selected_as_of) {
    return `Tally returned ${noun} as on ${formatDay(context.to_date)}, not the selected date.`
  }

  return data.metric_sources?.[key]?.message || `Tally did not return ${noun}.`
}

function Dashboard() {
  const financialYear = useCompanyFinancialYear()
  const [activeCompany, setActiveCompany] = useState(() => getStoredSelectedCompany())
  const [filter, setFilter] = useState(getInitialDashboardFilter)
  const privacy = useAutoHide()

  const savedForCompany = hasSavedCompanyFilter(activeCompany)
  const filterReady = Boolean(savedForCompany || financialYear.ready)
  const effectiveFilter =
    !savedForCompany && financialYear.ready && financialYear.from && financialYear.to
      ? {
          fromDate: financialYear.from,
          toDate: financialYear.to,
          selectedPreset: 'fy',
        }
      : filter

  // Align initial dashboard date range with the company's active financial year in Tally.
  // While `/tally/companies` resolves on a fresh switch, `filterReady` holds off
  // the summary request so Tally is never queried with the wrong calendar year first.
  useEffect(() => {
    if (financialYear.ready && financialYear.from && financialYear.to && !savedForCompany) {
      const companyFilter = {
        fromDate: financialYear.from,
        toDate: financialYear.to,
        selectedPreset: 'fy',
      }
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFilter(companyFilter)
      saveDashboardFilter(companyFilter, activeCompany)
    }
  }, [activeCompany, savedForCompany, financialYear.ready, financialYear.from, financialYear.to])

  // Set only by the Refresh button, and cleared when the period
  // changes: the backend then re-reads Tally instead of reusing
  // answers from the last minute.
  const [refreshedAt, setRefreshedAt] = useState(0)

  // A new timestamp on every click makes the URL unique for the browser
  // cache, while refresh=1 is the flag the backend understands.
  const period = `from_date=${effectiveFilter.fromDate}&to_date=${effectiveFilter.toDate}` +
    (refreshedAt ? `&refresh=1&_=${refreshedAt}` : '')

  // Headline figures come back in a few round trips; the monthly chart
  // needs one Tally request per month, so it loads on its own.
  const { data: response, loading: summaryWaiting, error } = useFetch(
    filterReady ? `/dashboard/summary?${period}` : null,
    { timeoutMs: SUMMARY_TIMEOUT_MS },
  )
  const loading = summaryWaiting || !filterReady
  // Tally answers one request at a time, so the chart is only asked
  // for once the headline figures are in; otherwise its per-month
  // requests would queue ahead of them.
  const summaryReady = Boolean(filterReady && (response || error))
  const { data: monthly, loading: monthlyWaiting } = useFetch(
    summaryReady ? `/dashboard/monthly?${period}` : null,
    { timeoutMs: SUMMARY_TIMEOUT_MS },
  )
  const monthlyLoading = monthlyWaiting || (!summaryReady && !error)
  const { data: status, error: statusError } = useFetch('/tally/status', { timeoutMs: 10000 })



  // Keep the last figures on screen (dimmed) while a new period loads,
  // instead of blanking the whole page on every change.
  const [lastData, setLastData] = useState(null)
  const [visualTab, setVisualTab] = useState('ratio')
  const [detailTab, setDetailTab] = useState('receivables')
  const [salesCompareWith, setSalesCompareWith] = useState('')
  const [salesBudgetName, setSalesBudgetName] = useState('')
  const [salesExporting, setSalesExporting] = useState(false)
  const [salesExportError, setSalesExportError] = useState(null)
  if (response?.data && response.data !== lastData) {
    setLastData(response.data)
  }

  // Clear cached previous-company figures and date filter when switching companies.
  useEffect(() => {
    function handleCompanyChanged(event) {
      const nextCompany =
        normalizeCompanyName(event?.detail?.company) ?? getStoredSelectedCompany()
      setActiveCompany(nextCompany)
      setLastData(null)
      setRefreshedAt(0)
      setSalesCompareWith('')
      setSalesBudgetName('')
      setSalesExportError(null)
      clearDashboardFilter()
    }
    window.addEventListener('tfi:company-changed', handleCompanyChanged)
    return () => window.removeEventListener('tfi:company-changed', handleCompanyChanged)
  }, [])

  const salesComparePath =
    summaryReady && salesCompareWith
      ? `/dashboard/sales-purchases/compare?${period}&compare_with=${encodeURIComponent(salesCompareWith)}`
        + (salesCompareWith === 'budget' && salesBudgetName
          ? `&budget_name=${encodeURIComponent(salesBudgetName)}`
          : '')
      : null

  const {
    data: salesCompareRes,
    loading: salesCompareLoading,
    error: salesCompareError,
  } = useFetch(salesComparePath, { timeoutMs: SUMMARY_TIMEOUT_MS })

  const canExport = hasPermission(readCurrentUser(), 'export')

  async function handleSalesCompareExport() {
    if (!salesCompareWith) return
    if (privacy.hidden && !window.confirm('This export contains all figures. Continue?')) {
      return
    }
    setSalesExporting(true)
    setSalesExportError(null)
    try {
      const qs = new URLSearchParams({
        from_date: effectiveFilter.fromDate,
        to_date: effectiveFilter.toDate,
        compare_with: salesCompareWith,
        ...(salesCompareWith === 'budget' && salesBudgetName ? { budget_name: salesBudgetName } : {}),
      }).toString()
      await downloadFile(
        `/dashboard/sales-purchases/compare/export/xlsx?${qs}`,
        `sales_vs_purchases_${salesCompareWith}.xlsx`,
      )
    } catch (err) {
      setSalesExportError(err.message)
    } finally {
      setSalesExporting(false)
    }
  }

  const offline = Boolean(error)
  const data = response?.data || lastData || {}
  const hasDashboardData = Boolean(response?.data || lastData)
  const usingBackendStaleCache = Boolean(
    response?.is_stale || response?.source === 'stale_cache'
  )
  const stale = Boolean(
    usingBackendStaleCache ||
    (offline && hasDashboardData) ||
    (loading && lastData)
  )
  const sources = data.metric_sources || {}
  // Partial visibility: blocks the signed-in user may not see arrive as
  // null + a `restricted` flag (never the value itself).
  const restricted = data.restricted || {}
  const hasRestricted = Object.keys(restricted).length > 0

  // The last known connection state shows at once on return visits,
  // instead of "Checking Tally…" every time.
  const [knownStatus] = useState(readTallyStatus)
  const freshStatus = status?.connected
    ? 'connected'
    : (status || statusError ? 'offline' : null)
  useEffect(() => {
    if (!freshStatus) return
    try {
      sessionStorage.setItem(STATUS_KEY, freshStatus)
    } catch {
      // Storage unavailable; the pill just starts at "Checking".
    }
  }, [freshStatus])
  const tallyStatus = freshStatus || knownStatus || 'checking'

  // Preset date ranges (7d, 1m, 3m, fy) always compute relative to today's date
  // so clicking "7 days" selects the present 7 days (e.g. 19 Oct to 26 Oct).
  function changeFilter(next) {
    const nextFilter = typeof next === 'string' ? getPresetDateRange(next) : next
    setFilter(nextFilter)
    saveDashboardFilter(nextFilter, activeCompany)
    setRefreshedAt(0)
  }

  const refresh = () => setRefreshedAt(Date.now())

  // A KPI opens the report that produced it for the SAME period the
  // dashboard is showing, so a custom range never lands on a report that
  // silently falls back to the company's financial year.
  const reportPath = (base) => reportPathWithPeriod(base, effectiveFilter)

  const net = netResult(data)

  const kpi = (props) => {
    const key = props.sourceKey
    return (
      <KpiCard
        loading={loading}
        offline={offline}
        source={sources[props.sourceKey]}
        restricted={Boolean(restricted[props.sourceKey])}
        privacy={{
          hidden: privacy.hidden,
          revealed: privacy.isRevealed(key),
        }}
        {...props}
      />
    )
  }

  // The previous period only feeds the comparison lines; failing to
  // read it is not worth a warning.
  const failedReports = Object.keys(data.report_errors || {})
    .filter((key) => !key.startsWith('previous_'))
    .map((key) => REPORT_NAMES[key] || key)

  const previous = data.comparison?.period_verified ? data.comparison : null
  const previousLabel = previous && periodLabel(previous.from_date, previous.to_date)
  const delta = (key, goodWhenUp) =>
    previous && percentChange(data[key], previous[key], previousLabel, goodWhenUp)

  const receivablesEmpty = outstandingEmpty(data, 'receivables', { loading, offline, noun: 'receivables' })
  const payablesEmpty = outstandingEmpty(data, 'payables', { loading, offline, noun: 'payables' })

  const accounts = data.cash_bank_accounts
  const series = monthly?.data?.income_vs_expense || []

  // Decorative trend input for the KPI cards. Every sparkline is optional:
  // Sparkline renders nothing unless it receives at least two numbers.
  const seriesSpark = (key) => (
    series.length ? series.map((point) => point[key]) : undefined
  )
  const netSpark = series.length
    ? series.map((point) => (
      isNumber(point.income) || isNumber(point.expense)
        ? (isNumber(point.income) ? Number(point.income) : 0)
          - (isNumber(point.expense) ? Number(point.expense) : 0)
        : null
    ))
    : undefined
  const ageingSpark = (key) => (
    Array.isArray(data[key]) ? data[key].map((bucket) => Number(bucket.amount)) : undefined
  )

  const monthlyRestricted = monthly?.data?.restricted || {}
  const hasSeries = series.some((point) => isNumber(point.income) || isNumber(point.expense))
  const unverifiedMonths = series.filter((point) => point.status === 'unverified').length
  const unverifiedNames = describeUnverifiedMonths(series)

  // Tally Prime only honours a period whose end date is the 1st, 2nd or
  // 31st of a month; anything else is silently replaced by the company's
  // whole book period. A month ending on the 30th or 28th therefore cannot
  // be read on its own, and plotting Tally's substitute would label a
  // multi-month figure as a single month.
  const unverifiedReason =
    'Tally Prime only reports a period ending on the 1st, 2nd or 31st, ' +
    `so ${unverifiedNames || 'these months'} could not be read on its own. ` +
    'They are left blank rather than plotted with another period\'s dates.'

  const emptyText = (hasData, message) => {
    if (hasData) return null
    if (loading) return 'loading'
    return offline ? 'Tally could not be reached.' : message
  }

  return (
    <div className="db db--modern">
      <div className={`db-progress${loading ? ' is-active' : ''}`} aria-hidden="true" />

      <DashboardToolbar
        companyName={data.company_name || activeCompany}
        tallyStatus={tallyStatus}
        filter={effectiveFilter}
        onFilterChange={changeFilter}
        onRefresh={refresh}
        loading={loading}
        fetchedAt={data.fetched_at}
        hideDetails={privacy.hidden}
        onHideDetailsChange={privacy.setHidden}
        actions={(
          <ExportButtons
            basePath="/dashboard/export"
            filenameBase="dashboard"
            params={{ from_date: effectiveFilter.fromDate, to_date: effectiveFilter.toDate }}
            disabled={loading}
            confirmMessage={
              privacy.hidden
                ? 'This export contains all figures. Continue?'
                : undefined
            }
          />
        )}
      />

      {hasRestricted && (
        <div className="db-restricted-note" role="status">
          <span>Some financial details are restricted for your account.</span>
        </div>
      )}

      {usingBackendStaleCache && !offline && (
        <div className="db-alert" role="status">
          <AlertCircle size={16} aria-hidden="true" />
          <span>Tally is unavailable. Showing saved dashboard figures.</span>
          <button type="button" onClick={refresh}>
            <RefreshCw size={14} aria-hidden="true" /> Try again
          </button>
        </div>
      )}

      {offline && (
        <div className="db-alert db-alert--error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>
            <strong>{hasDashboardData ? 'Showing saved figures.' : 'Dashboard could not load.'}</strong> {error}
          </span>
          <button type="button" onClick={refresh}>
            <RefreshCw size={14} aria-hidden="true" /> Try again
          </button>
        </div>
      )}

      {!offline && !loading && filterReady && (
        <PeriodNotice data={data} filter={effectiveFilter} onFilterChange={changeFilter} />
      )}

      {!offline && failedReports.length > 0 && (
        <div className="db-alert" role="status">
          <AlertCircle size={16} aria-hidden="true" />
          <span>
            Tally did not return: {failedReports.join(', ')}. Figures that depend on
            {failedReports.length === 1 ? ' it' : ' them'} are shown as unavailable.
          </span>
          <button type="button" onClick={refresh} disabled={loading}>
            <RefreshCw size={14} aria-hidden="true" /> Retry
          </button>
        </div>
      )}

      <div className={`db-content${stale ? ' is-stale' : ''}`} aria-busy={loading}>
        <section aria-labelledby="db-overview-heading">
          <div className="db-overview-bar">
            <h2 id="db-overview-heading" className="db-section-title">
              Overview
            </h2>

            <div className="db-tax-inline" aria-label="Statutory and tax summary">
              <Link
                to={
                  effectiveFilter.toDate
                    ? `/reports/tax-center?tab=gst&as_on=${effectiveFilter.toDate}`
                    : '/reports/tax-center?tab=gst'
                }
                className="db-tax-item"
                title="Open GST Summary (Output GST vs Input ITC)"
              >
                <span
                  className={`db-tax-dot ${Number(data.gst_payable) > 0 ? 'is-pending' : 'is-zero'}`}
                  aria-hidden="true"
                />
                <span className="db-tax-name">GST</span>
                <strong className="db-tax-val">
                  {restricted.gst_payable ? 'Restricted' : (
                    <SensitiveFigure
                      value={formatAmount(data.gst_payable)}
                      masked={privacy.hidden}
                      revealed={privacy.isRevealed('gst_payable')}
                    />
                  )}
                </strong>
              </Link>

              <Link
                to={
                  effectiveFilter.toDate
                    ? `/reports/tax-center?tab=tds&as_on=${effectiveFilter.toDate}`
                    : '/reports/tax-center?tab=tds'
                }
                className="db-tax-item"
                title="Open TDS Summary (TDS ledgers & payable)"
              >
                <span
                  className={`db-tax-dot ${Number(data.tds_payable) > 0 ? 'is-pending' : 'is-zero'}`}
                  aria-hidden="true"
                />
                <span className="db-tax-name">TDS</span>
                <strong className="db-tax-val">
                  {restricted.tds_payable ? 'Restricted' : (
                    <SensitiveFigure
                      value={formatAmount(data.tds_payable)}
                      masked={privacy.hidden}
                      revealed={privacy.isRevealed('tds_payable')}
                    />
                  )}
                </strong>
              </Link>
            </div>
          </div>

          <div className="db-kpi-grid db-kpi-grid--5">
            {kpi({
              label: 'Sales & Income', icon: IndianRupee, tone: 'sales', sourceKey: 'total_sales',
              value: data.total_sales, display: formatAmount(data.total_sales),
              hint: 'Sales Accounts', to: reportPath('/reports/profit-loss'),
              delta: delta('total_sales', true),
              spark: seriesSpark('income'),
            })}
            {kpi({
              label: 'Purchases', icon: ShoppingCart, tone: 'purchases', sourceKey: 'total_purchases',
              value: data.total_purchases, display: formatAmount(data.total_purchases),
              hint: 'Purchase Accounts', to: reportPath('/reports/profit-loss'),
              delta: delta('total_purchases', null),
              spark: seriesSpark('expense'),
            })}
            {kpi({
              label: 'Receivables', icon: HandCoins, tone: 'receivables', sourceKey: 'receivables',
              value: data.receivables, display: formatAmount(data.receivables),
              hint: data.report_contexts?.receivables?.to_date && !data.report_contexts?.receivables?.matches_selected_as_of
                ? `As on ${formatDay(data.report_contexts.receivables.to_date)}`
                : 'Pending bills receivable',
              to: '/reports/receivables',
              spark: ageingSpark('receivables_ageing'),
            })}
            {kpi({
              label: 'Payables', icon: ClipboardList, tone: 'payables', sourceKey: 'payables',
              value: data.payables, display: formatAmount(data.payables),
              hint: data.report_contexts?.payables?.to_date && !data.report_contexts?.payables?.matches_selected_as_of
                ? `As on ${formatDay(data.report_contexts.payables.to_date)}`
                : 'Pending bills payable',
              to: '/reports/payables',
              spark: ageingSpark('payables_ageing'),
            })}
            {kpi({
              label: net.label, icon: net.icon, tone: net.tone, sourceKey: net.key,
              value: net.value, display: formatAmount(net.value),
              hint: 'As computed by Tally', to: reportPath('/reports/profit-loss'),
              delta: previous && netChange(data, previous, previousLabel),
              spark: netSpark,
            })}
          </div>
        </section>

        <div className="db-grid db-grid--trend">
          <Panel
            title="Sales vs Purchases"
            icon={BarChart3}
            restricted={Boolean(monthlyRestricted.income_vs_expense)}
            to="/reports/profit-loss"
            loading={salesCompareWith ? salesCompareLoading : monthlyLoading}
            action={
              !monthlyRestricted.income_vs_expense && (
                <div className="db-panel-compare-actions">
                  <CompareWithControl
                    id="db-sales-compare-with"
                    compact
                    value={salesCompareWith}
                    onChange={(mode) => {
                      setSalesCompareWith(mode)
                      setSalesExportError(null)
                      if (mode !== 'budget') setSalesBudgetName('')
                    }}
                    budgetName={salesBudgetName}
                    onBudgetChange={setSalesBudgetName}
                  />
                  {salesCompareWith && canExport && (
                    <button
                      type="button"
                      className="btn btn--outline db-compare-export-btn"
                      onClick={handleSalesCompareExport}
                      disabled={salesExporting || salesCompareLoading}
                      title="Export Sales vs Purchases comparison to Excel"
                    >
                      {salesExporting ? <Loader2 size={14} className="spin" /> : <FileSpreadsheet size={14} />}
                      <span>Excel</span>
                    </button>
                  )}
                </div>
              )
            }
            empty={
              salesCompareWith
                ? (salesCompareLoading
                  ? 'loading'
                  : salesCompareError
                    ? salesCompareError
                    : null)
                : (hasSeries ? null
                  : monthlyLoading ? 'loading'
                    : offline ? 'Tally could not be reached.'
                      : unverifiedMonths === series.length && series.length
                        ? `No month of this period could be read. ${unverifiedReason}`
                        : 'No sales or purchases in Tally for this period.')
            }
          >
            {salesCompareWith && salesCompareRes?.comparison ? (
              <div className="db-compare-wrap">
                {salesExportError && (
                  <p className="export-error">{salesExportError}</p>
                )}
                <p className="db-compare-subtitle">
                  <strong>{salesCompareRes.comparison.compare_label}:</strong>{' '}
                  {salesCompareRes.comparison.current_period_label} vs{' '}
                  {salesCompareRes.comparison.previous_period_label}
                </p>

                <div className="data-table-scroll">
                  <table className="data-table db-compare-table">
                    <thead>
                      <tr>
                        <th>Category</th>
                        <th className="is-numeric">
                          <span className="cmp-col-head">
                            <span>Current Period</span>
                            <small>{salesCompareRes.comparison.current_period_label}</small>
                          </span>
                        </th>
                        <th className="is-numeric">
                          <span className="cmp-col-head">
                            <span>Previous Period</span>
                            <small>{salesCompareRes.comparison.previous_period_label}</small>
                          </span>
                        </th>
                        <th className="is-numeric">Variance (₹)</th>
                        <th className="is-numeric">Change (%)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(salesCompareRes.comparison.summary_rows || []).map((row) => (
                        <tr key={row.key}>
                          <td><strong>{row.particulars}</strong></td>
                          <td className="is-numeric">
                            <strong>
                              <SensitiveFigure
                                value={formatComparisonNumber(row.current, { currency: true })}
                                masked={privacy.hidden}
                                revealed={privacy.isRevealed('sales_chart')}
                              />
                            </strong>
                          </td>
                          <td className="is-numeric">
                            <SensitiveFigure
                              value={formatComparisonNumber(row.previous, { currency: true })}
                              masked={privacy.hidden}
                              revealed={privacy.isRevealed('sales_chart')}
                            />
                          </td>
                          <td className="is-numeric">
                            {privacy.hidden && !privacy.isRevealed('sales_chart') ? (
                              <SensitiveFigure value="••••" masked revealed={false} />
                            ) : (
                              <VarianceBadge variance={row.variance} direction={row.direction} currency />
                            )}
                          </td>
                          <td className="is-numeric">
                            {privacy.hidden && !privacy.isRevealed('sales_chart') ? (
                              <SensitiveFigure value="••%" masked revealed={false} />
                            ) : (
                              <ChangePctBadge changePct={row.change_pct} variance={row.variance} direction={row.direction} />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {(salesCompareRes.comparison.monthly_rows || []).length > 0 && (
                  <details className="db-compare-monthly-details">
                    <summary>Monthly breakdown ({salesCompareRes.comparison.monthly_rows.length} periods)</summary>
                    <div className="data-table-scroll">
                      <table className="data-table db-compare-table db-compare-table--compact">
                        <thead>
                          <tr>
                            <th>Period</th>
                            <th className="is-numeric">Sales Cur.</th>
                            <th className="is-numeric">Sales Prev.</th>
                            <th className="is-numeric">Sales Var. (₹)</th>
                            <th className="is-numeric">Sales %</th>
                            <th className="is-numeric">Purch. Cur.</th>
                            <th className="is-numeric">Purch. Prev.</th>
                            <th className="is-numeric">Purch. Var. (₹)</th>
                            <th className="is-numeric">Purch. %</th>
                          </tr>
                        </thead>
                        <tbody>
                          {salesCompareRes.comparison.monthly_rows.map((mRow) => (
                            <tr key={mRow.label}>
                              <td>{mRow.label}</td>
                              <td className="is-numeric">
                                <SensitiveFigure
                                  value={formatComparisonNumber(mRow.sales?.current, { currency: true })}
                                  masked={privacy.hidden}
                                  revealed={privacy.isRevealed('sales_chart')}
                                />
                              </td>
                              <td className="is-numeric">
                                <SensitiveFigure
                                  value={formatComparisonNumber(mRow.sales?.previous, { currency: true })}
                                  masked={privacy.hidden}
                                  revealed={privacy.isRevealed('sales_chart')}
                                />
                              </td>
                              <td className="is-numeric">
                                <VarianceBadge variance={mRow.sales?.variance} direction={mRow.sales?.direction} currency />
                              </td>
                              <td className="is-numeric">
                                <ChangePctBadge changePct={mRow.sales?.change_pct} variance={mRow.sales?.variance} direction={mRow.sales?.direction} />
                              </td>
                              <td className="is-numeric">
                                <SensitiveFigure
                                  value={formatComparisonNumber(mRow.purchases?.current, { currency: true })}
                                  masked={privacy.hidden}
                                  revealed={privacy.isRevealed('sales_chart')}
                                />
                              </td>
                              <td className="is-numeric">
                                <SensitiveFigure
                                  value={formatComparisonNumber(mRow.purchases?.previous, { currency: true })}
                                  masked={privacy.hidden}
                                  revealed={privacy.isRevealed('sales_chart')}
                                />
                              </td>
                              <td className="is-numeric">
                                <VarianceBadge variance={mRow.purchases?.variance} direction={mRow.purchases?.direction} currency />
                              </td>
                              <td className="is-numeric">
                                <ChangePctBadge changePct={mRow.purchases?.change_pct} variance={mRow.purchases?.variance} direction={mRow.purchases?.direction} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>
                )}
              </div>
            ) : (
              <IncomeExpenseChart
                points={series}
                hidden={privacy.hidden}
                revealed={privacy.isRevealed('sales_chart')}
              />
            )}
          </Panel>

          <Panel
            title="Cash & Bank"
            icon={Landmark}
            restricted={Boolean(restricted.cash_bank_accounts)}
            to="/reports/balance-sheet"
            loading={loading}
            empty={emptyText(
              Array.isArray(accounts) && accounts.length > 0,
              Array.isArray(accounts) ? 'No cash or bank ledgers in Tally.' : sources.cash_in_hand?.message,
            )}
          >
            <CashBankList
              accounts={accounts || []}
              hidden={privacy.hidden}
              revealed={privacy.isRevealed('cash_bank')}
            />
          </Panel>
        </div>

        <div className="db-grid db-grid--details">
          <Panel
            title={
              visualTab === 'ratio'
                ? 'Receivables vs Payables'
                : visualTab === 'receivables'
                  ? 'Receivables Ageing'
                  : 'Payables Ageing'
            }
            icon={Scale}
            restricted={
              visualTab === 'ratio'
                ? Boolean(restricted.receivables || restricted.payables)
                : visualTab === 'receivables'
                  ? Boolean(restricted.receivables)
                  : Boolean(restricted.payables)
            }
            to={visualTab === 'payables' ? '/reports/payables' : '/reports/receivables'}
            linkLabel="View report"
            loading={loading}
            empty={
              visualTab === 'ratio'
                ? (isNumber(data.receivables) || isNumber(data.payables)
                  ? null
                  : loading ? 'loading'
                    : offline ? 'Tally could not be reached.'
                      : 'No receivables or payables in Tally.')
                : visualTab === 'receivables'
                  ? receivablesEmpty
                  : payablesEmpty
            }
          >
            <div className="db-visual-tabs" role="tablist" aria-label="Receivables and payables views">
              <button
                type="button"
                role="tab"
                aria-selected={visualTab === 'ratio'}
                className={`db-visual-tab${visualTab === 'ratio' ? ' is-active' : ''}`}
                onClick={() => setVisualTab('ratio')}
              >
                Ratio
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={visualTab === 'receivables'}
                className={`db-visual-tab${visualTab === 'receivables' ? ' is-active' : ''}`}
                onClick={() => setVisualTab('receivables')}
              >
                Receivables Ageing
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={visualTab === 'payables'}
                className={`db-visual-tab${visualTab === 'payables' ? ' is-active' : ''}`}
                onClick={() => setVisualTab('payables')}
              >
                Payables Ageing
              </button>
            </div>

            {visualTab === 'ratio' && (
              <ReceivablePayableDonut
                receivables={data.receivables}
                payables={data.payables}
                hidden={privacy.hidden}
                revealed={privacy.isRevealed('receivables') || privacy.isRevealed('payables')}
              />
            )}
            {visualTab === 'receivables' && (
              <AgeingBar
                buckets={data.receivables_ageing}
                label="Receivables"
                hidden={privacy.hidden}
                revealed={privacy.isRevealed('receivables')}
              />
            )}
            {visualTab === 'payables' && (
              <AgeingBar
                buckets={data.payables_ageing}
                label="Payables"
                hidden={privacy.hidden}
                revealed={privacy.isRevealed('payables')}
              />
            )}
          </Panel>

          <Panel
            title={
              detailTab === 'receivables'
                ? 'Top Receivables'
                : detailTab === 'payables'
                  ? 'Top Payables'
                  : 'Income & Expenses'
            }
            icon={detailTab === 'breakdown' ? TrendingUp : detailTab === 'payables' ? ClipboardList : HandCoins}
            restricted={
              detailTab === 'receivables'
                ? Boolean(restricted.receivables)
                : detailTab === 'payables'
                  ? Boolean(restricted.payables)
                  : Boolean(restricted.sales_breakdown && restricted.expense_breakdown)
            }
            to={
              detailTab === 'receivables'
                ? '/reports/receivables'
                : detailTab === 'payables'
                  ? '/reports/payables'
                  : '/reports/profit-loss'
            }
            linkLabel="View all"
            loading={loading}
            empty={
              detailTab === 'receivables'
                ? receivablesEmpty
                : detailTab === 'payables'
                  ? payablesEmpty
                  : emptyText(
                    Boolean(data.sales_breakdown?.length || data.expense_breakdown?.length),
                    'No income or expense lines in Tally for this period.',
                  )
            }
          >
            <div className="db-visual-tabs" role="tablist" aria-label="Details views">
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === 'receivables'}
                className={`db-visual-tab${detailTab === 'receivables' ? ' is-active' : ''}`}
                onClick={() => setDetailTab('receivables')}
              >
                Top Receivables
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === 'payables'}
                className={`db-visual-tab${detailTab === 'payables' ? ' is-active' : ''}`}
                onClick={() => setDetailTab('payables')}
              >
                Top Payables
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === 'breakdown'}
                className={`db-visual-tab${detailTab === 'breakdown' ? ' is-active' : ''}`}
                onClick={() => setDetailTab('breakdown')}
              >
                Income &amp; Expenses
              </button>
            </div>

            {detailTab === 'receivables' && (
              <OutstandingTable
                bills={data.top_receivables || []}
                partyLabel="Customer"
                hidden={privacy.hidden}
                revealed={privacy.isRevealed('receivables')}
              />
            )}
            {detailTab === 'payables' && (
              <OutstandingTable
                bills={data.top_payables || []}
                partyLabel="Supplier"
                hidden={privacy.hidden}
                revealed={privacy.isRevealed('payables')}
              />
            )}
            {detailTab === 'breakdown' && (
              <div className="db-breakdown-split">
                <div className="db-breakdown-col">
                  <h4 className="db-breakdown-heading">
                    <TrendingUp size={14} aria-hidden="true" /> Income
                  </h4>
                  <BreakdownList
                    items={data.sales_breakdown}
                    tone="sales"
                    totalLabel="Sales and other income"
                    hidden={privacy.hidden}
                    revealed={privacy.isRevealed('sales_breakdown')}
                  />
                </div>
                <div className="db-breakdown-col">
                  <h4 className="db-breakdown-heading">
                    <TrendingDown size={14} aria-hidden="true" /> Expenses
                  </h4>
                  <BreakdownList
                    items={data.expense_breakdown}
                    tone="purchases"
                    totalLabel="Direct and indirect expenses"
                    hidden={privacy.hidden}
                    revealed={privacy.isRevealed('expense_breakdown')}
                  />
                </div>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}

export default Dashboard
