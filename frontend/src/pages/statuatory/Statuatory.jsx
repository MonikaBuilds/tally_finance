import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { ChevronRight, FileText, Landmark, Percent, RefreshCw } from 'lucide-react'

import { useFetch } from '../../hooks/useFetch'
import PageHeader from '../../components/layout/PageHeader'
import Card from '../../components/common/Card'
import Loader from '../../components/common/Loader'
import ErrorMessage from '../../components/common/ErrorMessage'
import ExportButtons from '../../components/common/ExportButtons'
import FinancialYearPresets from '../../components/common/FinancialYearPresets'
import { useCompanyFinancialYear } from '../trialBalance/useCompanyFinancialYear'
import { financialYearRange } from '../../utils/format'
import { shouldResetDateOnCompanySwitch } from '../../utils/companyDateState'
import { getStoredSelectedCompany, normalizeCompanyName } from '../../utils/companySelection'
import StatutoryTable from './StatutoryTable'
import Gstr1View from './Gstr1View'
import Gstr3bView from './Gstr3bView'
import AnnualComputationView from './AnnualComputationView'
import NativeGstReport, { NATIVE_GST_REPORTS } from './NativeGstReport'
import EInvoiceReport from './EInvoiceReport'
import EwayBillReport from './EwayBillReport'
import GstReconciliationReport from './GstReconciliationReport'
import ChallanReconciliationReport from './ChallanReconciliationReport'
import ImsReport from './ImsReport'
import TrackGstActivitiesReport from './TrackGstActivitiesReport'
import TdsReportsView from './TdsReportsView'
import {
  MsmeForm1View,
  MsmePartyDetailsView,
  MsmePartyLedgerDetailView,
} from './MsmeReportsView'
import {
  ANNUAL,
  GSTR1,
  GSTR3B_EXTRAS,
  GSTR3B_INTERSTATE,
  GSTR3B_ITC,
  GSTR3B_ITC_DETAILS,
  GSTR3B_OUTWARD,
  MONEY,
  buildDocumentSummaryFromVouchers,
  buildHsnSummaryFromVouchers,
  buildStatutoryUrl,
  formatAmount,
  inMonth,
  isGstr1Relevant,
  isGstr3bRelevant,
  monthName,
  monthsBetween,
  total,
} from './gstUtils'
import {
  buildGstr1SummaryTable,
  buildVoucherRegisterTable,
  matchDocumentVoucher,
  matchHsnVoucher,
  matchNilRatedBucket,
  NIL_RATED_BUCKETS,
} from './gstr1Drilldown'
import {
  buildGstr3bRegisterTable,
  getGstr3bGroupLabel,
  isGstr3bSectionKey,
} from './gstr3bDrilldown'
import './statuatory.css'

const LEGACY_VIEW_TO_PATH = {
  menu: '/reports/statutory',
  gst: '/reports/statutory/gst',
  track: '/reports/statutory/gst/track',
  gstr1: '/reports/statutory/gst/gstr-1',
  'gstr1-summary': '/reports/statutory/gst/gstr-1/summary',
  gstr3b: '/reports/statutory/gst/gstr-3b',
  annual: '/reports/statutory/gst/annual-computation',
  'annual-summary': '/reports/statutory/gst/annual-computation/summary',
  'annual-monthly': '/reports/statutory/gst/annual-computation/monthly',
  vouchers: '/reports/statutory/gst/vouchers',
  tds: '/reports/statutory/tds',
}

const flattenAnnual = (nodes) =>
  nodes.flatMap((node) => [node, ...(node.children ? flattenAnnual(node.children) : [])])

const ANNUAL_FLAT = flattenAnnual(ANNUAL)
const ANNUAL_ITEM_KEYS = new Set(ANNUAL_FLAT.map((node) => node.key))
const ANNUAL_PARENT_BY_KEY = new Map(
  ANNUAL_FLAT.flatMap((node) => (node.children || []).map((child) => [child.key, node]))
)

function resolveScreen(pathname, legacyView) {
  const clean = pathname.replace(/\/+$/, '') || '/reports/statutory'
  if (clean === '/reports/statutory' && legacyView && LEGACY_VIEW_TO_PATH[legacyView]) {
    return resolveScreen(LEGACY_VIEW_TO_PATH[legacyView], null)
  }
  if (clean === '/reports/statutory/gst/native/einvoice') return 'einvoice'
  if (/^\/reports\/statutory\/gst\/e-invoice$/.test(clean)) return 'einvoice'
  if (/^\/reports\/statutory\/gst\/e-invoice\/uncertain$/.test(clean)) return 'einvoice-uncertain'
  if (/^\/reports\/statutory\/gst\/e-invoice\/uncertain\/transactions$/.test(clean)) return 'einvoice-resolution'
  if (/^\/reports\/statutory\/gst\/e-invoice\/uncertain\/company-registration$/.test(clean)) return 'einvoice-registration-resolution'
  if (clean === '/reports/statutory/gst/native/ims') return 'ims'
  if (/^\/reports\/statutory\/gst\/native\/[a-z0-9-]+$/.test(clean)) return 'native-gst'
  switch (clean) {
    case '/reports/statutory':
      return 'menu'
    case '/reports/statutory/gst':
      return 'gst'
    case '/reports/statutory/gst/track':
      return 'track'
    case '/reports/statutory/gst/gstr-1':
      return 'gstr1'
    case '/reports/statutory/gst/gstr-1/summary':
      return 'gstr1-summary'
    case '/reports/statutory/gst/gstr-1/hsn':
      return 'gstr1-hsn'
    case '/reports/statutory/gst/gstr-1/documents':
      return 'gstr1-documents'
    case '/reports/statutory/gst/gstr-3b':
      return 'gstr3b'
    case '/reports/statutory/gst/annual-computation':
      return 'annual'
    case '/reports/statutory/gst/annual-computation/summary':
      return 'annual-summary'
    case '/reports/statutory/gst/annual-computation/monthly':
      return 'annual-monthly'
    case '/reports/statutory/gst/annual-computation/hsn':
      return 'annual-hsn'
    case '/reports/statutory/gst/e-way-bill':
      return 'eway-bill'
    case '/reports/statutory/gst/e-way-bill/vouchers':
      return 'eway-bill-vouchers'
    case '/reports/statutory/gst/gstr-1-reconciliation':
      return 'gstr1-recon'
    case '/reports/statutory/gst/gstr-1-reconciliation/summary':
      return 'gstr1-recon-summary'
    case '/reports/statutory/gst/gstr-1-reconciliation/vouchers':
      return 'gstr1-recon-vouchers'
    case '/reports/statutory/gst/gstr-2a-reconciliation':
      return 'gstr2a-recon'
    case '/reports/statutory/gst/gstr-2a-reconciliation/summary':
      return 'gstr2a-recon-summary'
    case '/reports/statutory/gst/gstr-2a-reconciliation/vouchers':
      return 'gstr2a-recon-vouchers'
    case '/reports/statutory/gst/gstr-2b-reconciliation':
      return 'gstr2b-recon'
    case '/reports/statutory/gst/gstr-2b-reconciliation/summary':
      return 'gstr2b-recon-summary'
    case '/reports/statutory/gst/gstr-2b-reconciliation/vouchers':
      return 'gstr2b-recon-vouchers'
    case '/reports/statutory/gst/challan-reconciliation':
      return 'challan-recon'
    case '/reports/statutory/gst/ims':
      return 'ims'
    case '/reports/statutory/gst/ims/summary':
      return 'ims-summary'
    case '/reports/statutory/gst/ims/vouchers':
      return 'ims-vouchers'
    case '/reports/statutory/gst/vouchers':
      return 'vouchers'
    case '/reports/statutory/tds':
      return 'tds'
    case '/reports/statutory/msme':
      return 'msme'
    case '/reports/statutory/msme/form-1':
      return 'msme-form1'
    case '/reports/statutory/msme/party-details':
      return 'msme-party-details'
    case '/reports/statutory/msme/party-details/ledger':
      return 'msme-party-ledger'
    default:
      return 'menu'
  }
}

