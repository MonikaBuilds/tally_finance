import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AlertCircle, RefreshCw } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import FinancialYearPresets from '../../components/common/FinancialYearPresets'
import { useCompanyFinancialYear } from '../trialBalance/useCompanyFinancialYear'
import { formatCurrencyExact, formatDate, financialYearRange } from '../../utils/format'
import ExceptionReportTabs from './ExceptionReportTabs'

const VIEW_CONFIG = {
  optional: {
    title: 'Optional Voucher Register',
    subtitle: 'List of all optional vouchers',
    empty: 'No optional vouchers in this period.',
  },
  cancelled: {
    title: 'Cancelled Voucher Register',
    subtitle: 'List of all cancelled vouchers',
    empty: 'No cancelled vouchers in this period.',
  },
  postdated: {
    title: 'Post-Dated Voucher Register',
    subtitle: 'List of all post-dated vouchers',
    empty: 'No post-dated vouchers in this period.',
  },
}

// One shared register for Tally's Optional / Cancelled / Post-Dated vouchers.
// It reads the existing Day Book endpoint with `view=optional|cancelled|postdated`,
// so no duplicate report API is created.
function ExceptionVoucherRegister({ view }) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const financialYear = useCompanyFinancialYear()
  const config = VIEW_CONFIG[view] || VIEW_CONFIG.optional

  const [draft, setDraft] = useState({ from: null, to: null })
  const [dateError, setDateError] = useState(null)
  const [refreshToken, setRefreshToken] = useState(0)

  const urlFrom = searchParams.get('from_date') || ''
  const urlTo = searchParams.get('to_date') || ''

  const fallbackYear = financialYearRange(0)
  const fromDate = urlFrom || financialYear.from || fallbackYear.from
  const toDate = urlTo || financialYear.to || fallbackYear.to
  const inputFrom = draft.from ?? fromDate ?? ''
  const inputTo = draft.to ?? toDate ?? ''

  const query = new URLSearchParams({
    view,
    basis: 'all',
  })
  if (fromDate) query.set('from_date', fromDate)
  if (toDate) query.set('to_date', toDate)
  if (refreshToken) {
    query.set('force_refresh', 'true')
    query.set('refresh', String(refreshToken))
  }

  const { data: response, loading, error } = useFetch(
    fromDate && toDate ? `/reports/exception-reports/vouchers?${query.toString()}` : null,
  )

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
    setSearchParams({ from_date: inputFrom, to_date: inputTo }, { replace: true })
  }

  function applyPreset({ from, to }) {
    setDateError(null)
    setDraft({ from: null, to: null })
    setSearchParams({ from_date: from, to_date: to }, { replace: true })
  }

  function resetDates() {
    setDateError(null)
    setDraft({ from: null, to: null })
    setSearchParams({}, { replace: true })
  }

  const periodCard = (
    <Card title="Period">
      <form className="ledger-filters" onSubmit={applyDates}>
        <div className="form-field form-field--date">
          <label htmlFor={`${view}-from`}>From Date</label>
          <input
            id={`${view}-from`}
            type="date"
            value={inputFrom}
            onChange={(event) => setDraft((d) => ({ ...d, from: event.target.value }))}
          />
        </div>
        <div className="form-field form-field--date">
          <label htmlFor={`${view}-to`}>To Date</label>
          <input
            id={`${view}-to`}
            type="date"
            value={inputTo}
            onChange={(event) => setDraft((d) => ({ ...d, to: event.target.value }))}
          />
        </div>
        <button type="submit" className="btn">Apply</button>
        <FinancialYearPresets from={fromDate} to={toDate} onSelect={applyPreset} />
        {financialYear.from && financialYear.to && (
          <button type="button" className="btn btn-secondary" onClick={resetDates}>
            Company financial year
          </button>
        )}
      </form>
      {dateError && (
        <p className="selection-error">
          <AlertCircle size={16} />
          {dateError}
        </p>
      )}
    </Card>
  )

  const header = (
    <PageHeader
      title={config.title}
      subtitle={
        fromDate && toDate
          ? `${config.subtitle} — ${formatDate(fromDate)} to ${formatDate(toDate)}`
          : config.subtitle
      }
      backFallback="/reports"
      actions={
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setRefreshToken(Date.now())}
          disabled={loading}
          title="Read the latest vouchers from Tally"
        >
          <RefreshCw size={14} /> Refresh from Tally
        </button>
      }
    />
  )

  const tabs = <ExceptionReportTabs />

  if (!fromDate || !toDate || loading || (!response && !error)) {
    return <>{header}{tabs}{periodCard}<Loader /></>
  }

  if (error) return <>{header}{tabs}{periodCard}<ErrorMessage message={error} /></>

  if (!response?.success) {
    return <>{header}{tabs}{periodCard}<ErrorMessage message={response?.error || response?.message || 'Unable to fetch vouchers.'} /></>
  }

  const rows = Array.isArray(response.report) ? response.report : []

  function openVoucher(row) {
    const params = new URLSearchParams()
    if (row.voucher_type) params.set('voucher_type', row.voucher_type)
    if (row.voucher_number) params.set('voucher_number', row.voucher_number)
    if (row.date) params.set('date', row.date)
    if (row.ledger_name) params.set('ledger_name', row.ledger_name)
    navigate(`/reports/voucher?${params.toString()}`)
  }

  return (
    <>
      {header}
      {tabs}
      {periodCard}

      <Card title={`${config.title} (${rows.length})`}>
        <div className="data-table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Particulars</th>
                <th>Vch Type</th>
                <th>Vch No.</th>
                <th className="is-numeric">Debit Amount</th>
                <th className="is-numeric">Credit Amount</th>
                <th className="is-numeric">Inwards Qty</th>
                <th className="is-numeric">Outwards Qty</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <div className="empty-state">
                      <span>{config.empty}</span>
                    </div>
                  </td>
                </tr>
              ) : rows.map((row, index) => (
                <tr
                  key={row.guid || `${row.voucher_type}-${row.voucher_number}-${index}`}
                  className="data-table-row--clickable"
                  onClick={() => openVoucher(row)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openVoucher(row)
                    }
                  }}
                  tabIndex={0}
                  title="Open voucher"
                >
                  <td className="db-nowrap">{formatDate(row.date)}</td>
                  <td>{row.particulars}</td>
                  <td>{row.voucher_type}</td>
                  <td>{row.voucher_number}</td>
                  <td className="is-numeric">
                    {row.debit ? formatCurrencyExact(row.debit) : ''}
                  </td>
                  <td className="is-numeric">
                    {row.credit ? formatCurrencyExact(row.credit) : ''}
                  </td>
                  <td className="is-numeric">{row.inwards_qty || ''}</td>
                  <td className="is-numeric">{row.outwards_qty || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  )
}

export default ExceptionVoucherRegister
