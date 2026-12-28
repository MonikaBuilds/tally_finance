import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AlertCircle } from 'lucide-react'
import { useFetch } from '../hooks/useFetch'
import PageHeader from '../components/layout/PageHeader'
import Loader from '../components/common/Loader'
import ErrorMessage from '../components/common/ErrorMessage'
import Card from '../components/common/Card'
import DataTable from '../components/common/DataTable'
import ExportButtons from '../components/common/ExportButtons'
import CompareWithControl from '../components/common/CompareWithControl'
import {
  ChangePctBadge,
  VarianceBadge,
} from '../components/common/ComparisonCells'
import { buildComparisonColumns } from '../utils/comparisonColumns'
import { formatComparisonNumber } from '../utils/comparisonFormat'
import { formatCurrencyExact, formatDate } from '../utils/format'
import { useCompanyFinancialYear } from './trialBalance/useCompanyFinancialYear'
import FinancialYearPresets from '../components/common/FinancialYearPresets'
import { buildQuery, tbPath } from './trialBalance/tbRouting'

// Tally lets you double-click almost any line on the P&L to drill into
// where it came from. We reproduce that exactly:
//  - Opening Stock -> Opening Stock Summary (item-wise: quantity, rate
//    and value of the stock the period opens with)
//  - Closing Stock -> Stock Summary (item-wise, with both opening and
//    closing quantity/value columns)
//  - Direct Expenses, Indirect Expenses, Sales Accounts, Purchase
//    Accounts (and any other group line) -> Group Summary for that
//    group, which itself keeps drilling: another sub-group (e.g. Office
//    Exp under Indirect Expenses) re-enters Group Summary, a ledger
//    (e.g. Office Rent Exp) goes to that ledger's Monthly Summary
//  - Gross Profit c/o / Gross Profit b/f / Nett Loss / Net Profit are
//    computed totals, not accounts - nothing to drill into
function stripPrefix(name) {
  return (name || '').replace(/^(add:|less:)\s*/i, '').trim()
}

function normalizeParticular(name) {
  return stripPrefix(name).toLowerCase()
}

function drillDownPathFor(name, dates) {
  if (!name) return null

  const normalized = normalizeParticular(name)

  // The Trial Balance's Opening Stock Summary page is Tally's own Opening
  // Stock Summary screen; reuse it, with this P&L's period.
  if (normalized === 'opening stock') {
    return tbPath('/opening-stock', dates)
  }

  if (normalized === 'closing stock') {
    return `/reports/closing-stock${buildQuery(dates)}`
  }

  if (/gross (profit|loss)|nett? (profit|loss)/i.test(normalized)) {
    return null
  }

  // Tally's P&L labels lines "Add: Purchase Accounts" / "Less: ..." but
  // the actual ledger/group name in Tally is just "Purchase Accounts" -
  // querying Group Summary with the "Add: " prefix still attached
  // returns nothing, which is why this used to show "No records found."
  // The selected From/To dates ride along so the Group Summary (and the
  // ledgers below it) show the same period as this Profit & Loss.
  return `/reports/group-summary${buildQuery({ group: stripPrefix(name), ...dates })}`
}

function buildColumns() {
  return [
    {
      key: 'name',
      label: 'Particulars',
      render: (row) => {
        // Show the account name without Tally's "Add:" / "Less:"
        // operator words (drill-down already queries the bare name).
        const displayName = stripPrefix(row.name)
        const label = row.is_group ? <strong>{displayName}</strong> : displayName

        return label
      },
    },
    {
      key: 'amount',
      label: 'Amount',
      align: 'right',
      render: (row) => (row.is_group ? <strong>{formatCurrencyExact(row.amount)}</strong> : formatCurrencyExact(row.amount)),
    },
  ]
}

// The backend (parse_profit_loss) never emits a container's own summary
// row into left/right - container entries are consumed structurally and
// skipped (see the `is_container` handling in financial.py). So every
// row that reaches this page, group or leaf, appears exactly once and
// must be counted exactly once. Filtering to is_group-only rows drops
// leaf lines (Opening Stock, Direct Expenses, Sales Accounts, Purchase
// Accounts, ...) from the footer total - that's the bug that produced
// the wrong total on screen.
//
// NOTE: this is now only a fallback - the backend sends total_left /
// total_right directly (the true Tally bottom-line total, which
// excludes the trading-section rows already folded into Gross Profit
// c/o). This function is kept in case those fields are ever missing.
function sumGroupAmounts(rows) {
  return (rows || [])
    .reduce((total, row) => total + (Number(row.amount) || 0), 0)
}