export default function Statutory() {
  const location = useLocation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [selectedCompany, setSelectedCompany] = useState(() => getStoredSelectedCompany())
  const companyFy = useCompanyFinancialYear({ forceRefresh: true })
  const fallbackYear = financialYearRange(0)
  const [refreshTick, setRefreshTick] = useState(0)
  const [nativePeriod, setNativePeriod] = useState({ from: '', to: '' })
  const handleNativePeriod = useCallback((period) => {
    setNativePeriod((prev) =>
      prev.from === period.from && prev.to === period.to ? prev : period
    )
  }, [])

  useEffect(() => {
    function handleCompanyChanged(event) {
      setSelectedCompany(
        normalizeCompanyName(event?.detail?.company) ?? getStoredSelectedCompany()
      )
    }
    window.addEventListener('tfi:company-changed', handleCompanyChanged)
    return () => window.removeEventListener('tfi:company-changed', handleCompanyChanged)
  }, [])

  useEffect(() => {
    if (!shouldResetDateOnCompanySwitch('tfi.dateCompany.statutory', selectedCompany)) {
      return
    }
    if (params.has('from') || params.has('to') || params.has('m')) {
      const next = new URLSearchParams(params)
      next.delete('from')
      next.delete('to')
      next.delete('m')
      setParams(next, { replace: true })
    }
  }, [selectedCompany, params, setParams])

  const screen = resolveScreen(location.pathname, params.get('view'))
  const nativeReportKey = location.pathname.replace(/\/+$/, '').split('/').pop()
  const nativeReport = NATIVE_GST_REPORTS[nativeReportKey]
  const key = params.get('k')
  const month = params.get('m')
  const msmeGroup = params.get('group') || ''
  const msmeLedger = params.get('ledger') || ''
  const msmeMode = params.get('mode') || 'incomplete'
  const reconSection = params.get('section') || ''
  const reconSub = params.get('sub') || ''
  const reconParty = params.get('party') || ''
  const statusFilter = params.get('status') || ''
  const imsActionFilter = params.get('action') || ''
  const imsFilingFilter = params.get('filing') || ''

  const hasExplicitDates = Boolean(params.get('from') && params.get('to'))
  const periodReady = Boolean(companyFy.ready) || hasExplicitDates

  const isMenu = screen === 'menu' || screen === 'gst' || screen === 'msme'
  const isTds = screen === 'tds'
  const isMsme = screen.startsWith('msme-')
  const isGstRoute = !isMenu && !isTds && !isMsme
  const useLiveTallyDates = !isTds && !isMsme
  const isNativeGst = screen === 'native-gst'

  const explicitFrom = params.get('from') || ''
  const explicitTo = params.get('to') || ''

  const gstReportType =
    screen === 'gstr3b' || (screen === 'vouchers' && isGstr3bSectionKey(key))
      ? 'gstr3b'
      : screen === 'annual' || screen.startsWith('annual-') || (screen === 'vouchers' && ANNUAL_ITEM_KEYS.has(key))
        ? 'annual'
        : screen.startsWith('gstr1')
          ? 'gstr1'
          : ''

  const apiQuery = new URLSearchParams()
  if (useLiveTallyDates) {
    if (explicitFrom) apiQuery.set('from_date', explicitFrom)
    if (explicitTo) apiQuery.set('to_date', explicitTo)
    if (gstReportType && !explicitFrom && !explicitTo) {
      apiQuery.set('report_type', gstReportType)
    }
  } else {
    const nonGstFrom = explicitFrom || companyFy.from || fallbackYear.from
    const nonGstTo = explicitTo || companyFy.to || fallbackYear.to
    if (nonGstFrom) apiQuery.set('from_date', nonGstFrom)
    if (nonGstTo) apiQuery.set('to_date', nonGstTo)
  }
  if (refreshTick) apiQuery.set('refresh', String(refreshTick))
  const reconApiType = screen.startsWith('gstr1-recon')
    ? 'gstr1'
    : screen.startsWith('gstr2a-recon')
      ? 'gstr2a'
      : screen.startsWith('gstr2b-recon')
        ? 'gstr2b'
        : null
  if (isGstRoute) apiQuery.set('force_refresh', 'true')

  const isMsmePartyOnly = screen === 'msme-party-details' || screen === 'msme-party-ledger'
  const msmeQuery = new URLSearchParams(apiQuery)
  if (isMsmePartyOnly) msmeQuery.set('include_bills', 'false')
  // Bump when the response shape changes, so an older browser-cached copy is not reused.
  msmeQuery.set('v', '2')
  const fetchPath =
    isMenu || (!useLiveTallyDates && !periodReady)
      ? null
      : isTds
        ? `/reports/tds?${apiQuery}`
        : screen.startsWith('einvoice')
          ? `/reports/gst/einvoice?${apiQuery}`
        : screen === 'eway-bill' || screen === 'eway-bill-vouchers'
          ? `/reports/gst/eway-bill?${apiQuery}`
        : reconApiType
          ? `/reports/gst/reconciliation/${reconApiType}?${apiQuery}`
        : screen === 'challan-recon'
          ? `/reports/gst/challan-reconciliation?${apiQuery}`
        : screen === 'track'
          ? `/reports/gst/track?${apiQuery}`
        : screen === 'ims' || screen === 'ims-summary' || screen === 'ims-vouchers'
          ? `/reports/gst/ims?${apiQuery}`
        : isNativeGst
          ? null
        : isMsme
          ? `/reports/msme?${msmeQuery}`
          : `/reports/gst/vouchers?${apiQuery}`

  const { data, loading, error } = useFetch(fetchPath)

  const from = useLiveTallyDates
    ? (explicitFrom || (isNativeGst ? nativePeriod.from : '') || data?.from_date || '')
    : (explicitFrom || companyFy.from || fallbackYear.from)
  const to = useLiveTallyDates
    ? (explicitTo || (isNativeGst ? nativePeriod.to : '') || data?.to_date || '')
    : (explicitTo || companyFy.to || fallbackYear.to)

  const menuDateParams = explicitFrom && explicitTo ? { from: explicitFrom, to: explicitTo } : {}

  const openRoute = (pathname, extra = {}) => () => {
    const isMenuTarget =
      pathname === '/reports/statutory' ||
      pathname === '/reports/statutory/gst' ||
      pathname === '/reports/statutory/msme'
    const routeDates = isMenuTarget
      ? menuDateParams
      : from && to
        ? { from, to }
        : {}
    navigate(
      buildStatutoryUrl(pathname, {
        ...routeDates,
        ...extra,
      })
    )
  }

  const handleRefresh = () => {
    if (isGstRoute && (params.has('from') || params.has('to'))) {
      const next = new URLSearchParams(params)
      next.delete('from')
      next.delete('to')
      setParams(next, { replace: true })
    }
    setRefreshTick(Date.now())
  }

  const updateCurrentPeriod = ({ from: nextFrom, to: nextTo, clearMonth = true }) => {
    const targetPath = LEGACY_VIEW_TO_PATH[params.get('view')] || location.pathname
    navigate(
      buildStatutoryUrl(targetPath, {
        from: nextFrom,
        to: nextTo,
        ...(clearMonth ? {} : month ? { m: month } : {}),
        ...(key ? { k: key } : {}),
        ...(params.get('party') ? { party: params.get('party') } : {}),
        ...(params.get('pos') ? { pos: params.get('pos') } : {}),
        ...(params.get('hsn') ? { hsn: params.get('hsn') } : {}),
        ...(params.get('desc') ? { desc: params.get('desc') } : {}),
        ...(params.get('nature') ? { nature: params.get('nature') } : {}),
        ...(params.get('group') ? { group: params.get('group') } : {}),
        ...(params.get('ledger') ? { ledger: params.get('ledger') } : {}),
        ...(params.get('mode') ? { mode: params.get('mode') } : {}),
        ...(reconSection ? { section: reconSection } : {}),
        ...(reconSub ? { sub: reconSub } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
      }),
      { replace: true }
    )
  }

  const applyPeriod = (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    updateCurrentPeriod({ from: form.get('from'), to: form.get('to'), clearMonth: true })
  }

  const applyPreset = ({ from: nextFrom, to: nextTo }) => {
    updateCurrentPeriod({ from: nextFrom, to: nextTo, clearMonth: true })
  }

  const all = data?.vouchers || []
  const scoped = month ? all.filter((v) => inMonth(v, month)) : all
  const companyInfo = data?.company || {}
  const effectiveHsnOutward = month
    ? buildHsnSummaryFromVouchers(scoped, { outward: true })
    : data?.hsn_summary || []
  const effectiveHsnInward = month
    ? buildHsnSummaryFromVouchers(scoped, { outward: false })
    : data?.hsn_inward_summary || []
  const effectiveDocuments = month
    ? buildDocumentSummaryFromVouchers(scoped)
    : data?.document_summary || []
  const money = (list, positive = false) =>
    MONEY.map((f) => {
      if (!positive) return formatAmount(total(list, f))
      const val = list.reduce(
        (sum, v) => sum + (f === 'tax' ? (v.igst || 0) + (v.cgst || 0) + (v.sgst || 0) + (v.cess || 0) : v[f] || 0),
        0
      )
      return formatAmount(val)
    })
  const line = (label, list, open, positive = false) => ({
    cells: [label, list.length || '', ...money(list, positive)],
    open,
  })
  const moneyHead = [
    'Particulars',
    'Vouchers',
    'Taxable amount',
    'IGST',
    'CGST',
    'SGST/UTGST',
    'Cess',
    'Tax amount',
    'Invoice amount',
  ]

  const lookup = [
    ...GSTR1,
    ...GSTR3B_OUTWARD,
    ...GSTR3B_INTERSTATE,
    ...GSTR3B_ITC,
    ...GSTR3B_ITC_DETAILS,
    ...GSTR3B_EXTRAS,
    ...ANNUAL_FLAT,
  ]
  const item = lookup.find((x) => x.key === key)

  let title = 'Statutory Reports'
  let backFallback = '/reports'
  let breadcrumbs = [{ label: 'Statutory Reports', to: buildStatutoryUrl('/reports/statutory', menuDateParams) }]
  let body = null

  if (screen === 'menu') {
    const cards = [
      {
        label: 'GST Reports',
        desc: 'Track GST Return Activities, GSTR-1, GSTR-3B, and Annual Computation.',
        icon: Percent,
        open: openRoute('/reports/statutory/gst'),
      },
      {
        label: 'TDS Reports',
        desc: 'TDS ledgers, section-wise deductions, challan payments, and PAN checks.',
        icon: Landmark,
        open: openRoute('/reports/statutory/tds'),
      },
      {
        label: 'MSME Reports',
        desc: 'MSME Form 1 Annexure and Update Party MSME Details.',
        icon: FileText,
        open: openRoute('/reports/statutory/msme'),
      },
    ]

    body = (
      <div className="reports-grid">
        {cards.map(({ label, desc, icon: Icon, open }) =>
          open ? (
            <button key={label} type="button" className="report-card st-menu-card" onClick={open}>
              <span className="report-card-icon" aria-hidden="true">
                <Icon size={18} />
              </span>
              <span className="report-card-body">
                <span className="report-card-title">{label}</span>
                <span className="report-card-desc">{desc}</span>
              </span>
              <ChevronRight size={16} className="report-card-arrow" aria-hidden="true" />
            </button>
          ) : (
            <div key={label} className="report-card report-card--disabled">
              <span className="report-card-icon" aria-hidden="true">
                <Icon size={18} />
              </span>
              <span className="report-card-body">
                <span className="report-card-title">{label}</span>
                <span className="report-card-desc">{desc}</span>
              </span>
            </div>
          )
        )}
      </div>
    )
  } else if (screen === 'gst') {
    title = 'GST Reports'
    backFallback = buildStatutoryUrl('/reports/statutory', menuDateParams)
    breadcrumbs.push({ label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) })
    const gstMenu = [
      ['Track GST Return Activities', openRoute('/reports/statutory/gst/track')],
      ['GSTR-1', openRoute('/reports/statutory/gst/gstr-1')],
      ['GSTR-3B', openRoute('/reports/statutory/gst/gstr-3b')],
      ['Annual Computation', openRoute('/reports/statutory/gst/annual-computation')],
      ['e-Invoice', openRoute('/reports/statutory/gst/e-invoice')],
      ['e-Way Bill', openRoute('/reports/statutory/gst/e-way-bill')],
      ['GSTR-1 Reconciliation', openRoute('/reports/statutory/gst/gstr-1-reconciliation')],
      ['GSTR-2A Reconciliation', openRoute('/reports/statutory/gst/gstr-2a-reconciliation')],
      ['GSTR-2B Reconciliation', openRoute('/reports/statutory/gst/gstr-2b-reconciliation')],
      ['Challan Reconciliation', openRoute('/reports/statutory/gst/challan-reconciliation')],
      ['Invoice Management System (IMS)', openRoute('/reports/statutory/gst/ims')],
      ['GST Utilities', openRoute('/reports/statutory/gst/native/utilities')],
      ['Other Reports', openRoute('/reports/statutory/gst/native/other')],
    ]
    body = (
      <div className="reports-grid">
        {gstMenu.map(([label, open]) =>
          open ? (
            <button key={label} type="button" className="report-card st-menu-card" onClick={open}>
              <span className="report-card-icon" aria-hidden="true">
                <Percent size={18} />
              </span>
              <span className="report-card-body">
                <span className="report-card-title">{label}</span>
              </span>
              <ChevronRight size={16} className="report-card-arrow" aria-hidden="true" />
            </button>
          ) : (
            <div key={label} className="report-card report-card--disabled">
              <span className="report-card-icon" aria-hidden="true">
                <Percent size={18} />
              </span>
              <span className="report-card-body">
                <span className="report-card-title">{label}</span>
                <span className="report-card-desc">Coming later</span>
              </span>
            </div>
          )
        )}
      </div>
    )
  } else if (screen === 'tds') {
    title = 'TDS Reports'
    backFallback = buildStatutoryUrl('/reports/statutory', { from, to })
    breadcrumbs.push({ label: 'TDS Reports', to: buildStatutoryUrl('/reports/statutory/tds', { from, to }) })
    body = <TdsReportsView report={data} from={from} to={to} />
  } else if (screen === 'msme') {
    title = 'MSME Reports'
    backFallback = buildStatutoryUrl('/reports/statutory', { from, to })
    breadcrumbs.push({ label: 'MSME Reports', to: buildStatutoryUrl('/reports/statutory/msme', { from, to }) })
    const msmeMenu = [
      {
        label: 'MSME Form 1 Annexure',
        desc: 'PAN-wise view, overdue bills (> 45 days), and supplier summary.',
        open: openRoute('/reports/statutory/msme/form-1'),
      },
      {
        label: 'Update Party MSME Details',
        desc: 'Check party ledgers by group for incomplete MSME registration fields.',
        open: openRoute('/reports/statutory/msme/party-details'),
      },
    ]
    body = (
      <div className="reports-grid">
        {msmeMenu.map((item) => (
          <button key={item.label} type="button" className="report-card st-menu-card" onClick={item.open}>
            <span className="report-card-icon" aria-hidden="true">
              <FileText size={18} />
            </span>
            <span className="report-card-body">
              <span className="report-card-title">{item.label}</span>
              <span className="report-card-desc">{item.desc}</span>
            </span>
            <ChevronRight size={16} className="report-card-arrow" aria-hidden="true" />
          </button>
        ))}
      </div>
    )
  } else if (screen === 'msme-form1') {
    title = 'MSME Form 1 Annexure'
    const msmeMenuUrl = buildStatutoryUrl('/reports/statutory/msme', { from, to })
    backFallback = msmeMenuUrl
    breadcrumbs.push(
      { label: 'MSME Reports', to: msmeMenuUrl },
      { label: 'MSME Form 1 Annexure' }
    )
    body = <MsmeForm1View report={data} from={from} to={to} openRoute={openRoute} />
  } else if (screen === 'msme-party-details') {
    title = 'Update Party MSME Registration Details'
    const msmeMenuUrl = buildStatutoryUrl('/reports/statutory/msme', { from, to })
    backFallback = msmeMenuUrl
    breadcrumbs.push(
      { label: 'MSME Reports', to: msmeMenuUrl },
      { label: 'Update Party MSME Details' }
    )
    body = (
      <MsmePartyDetailsView
        report={data}
        group={msmeGroup}
        ledger={msmeLedger}
        mode={msmeMode}
        onFilterChange={({ group: nextGroup, ledger: nextLedger, mode: nextMode }) => {
          navigate(
            buildStatutoryUrl('/reports/statutory/msme/party-details', {
              from,
              to,
              ...(nextGroup ? { group: nextGroup } : {}),
              ...(nextLedger ? { ledger: nextLedger } : {}),
              ...(nextMode && nextMode !== 'incomplete' ? { mode: nextMode } : {}),
            })
          )
        }}
        openRoute={openRoute}
      />
    )
  } else if (screen === 'msme-party-ledger') {
    title = 'Ledger Alteration (Secondary)'
    const msmeMenuUrl = buildStatutoryUrl('/reports/statutory/msme', { from, to })
    const partyDetailsUrl = buildStatutoryUrl('/reports/statutory/msme/party-details', {
      from,
      to,
      ...(msmeGroup ? { group: msmeGroup } : {}),
      ...(params.get('sel') ? { ledger: params.get('sel') } : {}),
      ...(msmeMode && msmeMode !== 'incomplete' ? { mode: msmeMode } : {}),
    })
    backFallback = partyDetailsUrl
    breadcrumbs.push(
      { label: 'MSME Reports', to: msmeMenuUrl },
      { label: 'Update Party MSME Details', to: partyDetailsUrl },
      { label: msmeLedger || 'Ledger' }
    )
    body = <MsmePartyLedgerDetailView report={data} ledgerName={msmeLedger} from={from} to={to} />
  } else if (screen === 'track') {
    title = 'Track GST Return Activities'
    backFallback = buildStatutoryUrl('/reports/statutory/gst', menuDateParams)
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) },
      { label: 'Track GST Return Activities' }
    )
    body = <TrackGstActivitiesReport data={data} companyFy={companyFy} from={from} to={to} navigate={navigate} />
  } else if (screen.startsWith('einvoice')) {
    const titles = {
      einvoice: 'e-Invoice',
      'einvoice-uncertain': 'e-Invoice - Uncertain Transactions',
      'einvoice-resolution': 'e-Invoice - Resolution of Uncertain Transactions',
      'einvoice-registration-resolution': 'e-Invoice - Resolution of Uncertain Transactions',
    }
    title = titles[screen]
    const eInvoiceUrl = buildStatutoryUrl('/reports/statutory/gst/e-invoice', { from, to })
    const uncertainUrl = buildStatutoryUrl('/reports/statutory/gst/e-invoice/uncertain', { from, to })
    backFallback = screen === 'einvoice' ? buildStatutoryUrl('/reports/statutory/gst', menuDateParams) : uncertainUrl
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) },
      ...(screen === 'einvoice' ? [{ label: 'e-Invoice' }] : [
        { label: 'e-Invoice', to: eInvoiceUrl },
        { label: 'Uncertain Transactions', ...(screen === 'einvoice-uncertain' ? {} : { to: uncertainUrl }) },
        ...(screen === 'einvoice-resolution'
          ? [{ label: 'Resolution of Uncertain Transactions' }]
          : screen === 'einvoice-registration-resolution'
            ? [{ label: 'Resolution of Uncertain Transactions', to: buildStatutoryUrl('/reports/statutory/gst/e-invoice/uncertain/transactions', { from, to }) }, { label: 'GST Registration Details' }]
            : []),
      ])
    )
    body = <EInvoiceReport data={data} pathname={location.pathname} from={from} to={to} navigate={navigate} />
  } else if (screen === 'eway-bill' || screen === 'eway-bill-vouchers') {
    const gstUrl = buildStatutoryUrl('/reports/statutory/gst', menuDateParams)
    const ewbUrl = buildStatutoryUrl('/reports/statutory/gst/e-way-bill', { from, to })
    title = screen === 'eway-bill-vouchers' ? 'e-Way Bill - Vouchers' : 'e-Way Bill'
    backFallback = screen === 'eway-bill-vouchers' ? ewbUrl : gstUrl
    breadcrumbs.push(
      { label: 'GST Reports', to: gstUrl },
      ...(screen === 'eway-bill-vouchers'
        ? [{ label: 'e-Way Bill', to: ewbUrl }, { label: statusFilter || 'All Vouchers' }]
        : [{ label: 'e-Way Bill' }])
    )
    body = (
      <EwayBillReport
        data={data}
        companyFy={companyFy}
        from={from}
        to={to}
        statusFilter={statusFilter}
        isVouchersView={screen === 'eway-bill-vouchers'}
        navigate={navigate}
      />
    )
  } else if (reconApiType) {
    const gstUrl = buildStatutoryUrl('/reports/statutory/gst', menuDateParams)
    const reconMeta = {
      gstr1: { label: 'GSTR-1 Reconciliation', base: '/reports/statutory/gst/gstr-1-reconciliation' },
      gstr2a: { label: 'GSTR-2A Reconciliation', base: '/reports/statutory/gst/gstr-2a-reconciliation' },
      gstr2b: { label: 'GSTR-2B Reconciliation', base: '/reports/statutory/gst/gstr-2b-reconciliation' },
    }[reconApiType]
    const reconBaseUrl = buildStatutoryUrl(reconMeta.base, { from, to })
    const isSummary = screen.endsWith('-summary')
    const isVouchers = screen.endsWith('-vouchers')
    const secObj = (data?.sections || []).find((s) => s.key === reconSection)
    const subObj = reconSub && Array.isArray(secObj?.children)
      ? secObj.children.find((c) => c.key === reconSub)
      : null

    title = isSummary
      ? `${reconMeta.label} - Summary`
      : isVouchers
        ? `${reconMeta.label} - Vouchers`
        : reconMeta.label

    const level1SummaryUrl = reconSection
      ? buildStatutoryUrl(`${reconMeta.base}/summary`, { from, to, section: reconSection })
      : reconBaseUrl
    const level2SummaryUrl = reconSection && reconSub
      ? buildStatutoryUrl(`${reconMeta.base}/summary`, { from, to, section: reconSection, sub: reconSub })
      : level1SummaryUrl

    backFallback = isVouchers
      ? (reconSection ? level2SummaryUrl : reconBaseUrl)
      : isSummary
        ? (reconSub ? level1SummaryUrl : reconBaseUrl)
        : gstUrl

    breadcrumbs.push({ label: 'GST Reports', to: gstUrl })
    if (!isSummary && !isVouchers) {
      breadcrumbs.push({ label: reconMeta.label })
    } else {
      breadcrumbs.push({ label: reconMeta.label, to: reconBaseUrl })
      if (reconSection) {
        const secLabel = secObj?.label || reconSection
        if (isSummary && !reconSub) {
          breadcrumbs.push({ label: secLabel })
        } else {
          breadcrumbs.push({ label: secLabel, to: level1SummaryUrl })
          if (reconSub) {
            const subLabel = subObj?.label || reconSub
            if (isSummary) {
              breadcrumbs.push({ label: subLabel })
            } else {
              breadcrumbs.push({ label: subLabel, to: level2SummaryUrl })
            }
          }
        }
      }
      if (isVouchers) {
        breadcrumbs.push({ label: reconParty || statusFilter || 'Vouchers' })
      }
    }

    body = (
      <GstReconciliationReport
        reconType={reconApiType}
        viewMode={isSummary ? 'summary' : isVouchers ? 'vouchers' : 'main'}
        data={data}
        companyFy={companyFy}
        from={from}
        to={to}
        sectionKey={reconSection}
        subKey={reconSub}
        partyFilter={reconParty}
        statusFilter={statusFilter}
        navigate={navigate}
      />
    )
  } else if (screen === 'challan-recon') {
    const gstUrl = buildStatutoryUrl('/reports/statutory/gst', menuDateParams)
    title = 'GST Challan Reconciliation'
    backFallback = gstUrl
    breadcrumbs.push(
      { label: 'GST Reports', to: gstUrl },
      { label: 'Challan Reconciliation' }
    )
    body = <ChallanReconciliationReport data={data} companyFy={companyFy} navigate={navigate} />
  } else if (screen === 'ims' || screen === 'ims-summary' || screen === 'ims-vouchers') {
    const gstUrl = buildStatutoryUrl('/reports/statutory/gst', menuDateParams)
    const imsBaseUrl = buildStatutoryUrl('/reports/statutory/gst/ims', { from, to })
    const isSummary = screen === 'ims-summary'
    const isVouchers = screen === 'ims-vouchers'
    const secObj = (data?.sections || []).find((s) => s.key === reconSection)
    const sectionSummaryUrl = reconSection
      ? buildStatutoryUrl('/reports/statutory/gst/ims/summary', { from, to, section: reconSection })
      : imsBaseUrl

    title = isSummary
      ? 'IMS - Section Summary'
      : isVouchers
        ? 'IMS - Vouchers'
        : 'Invoice Management System (IMS)'

    backFallback = isVouchers
      ? (reconSection ? sectionSummaryUrl : imsBaseUrl)
      : isSummary
        ? imsBaseUrl
        : gstUrl

    breadcrumbs.push({ label: 'GST Reports', to: gstUrl })
    if (!isSummary && !isVouchers) {
      breadcrumbs.push({ label: 'Invoice Management System (IMS)' })
    } else {
      breadcrumbs.push({ label: 'Invoice Management System (IMS)', to: imsBaseUrl })
      if (reconSection) {
        const secLabel = secObj?.label || reconSection
        if (isSummary) {
          breadcrumbs.push({ label: secLabel })
        } else {
          breadcrumbs.push({ label: secLabel, to: sectionSummaryUrl })
        }
      }
      if (isVouchers) {
        breadcrumbs.push({ label: reconParty || imsActionFilter || imsFilingFilter || 'Vouchers' })
      }
    }

    body = (
      <ImsReport
        viewMode={isSummary ? 'summary' : isVouchers ? 'vouchers' : 'main'}
        data={data}
        companyFy={companyFy}
        from={from}
        to={to}
        sectionKey={reconSection}
        partyFilter={reconParty}
        actionFilter={imsActionFilter}
        filingFilter={imsFilingFilter}
        navigate={navigate}
      />
    )
  } else if (screen === 'native-gst' && nativeReport) {
    title = nativeReport.title
    const gstUrl = buildStatutoryUrl('/reports/statutory/gst', menuDateParams)
    backFallback = gstUrl
    breadcrumbs.push(
      { label: 'GST Reports', to: gstUrl },
      { label: nativeReport.title }
    )
    body = <NativeGstReport report={nativeReport} query={apiQuery.toString()} onPeriodResolved={handleNativePeriod} />
  } else if (screen === 'gstr1') {
    title = 'GSTR-1'
    backFallback = buildStatutoryUrl('/reports/statutory/gst', menuDateParams)
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) },
      { label: 'GSTR-1' }
    )
    body = (
      <Gstr1View
        scoped={scoped}
        company={companyInfo}
        companyFy={companyFy}
        hsnSummary={effectiveHsnOutward}
        documentSummary={effectiveDocuments}
        month={month}
        openRoute={openRoute}
      />
    )
  } else if (screen === 'gstr1-summary' && item) {
    title = `GSTR-1 Summary: ${item.label}`
    backFallback = buildStatutoryUrl('/reports/statutory/gst/gstr-1', { from, to, m: month })
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) },
      { label: 'GSTR-1', to: buildStatutoryUrl('/reports/statutory/gst/gstr-1', { from, to, m: month }) },
      { label: item.label }
    )
    const list = scoped.filter((v) => isGstr1Relevant(v) && !v.issue && item.match(v))
    const summaryTable = buildGstr1SummaryTable(key, list, { month, openRoute })
    body = <StatutoryTable head={summaryTable.head} rows={summaryTable.rows} />
  } else if (screen === 'gstr1-hsn') {
    title = 'GSTR-1: HSN/SAC Summary - 12'
    backFallback = buildStatutoryUrl('/reports/statutory/gst/gstr-1', { from, to, m: month })
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) },
      { label: 'GSTR-1', to: buildStatutoryUrl('/reports/statutory/gst/gstr-1', { from, to, m: month }) },
      { label: 'HSN/SAC Summary - 12' }
    )
    const rows = effectiveHsnOutward.map((h) => ({
      cells: [
        h.hsn,
        h.description || '—',
        h.uqc || '—',
        h.quantity || '—',
        h.count || '',
        formatAmount(h.total_value),
        `${Number(h.tax_rate || 0).toFixed(2)}%`,
        formatAmount(h.taxable),
        formatAmount(h.igst),
        formatAmount(h.cgst),
        formatAmount(h.sgst),
        formatAmount(h.cess),
        formatAmount(h.tax),
      ],
      open: openRoute('/reports/statutory/gst/vouchers', {
        k: 'hsn',
        hsn: h.hsn,
        ...(h.description && { desc: h.description }),
        ...(month && { m: month }),
      }),
    }))
    body = (
      <StatutoryTable
        head={[
          'HSN/SAC',
          'Description',
          'UQC',
          'Quantity',
          'Vouchers',
          'Total Value',
          'Tax Rate',
          'Taxable Amount',
          'IGST',
          'CGST',
          'SGST/UTGST',
          'Cess',
          'Tax Amount',
        ]}
        rows={rows}
      />
    )
  } else if (screen === 'gstr1-documents') {
    title = 'GSTR-1: Document Summary - 13'
    backFallback = buildStatutoryUrl('/reports/statutory/gst/gstr-1', { from, to, m: month })
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) },
      { label: 'GSTR-1', to: buildStatutoryUrl('/reports/statutory/gst/gstr-1', { from, to, m: month }) },
      { label: 'Document Summary - 13' }
    )
    const rows = effectiveDocuments.map((d) => ({
      cells: [d.nature, d.sr_from || '—', d.sr_to || '—', d.total, d.cancelled, d.net_issued],
      open: openRoute('/reports/statutory/gst/vouchers', {
        k: 'doc',
        nature: d.nature,
        ...(month && { m: month }),
      }),
    }))
    body = (
      <>
        <div className="st-meta-grid">
          <div className="st-meta-item">
            <span>GST Registration</span>
            <strong>{companyInfo.gstin || 'Not available'}</strong>
          </div>
        </div>
        <StatutoryTable
          head={['Nature of Document', 'Sr. No. From', 'Sr. No. To', 'Total Number', 'Cancelled', 'Net Issued']}
          rows={rows}
        />
      </>
    )
  } else if (screen === 'gstr3b') {
    title = 'GSTR-3B'
    backFallback = buildStatutoryUrl('/reports/statutory/gst', menuDateParams)
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) },
      { label: 'GSTR-3B' }
    )
    body = <Gstr3bView scoped={scoped} company={companyInfo} companyFy={companyFy} month={month} openRoute={openRoute} />
  } else if (screen === 'annual') {
    title = 'Annual Computation'
    backFallback = buildStatutoryUrl('/reports/statutory/gst', menuDateParams)
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) },
      { label: 'Annual Computation' }
    )
    body = (
      <AnnualComputationView
        scoped={scoped}
        company={companyInfo}
        companyFy={companyFy}
        hsnOutward={effectiveHsnOutward}
        hsnInward={effectiveHsnInward}
        month={month}
        openRoute={openRoute}
      />
    )
  } else if (screen === 'annual-summary' && item) {
    title = `Annual Computation Summary: ${item.label}`
    const parentItem = ANNUAL_PARENT_BY_KEY.get(item.key)
    const annualUrl = buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to, m: month })
    const parentUrl = parentItem
      ? buildStatutoryUrl('/reports/statutory/gst/annual-computation/summary', { from, to, k: parentItem.key, ...(month && { m: month }) })
      : null
    backFallback = parentUrl || annualUrl
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) },
      { label: 'Annual Computation', to: annualUrl },
      ...(parentItem ? [{ label: parentItem.label, to: parentUrl }] : []),
      { label: item.label }
    )
    body = (
      <StatutoryTable
        head={moneyHead}
        rows={(item.children || []).map((c) =>
          line(
            c.label,
            scoped.filter((v) => (c.requireRelevant === false || isGstr3bRelevant(v)) && !v.issue && c.match(v)),
            openRoute(
              c.children
                ? '/reports/statutory/gst/annual-computation/summary'
                : '/reports/statutory/gst/annual-computation/monthly',
              { k: c.key, ...(month && { m: month }) }
            ),
            Boolean(c.positive)
          )
        )}
      />
    )
  } else if (screen === 'annual-monthly' && item) {
    title = `Monthly Summary: ${item.label}`
    const parentItem = ANNUAL_PARENT_BY_KEY.get(item.key)
    const annualUrl = buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to })
    const parentUrl = parentItem
      ? buildStatutoryUrl('/reports/statutory/gst/annual-computation/summary', { from, to, k: parentItem.key })
      : null
    backFallback = parentUrl || annualUrl
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) },
      { label: 'Annual Computation', to: annualUrl },
      ...(parentItem ? [{ label: parentItem.label, to: parentUrl }] : []),
      { label: item.label }
    )
    body = (
      <StatutoryTable
        head={moneyHead}
        rows={monthsBetween(data?.from_date || from, data?.to_date || to).map((m) =>
          line(
            monthName(m),
            all.filter((v) =>
              inMonth(v, m) &&
              (item.requireRelevant === false || isGstr3bRelevant(v)) &&
              !v.issue &&
              item.match(v)
            ),
            openRoute('/reports/statutory/gst/vouchers', { k: key, m }),
            Boolean(item.positive)
          )
        )}
      />
    )
  } else if (screen === 'annual-hsn') {
    const isInward = key === 'inward'
    const hsnRows = isInward ? effectiveHsnInward : effectiveHsnOutward
    const hsnSubheading = isInward ? 'HSN/SAC Summary (Inward Supplies)' : 'HSN/SAC Summary (Outward Supplies)'
    title = isInward ? 'Annual Computation - HSN/SAC Summary (Inward)' : 'Annual Computation - HSN/SAC Summary (Outward)'
    backFallback = buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to, m: month })
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) },
      { label: 'Annual Computation', to: buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to, m: month }) },
      { label: hsnSubheading }
    )
    body = (
      <>
        <div className="st-meta-grid">
          <div className="st-meta-item">
            <span>GST Registration</span>
            <strong>{companyInfo.gstin || companyFy?.gstin || 'Not available'}</strong>
          </div>
          <div className="st-meta-item">
            <span>Summary</span>
            <strong>{hsnSubheading}</strong>
          </div>
        </div>
        <StatutoryTable
          head={[
            'Particulars',
            'Total Amount',
            'Taxable Amount',
            'IGST',
            'CGST',
            'SGST/UTGST',
            'Cess',
            'Tax Amount',
          ]}
          rows={hsnRows.map((h) => ({
            cells: [
              h.description && h.description !== h.hsn ? `${h.hsn} — ${h.description}` : h.hsn,
              formatAmount(h.total_value),
              formatAmount(h.taxable),
              formatAmount(h.igst),
              formatAmount(h.cgst),
              formatAmount(h.sgst),
              formatAmount(h.cess),
              formatAmount(h.tax),
            ],
            open: openRoute('/reports/statutory/gst/vouchers', {
              k: 'hsn',
              hsn: h.hsn,
              ...(h.description && { desc: h.description }),
              ...(month && { m: month }),
            }),
          }))}
        />
      </>
    )
  } else if (screen === 'vouchers') {
    const party = params.get('party')
    const pos = params.get('pos')
    const hsn = params.get('hsn')
    const desc = params.get('desc')
    const nature = params.get('nature')

    const isGstr1Section = GSTR1.some((s) => s.key === key)
    const isGstr3bSection = isGstr3bSectionKey(key)

    const special = {
      all: (v) => v.relevant && !v.issue,
      inward: (v) => v.relevant && !v.outward,
      uncertain: (v) => v.relevant && Boolean(v.issue),
      'not-relevant': (v) => !isGstr3bRelevant(v),
      'uncertain-gstr1': (v) => isGstr1Relevant(v) && Boolean(v.issue),
      'gstr1-included': (v) => isGstr1Relevant(v) && !v.issue,
      'gstr1-not-relevant': (v) => !isGstr1Relevant(v),
      hsn: (v) => (hsn ? matchHsnVoucher(v, hsn, desc) : false),
      doc: (v) => (nature ? matchDocumentVoucher(v, nature) : false),
    }
    const specialTitle = {
      all: 'Included in Return vouchers',
      inward: 'Inward supplies (books)',
      uncertain: 'Uncertain transactions',
      'not-relevant': 'Not relevant for this return',
      'uncertain-gstr1': 'GSTR-1 Uncertain transactions',
      'gstr1-included': 'GSTR-1 Included vouchers',
      'gstr1-not-relevant': 'Not relevant for GSTR-1',
      hsn: hsn ? `HSN/SAC ${hsn}${desc ? ` — ${desc}` : ''}` : 'HSN/SAC Vouchers',
      doc: nature || 'Documents Issued',
    }
    const match = item
      ? (v) => {
          if (isGstr1Section && !isGstr1Relevant(v)) return false
          if (isGstr3bSection && item.requireRelevant !== false && !isGstr3bRelevant(v)) return false
          if (ANNUAL_ITEM_KEYS.has(item.key) && item.requireRelevant !== false && !isGstr3bRelevant(v)) return false
          return !v.issue && item.match(v)
        }
      : special[key] || (() => false)

    const sub = params.get('sub')

    const list = scoped.filter(
      (v) =>
        match(v) &&
        (party === null || (v.party || '(no party)') === party) &&
        (pos === null || (v.place_of_supply || 'Not specified') === pos) &&
        (sub === null || key !== 'nil-rated' || matchNilRatedBucket(v, sub))
    )

    const nilSubLabel =
      key === 'nil-rated' && sub
        ? NIL_RATED_BUCKETS.find((b) => b.key === sub)?.label || sub
        : ''
    const sectionLabel = item?.label || specialTitle[key] || 'Voucher Register'
    const drillLabel = party || pos || nilSubLabel || ''
    title = `Voucher Register: ${drillLabel ? `${sectionLabel} — ${drillLabel}` : sectionLabel}`

    breadcrumbs.push({ label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', menuDateParams) })

    if (isGstr1Section) {
      const gstr1Url = buildStatutoryUrl('/reports/statutory/gst/gstr-1', { from, to, m: month })
      breadcrumbs.push({ label: 'GSTR-1', to: gstr1Url })
      if (!item.register && drillLabel) {
        const summaryUrl = buildStatutoryUrl('/reports/statutory/gst/gstr-1/summary', { from, to, k: key, m: month })
        breadcrumbs.push({ label: item.label, to: summaryUrl }, { label: drillLabel })
        backFallback = summaryUrl
      } else {
        breadcrumbs.push({ label: item.label })
        backFallback = gstr1Url
      }
    } else if (key === 'hsn') {
      const hsnUrl = buildStatutoryUrl('/reports/statutory/gst/gstr-1/hsn', { from, to, m: month })
      breadcrumbs.push(
        { label: 'GSTR-1', to: buildStatutoryUrl('/reports/statutory/gst/gstr-1', { from, to, m: month }) },
        { label: 'HSN/SAC Summary - 12', to: hsnUrl },
        { label: specialTitle.hsn }
      )
      backFallback = hsnUrl
    } else if (key === 'doc') {
      const docUrl = buildStatutoryUrl('/reports/statutory/gst/gstr-1/documents', { from, to, m: month })
      breadcrumbs.push(
        { label: 'GSTR-1', to: buildStatutoryUrl('/reports/statutory/gst/gstr-1', { from, to, m: month }) },
        { label: 'Document Summary - 13', to: docUrl },
        { label: specialTitle.doc }
      )
      backFallback = docUrl
    } else if (key === 'gstr1-included' || key === 'gstr1-not-relevant' || key === 'uncertain-gstr1') {
      const gstr1Url = buildStatutoryUrl('/reports/statutory/gst/gstr-1', { from, to, m: month })
      breadcrumbs.push({ label: 'GSTR-1', to: gstr1Url }, { label: sectionLabel })
      backFallback = gstr1Url
    } else if (isGstr3bSection || key === 'all' || key === 'uncertain' || key === 'not-relevant') {
      const gstr3bUrl = buildStatutoryUrl('/reports/statutory/gst/gstr-3b', { from, to, m: month })
      const groupLabel = getGstr3bGroupLabel(key)
      breadcrumbs.push({ label: 'GSTR-3B', to: gstr3bUrl })
      if (groupLabel) breadcrumbs.push({ label: groupLabel })
      breadcrumbs.push({ label: sectionLabel })
      backFallback = gstr3bUrl
    } else if (key === 'inward') {
      const trackUrl = buildStatutoryUrl('/reports/statutory/gst/track', { from, to })
      breadcrumbs.push({ label: 'Track GST Return Activities', to: trackUrl }, { label: sectionLabel })
      backFallback = trackUrl
    } else {
      const annualUrl = buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to })
      const monthlyUrl = month
        ? buildStatutoryUrl('/reports/statutory/gst/annual-computation/monthly', { from, to, k: key })
        : null
      breadcrumbs.push({ label: 'Annual Computation', to: annualUrl })
      if (monthlyUrl) {
        breadcrumbs.push({ label: sectionLabel, to: monthlyUrl }, { label: monthName(month) })
        backFallback = monthlyUrl
      } else {
        breadcrumbs.push({ label: sectionLabel })
        backFallback = annualUrl
      }
    }

    const openVoucher = (v) => {
      const vp = new URLSearchParams({
        voucher_type: v.type,
        voucher_number: v.number,
      })
      if (v.date) vp.set('date', v.date)
      if (v.party) vp.set('ledger_name', v.party)
      navigate(`/reports/voucher?${vp.toString()}`)
    }

    const isAnnualVoucherScreen = ANNUAL_ITEM_KEYS.has(key)
    if (isAnnualVoucherScreen) {
      title = `Annual Computation - Voucher Register: ${sectionLabel}`
    }
    const registerTable = isGstr3bSection
      ? buildGstr3bRegisterTable(key, list, { openVoucher })
      : buildVoucherRegisterTable(key, list, { hsn, openVoucher, isAnnual: isAnnualVoucherScreen })
    body = isAnnualVoucherScreen ? (
      <>
        <div className="st-meta-grid">
          <div className="st-meta-item">
            <span>GST Registration</span>
            <strong>{companyInfo.gstin || companyFy?.gstin || 'Not available'}</strong>
          </div>
          <div className="st-meta-item">
            <span>Vouchers of</span>
            <strong>{sectionLabel}</strong>
          </div>
        </div>
        <StatutoryTable head={registerTable.head} rows={registerTable.rows} pageSize={25} />
      </>
    ) : (
      <StatutoryTable head={registerTable.head} rows={registerTable.rows} pageSize={25} />
    )
  }

  const exportButtons =
    screen === 'gstr1' ? (
      <ExportButtons
        basePath="/reports/gst/gstr1/export"
        params={{ from_date: from, to_date: to, ...(month ? { month } : {}) }}
        filenameBase="gstr1_return"
        disabled={!from || !to}
      />
    ) : screen === 'annual' ? (
      <ExportButtons
        basePath="/reports/gst/annual/export"
        params={{ from_date: from, to_date: to }}
        filenameBase="gst_annual_computation"
        disabled={!from || !to}
      />
    ) : screen === 'tds' ? (
      <ExportButtons
        basePath="/reports/tds/export"
        params={{ from_date: from, to_date: to }}
        filenameBase="tds_statutory_report"
        disabled={!from || !to}
      />
    ) : screen === 'msme-form1' ? (
      <ExportButtons
        basePath="/reports/msme/export"
        params={{ from_date: from, to_date: to, scope: 'form1' }}
        filenameBase="msme_form_1_annexure"
        disabled={!from || !to}
      />
    ) : screen === 'msme-party-details' ? (
      <ExportButtons
        basePath="/reports/msme/export"
        params={{ from_date: from, to_date: to, scope: 'party_details', mode: msmeMode, ...(msmeGroup ? { group: msmeGroup } : {}), ...(msmeLedger ? { ledger: msmeLedger } : {}) }}
        filenameBase="msme_party_details"
        disabled={!from || !to}
      />
    ) : null

  return (
    <div className="statutory-page">
      <PageHeader
        title={title}
        subtitle="Statutory reports from TallyPrime"
        backFallback={backFallback}
        actions={
          <div className="st-header-actions">
            {!isMenu && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleRefresh}
                disabled={loading}
                title="Refresh live data from Tally"
              >
                <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
                <span>Refresh</span>
              </button>
            )}
            {exportButtons}
          </div>
        }
      />

      {breadcrumbs.length > 1 && (
        <nav className="st-breadcrumbs" aria-label="Statutory report breadcrumbs">
          {breadcrumbs.map((crumb, idx) => (
            <span key={crumb.label} className="st-crumb">
              {idx > 0 && <ChevronRight size={14} aria-hidden="true" />}
              {crumb.to && idx < breadcrumbs.length - 1 ? (
                <Link to={crumb.to}>{crumb.label}</Link>
              ) : (
                <span>{crumb.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}

      <Card title="Period">
        <form key={`${from}-${to}`} className="ledger-filters" onSubmit={applyPeriod}>
          <div className="form-field form-field--date">
            <label htmlFor="statutory-from">From Date</label>
            <input id="statutory-from" type="date" name="from" required defaultValue={from} />
          </div>
          <div className="form-field form-field--date">
            <label htmlFor="statutory-to">To Date</label>
            <input id="statutory-to" type="date" name="to" required defaultValue={to} />
          </div>
          <button type="submit" className="btn">
            Apply
          </button>
          <FinancialYearPresets from={from} to={to} onSelect={applyPreset} />
          {month && !isTds && (
            <span className="st-month-note">
              Showing {monthName(month)}{' '}
              <button
                type="button"
                className="st-clear-month"
                onClick={() => updateCurrentPeriod({ from, to, clearMonth: true })}
              >
                (Show full period)
              </button>
            </span>
          )}
        </form>
      </Card>

      {error ? (
        <ErrorMessage message={error} />
      ) : loading && !isMenu ? (
        <Loader />
      ) : isMenu ? (
        body
      ) : (
        <Card>{body}</Card>
      )}
    </div>
  )
}
