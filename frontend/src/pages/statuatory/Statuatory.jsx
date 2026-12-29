import { useState } from 'react'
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
import StatutoryTable from './StatutoryTable'
import Gstr1View from './Gstr1View'
import Gstr3bView from './Gstr3bView'
import AnnualComputationView from './AnnualComputationView'
import NativeGstReport, { NATIVE_GST_REPORTS } from './NativeGstReport'
import EInvoiceReport from './EInvoiceReport'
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
  GSTR3B_ITC,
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

const ANNUAL_ITEM_KEYS = new Set(ANNUAL.flatMap((section) => [
  section.key,
  ...(section.children || []).flatMap((child) => [
    child.key,
    ...(child.children || []).map((nested) => nested.key),
  ]),
]))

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
  const [params] = useSearchParams()
  const companyFy = useCompanyFinancialYear()
  const fallbackYear = financialYearRange(0)
  const [refreshTick, setRefreshTick] = useState(0)

  const screen = resolveScreen(location.pathname, params.get('view'))
  const nativeReportKey = location.pathname.replace(/\/+$/, '').split('/').pop()
  const nativeReport = NATIVE_GST_REPORTS[nativeReportKey]
  const key = params.get('k')
  const month = params.get('m')
  const msmeGroup = params.get('group') || ''
  const msmeLedger = params.get('ledger') || ''
  const msmeMode = params.get('mode') || 'incomplete'
  const isAnnualDataRoute = screen === 'annual' || screen.startsWith('annual-') ||
    (screen === 'vouchers' && ANNUAL_ITEM_KEYS.has(key))

  const hasExplicitDates = Boolean(params.get('from') && params.get('to'))
  const periodReady = Boolean(companyFy.ready) || hasExplicitDates

  const from = params.get('from') || companyFy.from || fallbackYear.from
  const to = params.get('to') || companyFy.to || fallbackYear.to

  const apiQuery = new URLSearchParams()
  if (from) apiQuery.set('from_date', from)
  if (to) apiQuery.set('to_date', to)
  if (refreshTick) apiQuery.set('refresh', String(refreshTick))
  if (isAnnualDataRoute) apiQuery.set('force_refresh', 'true')

  const isMenu = screen === 'menu' || screen === 'gst' || screen === 'msme'
  const isTds = screen === 'tds'
  const isMsme = screen.startsWith('msme-')
  const isMsmePartyOnly = screen === 'msme-party-details' || screen === 'msme-party-ledger'
  const msmeQuery = new URLSearchParams(apiQuery)
  if (isMsmePartyOnly) msmeQuery.set('include_bills', 'false')
  // Bump when the response shape changes, so an older browser-cached copy is not reused.
  msmeQuery.set('v', '2')
  const fetchPath =
    isMenu || !periodReady
      ? null
      : isTds
        ? `/reports/tds?${apiQuery}`
        : screen.startsWith('einvoice')
          ? `/reports/gst/einvoice?${apiQuery}`
        : screen === 'native-gst' || screen === 'track'
          ? null
        : isMsme
          ? `/reports/msme?${msmeQuery}`
          : `/reports/gst/vouchers?${apiQuery}`

  const { data, loading, error } = useFetch(fetchPath)

  const openRoute = (pathname, extra = {}) => () => {
    navigate(buildStatutoryUrl(pathname, { from, to, ...extra }))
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
  const money = (list) => MONEY.map((f) => formatAmount(total(list, f)))
  const line = (label, list, open) => ({ cells: [label, list.length || '', ...money(list)], open })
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
    ...GSTR3B_ITC,
    ...GSTR3B_EXTRAS,
    ...ANNUAL.flatMap((s) => [
      s,
      ...(s.children || []),
      ...(s.children || []).flatMap((c) => c.children || []),
    ]),
  ]
  const item = lookup.find((x) => x.key === key)

  let title = 'Statutory Reports'
  let backFallback = '/reports'
  let breadcrumbs = [{ label: 'Statutory Reports', to: buildStatutoryUrl('/reports/statutory', { from, to }) }]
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
    backFallback = buildStatutoryUrl('/reports/statutory', { from, to })
    breadcrumbs.push({ label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) })
    const gstMenu = [
      ['Track GST Return Activities', openRoute('/reports/statutory/gst/track')],
      ['GSTR-1', openRoute('/reports/statutory/gst/gstr-1')],
      ['GSTR-3B', openRoute('/reports/statutory/gst/gstr-3b')],
      ['Annual Computation', openRoute('/reports/statutory/gst/annual-computation')],
      ['e-Invoice', openRoute('/reports/statutory/gst/e-invoice')],
      ['e-Way Bill', openRoute('/reports/statutory/gst/native/eway-bill')],
      ['GSTR-1 Reconciliation', openRoute('/reports/statutory/gst/native/gstr1-reconciliation')],
      ['GSTR-2A Reconciliation', openRoute('/reports/statutory/gst/native/gstr2a-reconciliation')],
      ['GSTR-2B Reconciliation', openRoute('/reports/statutory/gst/native/gstr2b-reconciliation')],
      ['Challan Reconciliation', openRoute('/reports/statutory/gst/native/challan-reconciliation')],
      ['Invoice Management System (IMS)', openRoute('/reports/statutory/gst/native/ims')],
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
    backFallback = buildStatutoryUrl('/reports/statutory/gst', { from, to })
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) },
      { label: 'Track GST Return Activities' }
    )
    body = <NativeGstReport report={NATIVE_GST_REPORTS.track} query={apiQuery.toString()} />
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
    backFallback = screen === 'einvoice' ? buildStatutoryUrl('/reports/statutory/gst', { from, to }) : uncertainUrl
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) },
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
  } else if (screen === 'native-gst' && nativeReport) {
    title = nativeReport.title
    const gstUrl = buildStatutoryUrl('/reports/statutory/gst', { from, to })
    backFallback = gstUrl
    breadcrumbs.push(
      { label: 'GST Reports', to: gstUrl },
      { label: nativeReport.title }
    )
    body = <NativeGstReport report={nativeReport} query={apiQuery.toString()} />
  } else if (screen === 'gstr1') {
    title = 'GSTR-1'
    backFallback = buildStatutoryUrl('/reports/statutory/gst', { from, to })
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) },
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
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) },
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
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) },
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
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) },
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
    backFallback = buildStatutoryUrl('/reports/statutory/gst', { from, to })
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) },
      { label: 'GSTR-3B' }
    )
    body = <Gstr3bView scoped={scoped} company={companyInfo} companyFy={companyFy} month={month} openRoute={openRoute} />
  } else if (screen === 'annual') {
    title = 'Annual Computation'
    backFallback = buildStatutoryUrl('/reports/statutory/gst', { from, to })
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) },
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
    backFallback = buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to, m: month })
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) },
      { label: 'Annual Computation', to: buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to, m: month }) },
      { label: item.label }
    )
    body = (
      <StatutoryTable
        head={moneyHead}
        rows={(item.children || []).map((c) =>
          line(
            c.label,
            scoped.filter(c.match),
            openRoute(
              c.children
                ? '/reports/statutory/gst/annual-computation/summary'
                : '/reports/statutory/gst/annual-computation/monthly',
              { k: c.key, ...(month && { m: month }) }
            )
          )
        )}
      />
    )
  } else if (screen === 'annual-monthly' && item) {
    title = `Monthly Summary: ${item.label}`
    backFallback = buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to })
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) },
      { label: 'Annual Computation', to: buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to }) },
      { label: item.label }
    )
    body = (
      <StatutoryTable
        head={moneyHead}
        rows={monthsBetween(data?.from_date, data?.to_date).map((m) =>
          line(
            monthName(m),
            all.filter((v) =>
              inMonth(v, m) &&
              item.match(v)
            ),
            openRoute('/reports/statutory/gst/vouchers', { k: key, m })
          )
        )}
      />
    )
  } else if (screen === 'annual-hsn') {
    const isInward = key === 'inward'
    const hsnRows = isInward ? effectiveHsnInward : effectiveHsnOutward
    title = isInward ? 'HSN/SAC Summary of Inward Supplies' : 'HSN/SAC Summary of Outward Supplies'
    backFallback = buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to, m: month })
    breadcrumbs.push(
      { label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) },
      { label: 'Annual Computation', to: buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to, m: month }) },
      { label: title }
    )
    body = (
      <StatutoryTable
        head={[
          'HSN/SAC',
          'Description',
          'UQC',
          'Vouchers',
          'Total Value',
          'Taxable Amount',
          'IGST',
          'CGST',
          'SGST/UTGST',
          'Cess',
          'Tax Amount',
        ]}
        rows={hsnRows.map((h) => ({
          cells: [
            h.hsn,
            h.description || '—',
            h.uqc || '—',
            h.count || '',
            formatAmount(h.total_value),
            formatAmount(h.taxable),
            formatAmount(h.igst),
            formatAmount(h.cgst),
            formatAmount(h.sgst),
            formatAmount(h.cess),
            formatAmount(h.tax),
          ],
        }))}
      />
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
          return (ANNUAL_ITEM_KEYS.has(item.key) || !v.issue) && item.match(v)
        }
      : special[key] || (() => false)

    const list = scoped.filter(
      (v) =>
        match(v) &&
        (party === null || (v.party || '(no party)') === party) &&
        (pos === null || (v.place_of_supply || 'Not specified') === pos)
    )

    const sectionLabel = item?.label || specialTitle[key] || 'Voucher Register'
    const drillLabel = party || pos || ''
    title = `Voucher Register: ${drillLabel ? `${sectionLabel} — ${drillLabel}` : sectionLabel}`

    breadcrumbs.push({ label: 'GST Reports', to: buildStatutoryUrl('/reports/statutory/gst', { from, to }) })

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
      const annualUrl = buildStatutoryUrl('/reports/statutory/gst/annual-computation', { from, to, m: month })
      breadcrumbs.push({ label: 'Annual Computation', to: annualUrl }, { label: sectionLabel })
      backFallback = annualUrl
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

    const registerTable = isGstr3bSection
      ? buildGstr3bRegisterTable(key, list, { openVoucher })
      : buildVoucherRegisterTable(key, list, { hsn, openVoucher })
    body = <StatutoryTable head={registerTable.head} rows={registerTable.rows} pageSize={25} />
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
                onClick={() => setRefreshTick(Date.now())}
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