/*
 * Profit & Loss.
 *
 * The selected From Date / To Date live in the page URL
 * (?from_date=...&to_date=...), the same way the Balance Sheet and
 * Trial Balance do:
 *  - they are sent to the backend, which passes them to Tally as the
 *    report period (SVFROMDATE / SVTODATE);
 *  - the Excel/PDF export uses the same period;
 *  - every drill-down link carries them.
 * With no dates in the URL the company's own financial year (from
 * Tally's company data) is used. Every figure comes from Tally.
 */
function ProfitLoss() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const financialYear = useCompanyFinancialYear()

  // Edits made in the date inputs but not applied yet.
  const [draft, setDraft] = useState({ from: null, to: null })
  const [dateError, setDateError] = useState(null)

  const urlFrom = searchParams.get('from_date') || ''
  const urlTo = searchParams.get('to_date') || ''
  const compareWith = searchParams.get('compare_with') || ''
  const budgetName = searchParams.get('budget_name') || ''
  const hasUrlDates = Boolean(urlFrom || urlTo)

  const fromDate = urlFrom || financialYear.from
  const toDate = urlTo || financialYear.to

  const inputFrom = draft.from ?? fromDate
  const inputTo = draft.to ?? toDate

  const datesReady = hasUrlDates || financialYear.ready

  const dates = { from_date: fromDate, to_date: toDate }
  const isComparing = Boolean(compareWith)

  const queryParams = isComparing
    ? {
        ...dates,
        compare_with: compareWith,
        ...(compareWith === 'budget' && budgetName ? { budget_name: budgetName } : {}),
      }
    : dates

  const path = datesReady
    ? `${isComparing ? '/reports/profit-loss/compare' : '/reports/profit-loss'}${buildQuery(queryParams)}`
    : null

  const { data: response, loading, error } = useFetch(path)

  function updateSearch(nextDates, nextCompare = compareWith, nextBudget = budgetName) {
    const next = { ...nextDates }
    if (nextCompare) {
      next.compare_with = nextCompare
      if (nextCompare === 'budget' && nextBudget) {
        next.budget_name = nextBudget
      }
    }
    setSearchParams(next, { replace: true })
  }

  function applyDates(event) {
    event.preventDefault()

    if (!inputFrom || !inputTo) {
      setDateError('Select both a From Date and a To Date.')
      return
    }

    if (inputFrom > inputTo) {
      setDateError('From Date cannot be later than To Date.')
      return
    }

    setDateError(null)
    setDraft({ from: null, to: null })
    updateSearch({ from_date: inputFrom, to_date: inputTo })
  }

  function resetDates() {
    setDateError(null)
    setDraft({ from: null, to: null })
    updateSearch({})
  }

  function applyPreset({ from, to }) {
    setDateError(null)
    setDraft({ from: null, to: null })
    updateSearch({ from_date: from, to_date: to })
  }

  function handleCompareChange(nextMode) {
    const nextDates = hasUrlDates ? dates : {}
    updateSearch(nextDates, nextMode, nextMode === 'budget' ? budgetName : '')
  }

  function handleBudgetChange(nextBudget) {
    const nextDates = hasUrlDates ? dates : {}
    updateSearch(nextDates, 'budget', nextBudget)
  }

  const dateFilter = (
    <Card title="Period">
      <form className="ledger-filters" onSubmit={applyDates}>
        <div className="form-field form-field--date">
          <label htmlFor="pl-from">From Date</label>
          <input
            id="pl-from"
            type="date"
            value={inputFrom}
            onChange={(event) => setDraft((d) => ({ ...d, from: event.target.value }))}
          />
        </div>

        <div className="form-field form-field--date">
          <label htmlFor="pl-to">To Date</label>
          <input
            id="pl-to"
            type="date"
            value={inputTo}
            onChange={(event) => setDraft((d) => ({ ...d, to: event.target.value }))}
          />
        </div>

        <button type="submit" className="btn">
          Apply
        </button>

        <FinancialYearPresets from={fromDate} to={toDate} onSelect={applyPreset} />

        {financialYear.from && financialYear.to && (
          <button type="button" className="btn btn-secondary" onClick={resetDates}>
            Company financial year
          </button>
        )}

        <CompareWithControl
          id="pl-compare-with"
          value={compareWith}
          onChange={handleCompareChange}
          budgetName={budgetName}
          onBudgetChange={handleBudgetChange}
        />
      </form>

      {dateError && (
        <p className="selection-error">
          <AlertCircle size={16} />
          {dateError}
        </p>
      )}
    </Card>
  )

  const comparison = isComparing ? response?.comparison : null

  const subtitle = comparison
    ? `Comparing ${comparison.current_period_label} vs ${comparison.previous_period_label}`
    : fromDate && toDate
      ? `Period ${formatDate(fromDate)} to ${formatDate(toDate)}`
      : undefined

  const header = (
    <PageHeader
      title="Profit & Loss"
      subtitle={subtitle}
      actions={
        <ExportButtons
          basePath={isComparing ? '/reports/profit-loss/compare/export' : '/reports/profit-loss/export'}
          params={queryParams}
          filenameBase={isComparing ? `profit_and_loss_${compareWith}` : 'profit_and_loss'}
          disabled={!datesReady}
        />
      }
    />
  )

  // `!response && !error` covers the one render right after the dates
  // become ready, before useFetch has flagged the request as loading.
  if (!datesReady || loading || (!response && !error)) {
    return <>{header}{dateFilter}<Loader /></>
  }

  if (error) return <>{header}{dateFilter}<ErrorMessage message={error} /></>

  if (!response.success) {
    return <>{header}{dateFilter}<ErrorMessage message={response.error || response.message} /></>
  }

  // Tally's Profit & Loss is a two-sided (Dr | Cr) statement, not a flat
  // list - the API returns { left: [...], right: [...] } for exactly that
  // reason. Render each side as its own table, side by side, the same way
  // Tally itself lays the report out.
  const leftRows = response.report?.left || []
  const rightRows = response.report?.right || []

  const leftTotal = response.report?.total_left ?? sumGroupAmounts(leftRows)
  const rightTotal = response.report?.total_right ?? sumGroupAmounts(rightRows)

  const columns = buildColumns()

  // The whole row opens the line, not just its text (same as Ledger and Stock).
  const openRow = (row) => {
    const path = drillDownPathFor(row.name, dates)
    if (path) navigate(path)
  }
  const canOpenRow = (row) => Boolean(drillDownPathFor(row.name, dates))

  if (isComparing && comparison) {
    const cmpColumns = buildComparisonColumns({
      currentLabel: comparison.current_period_label,
      previousLabel: comparison.previous_period_label,
      nameLabel: 'Particulars',
      currency: true,
      renderName: (row) => {
        const displayName = row.display_name || stripPrefix(row.name)
        return row.is_group ? <strong>{displayName}</strong> : displayName
      },
    })

    const renderFooter = (tot) => (
      <div className="table-footer table-footer--comparison">
        <span>Total</span>
        <div className="table-footer-metrics">
          <span>Current: <strong>{formatComparisonNumber(tot?.current, { currency: true })}</strong></span>
          <span>Previous: <strong>{formatComparisonNumber(tot?.previous, { currency: true })}</strong></span>
          <span>Variance: <VarianceBadge variance={tot?.variance} direction={tot?.direction} currency /></span>
          <span>Change: <ChangePctBadge changePct={tot?.change_pct} variance={tot?.variance} direction={tot?.direction} /></span>
        </div>
      </div>
    )

    return (
      <>
        {header}

        {dateFilter}

        <div className="cmp-banner">
          <span>
            Showing <strong>{comparison.compare_label}</strong> side-by-side comparison
            {' '}({comparison.current_period_label} vs {comparison.previous_period_label})
          </span>
        </div>

        <div className="split-grid split-grid--comparison">
          <Card title="Expenditure">
            <DataTable
              columns={cmpColumns}
              rows={comparison.left || []}
              onRowClick={openRow}
              isRowClickable={(row) => row.presence !== 'previous_only' && canOpenRow(row)}
            />
            {renderFooter(comparison.totals?.left)}
          </Card>

          <Card title="Income">
            <DataTable
              columns={cmpColumns}
              rows={comparison.right || []}
              onRowClick={openRow}
              isRowClickable={(row) => row.presence !== 'previous_only' && canOpenRow(row)}
            />
            {renderFooter(comparison.totals?.right)}
          </Card>
        </div>
      </>
    )
  }

  return (
    <>
      {header}

      {dateFilter}

      <div className="split-grid">
        <Card title="Expenditure">
          <DataTable
            columns={columns}
            rows={leftRows}
            onRowClick={openRow}
            isRowClickable={canOpenRow}
          />
          <div className="table-footer">
            <span>Total</span>
            <span>{formatCurrencyExact(leftTotal)}</span>
          </div>
        </Card>

        <Card title="Income">
          <DataTable
            columns={columns}
            rows={rightRows}
            onRowClick={openRow}
            isRowClickable={canOpenRow}
          />
          <div className="table-footer">
            <span>Total</span>
            <span>{formatCurrencyExact(rightTotal)}</span>
          </div>
        </Card>
      </div>
    </>
  )
}

export default ProfitLoss
