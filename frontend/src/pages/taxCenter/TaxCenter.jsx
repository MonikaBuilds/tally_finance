import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { RefreshCw } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import Card from '../../components/common/Card'
import ExportButtons from '../../components/common/ExportButtons'
import { useCompanyFinancialYear } from '../trialBalance/useCompanyFinancialYear'
import { getStoredSelectedCompany, normalizeCompanyName } from '../../utils/companySelection'
import { shouldResetDateOnCompanySwitch } from '../../utils/companyDateState'
import { TAX_TABS, normalizeTaxTab } from './taxCenterConfig'
import GstSummaryPanel from './GstSummaryPanel'
import TdsSummaryPanel from './TdsSummaryPanel'
import './taxCenter.css'

function isCompleteDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
}

const TAX_CENTER_COMPANY_KEY = 'tfi.dateCompany.taxCenter'

function TaxCenter() {
  const [searchParams, setSearchParams] = useSearchParams()
  const companyFy = useCompanyFinancialYear()
  const [selectedCompany, setSelectedCompany] = useState(() => getStoredSelectedCompany())
  const activeTab = normalizeTaxTab(searchParams.get('tab'))
  const asOn = searchParams.get('as_on') || companyFy?.to || ''
  const [draftAsOn, setDraftAsOn] = useState(null)

  useEffect(() => {
    function handleCompanyChanged(event) {
      setDraftAsOn(null)
      setSelectedCompany(
        normalizeCompanyName(event?.detail?.company) ?? getStoredSelectedCompany()
      )
    }
    window.addEventListener('tfi:company-changed', handleCompanyChanged)
    return () => window.removeEventListener('tfi:company-changed', handleCompanyChanged)
  }, [])

  useEffect(() => {
    if (!shouldResetDateOnCompanySwitch(TAX_CENTER_COMPANY_KEY, selectedCompany)) {
      return
    }
    setDraftAsOn(null)
    if (searchParams.has('as_on')) {
      const next = new URLSearchParams(searchParams)
      next.delete('as_on')
      setSearchParams(next, { replace: true })
    }
  }, [selectedCompany, searchParams, setSearchParams])

  const updateParams = (updates) => {
    const next = new URLSearchParams(searchParams)
    Object.entries(updates).forEach(([k, v]) => {
      if (v) next.set(k, v)
      else next.delete(k)
    })
    setSearchParams(next)
  }

  const hasReadyPeriod =
    Boolean(companyFy?.ready) || isCompleteDate(searchParams.get('as_on'))

  const queryParams = {
    as_on: isCompleteDate(asOn) ? asOn : undefined,
  }

  const queryString = queryParams.as_on ? `?as_on=${queryParams.as_on}` : ''
  const { data: response, loading, error, refresh } = useFetch(
    hasReadyPeriod ? `/reports/tax-center${queryString}` : null
  )

  return (
    <div className="tax-center-page">
      <PageHeader
        title="GST & TDS Tax Center"
        subtitle={
          response?.as_on
            ? `Duties & Taxes from Tally · As on ${response.as_on}`
            : 'Duties & Taxes directly from TallyPrime'
        }
        backFallback="/"
        actions={
          <ExportButtons
            basePath="/reports/tax-center/export"
            params={{ ...queryParams, tab: activeTab }}
            filenameBase={`${activeTab}_summary`}
            disabled={!hasReadyPeriod}
          />
        }
      />

      <div className="ab-tabs" role="tablist" aria-label="Tax Center sections">
        {TAX_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            className={`ab-tab${activeTab === tab.key ? ' is-active' : ''}`}
            onClick={() => updateParams({ tab: tab.key })}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <Card>
        <div className="ab-toolbar">
          <form
            className="ab-as-on"
            onSubmit={(e) => {
              e.preventDefault()
              const nextValue = draftAsOn ?? asOn
              setDraftAsOn(null)
              updateParams({ as_on: nextValue })
            }}
          >
            <label htmlFor="tax-center-as-on">As on</label>
            <input
              id="tax-center-as-on"
              type="date"
              value={draftAsOn ?? asOn}
              onChange={(e) => setDraftAsOn(e.target.value)}
            />
            <button type="submit" className="btn btn-sm">
              Apply
            </button>
          </form>

          <div className="ab-toolbar-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={refresh}
              disabled={loading}
              title="Refresh live data from Tally"
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {loading && <Loader />}
        {error && <ErrorMessage message={error} />}
        {!loading && !error && response && !response.success && (
          <ErrorMessage message={response?.error || response?.message || 'Unable to fetch Tax Center.'} />
        )}

        {!loading && !error && response?.success && (
          <>
            {activeTab === 'gst' && (
              <GstSummaryPanel
                gst={response.gst}
                asOn={asOn}
                companyFy={companyFy}
              />
            )}
            {activeTab === 'tds' && (
              <TdsSummaryPanel
                tds={response.tds}
                asOn={asOn}
                companyFy={companyFy}
              />
            )}
          </>
        )}
      </Card>
    </div>
  )
}

export default TaxCenter
