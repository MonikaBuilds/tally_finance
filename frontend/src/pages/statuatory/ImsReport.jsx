import StatutoryTable from './StatutoryTable'
import { buildStatutoryUrl, formatAmount, formatDay } from './gstUtils'

const AMOUNT_FIELDS = ['taxable', 'igst', 'cgst', 'sgst', 'cess', 'tax', 'invoice']
const IMPG_AMOUNT_FIELDS = ['taxable', 'igst', 'cess', 'tax', 'invoice']
const IMPG_SECTIONS = new Set(['impg', 'impga', 'impgsez', 'impgseza'])
const BASE_PATH = '/reports/statutory/gst/ims'

const formatMoney = (row, fields = AMOUNT_FIELDS) => fields.map((f) => formatAmount(row?.[f]))

function sumRows(list, fields = AMOUNT_FIELDS) {
  const totals = Object.fromEntries(fields.map((f) => [f, 0]))
  let count = 0
  for (const r of list) {
    count += Number(r.voucher_count || 0)
    for (const f of fields) {
      totals[f] += Number(r[f] || 0)
    }
  }
  return { voucher_count: count, ...totals }
}

function matchVoucherToSection(sectionKey, v) {
  if (v.ims_action === 'Uncertain') return false
  const isB2b = Boolean(v.gstin) && !v.is_import_goods
  const isCn = v.base === 'Credit Note'
  const isDn = v.base === 'Debit Note'
  const isInv = !isCn && !isDn
  const isImpgSez =
    Boolean(v.is_import_goods) &&
    (`${v.reg_type || ''} ${v.nature_of_txn || ''}`.toLowerCase().includes('sez'))
  const isImpgOverseas = Boolean(v.is_import_goods) && !isImpgSez

  const map = {
    b2b: isB2b && isInv && !v.amended,
    b2ba: isB2b && isInv && Boolean(v.amended),
    'b2b-cn': isB2b && isCn && !v.amended,
    'b2b-cna': isB2b && isCn && Boolean(v.amended),
    'b2b-dn': isB2b && isDn && !v.amended,
    'b2b-dna': isB2b && isDn && Boolean(v.amended),
    impg: isImpgOverseas && !v.amended,
    impga: isImpgOverseas && Boolean(v.amended),
    impgsez: isImpgSez && !v.amended,
    impgseza: isImpgSez && Boolean(v.amended),
  }
  return Boolean(map[sectionKey])
}

export default function ImsReport({
  viewMode,
  data,
  companyFy,
  from,
  to,
  sectionKey,
  partyFilter,
  actionFilter,
  filingFilter,
  navigate,
}) {
  const company = data?.company || {}
  const gstin = company.gstin || companyFy?.gstin || 'Not available'
  const currentView = company.current_view || 'Default IMS View'
  const statusLabel = company.status || '—'
  const actionSummary = data?.action_summary || {}
  const filedSummary = actionSummary.filed_by_supplier || {}
  const yetToFileSummary = actionSummary.yet_to_be_filed_by_supplier || {}
  const sections = data?.sections || []
  const totals = data?.totals || {}
  const vouchers = data?.vouchers || []

  const goSummary = (sec) => () =>
    navigate(buildStatutoryUrl(`${BASE_PATH}/summary`, { from, to, section: sec }))

  const goVouchers = (extra = {}) => () =>
    navigate(buildStatutoryUrl(`${BASE_PATH}/vouchers`, { from, to, ...extra }))

  const openVoucher = (v) => {
    if (!v?.type || !v?.number) return
    const vp = new URLSearchParams({
      voucher_type: v.type,
      voucher_number: v.number,
    })
    if (v.date) vp.set('date', v.date)
    if (v.party) vp.set('ledger_name', v.party)
    navigate(`/reports/voucher?${vp.toString()}`)
  }

  if (viewMode === 'vouchers') {
    const filtered = vouchers.filter((v) => {
      if (filingFilter && v.ims_filing_status !== filingFilter) return false
      if (actionFilter && v.ims_action_state !== actionFilter && v.ims_action !== actionFilter) return false
      if (sectionKey && !matchVoucherToSection(sectionKey, v)) return false
      if (partyFilter && (v.party || '(no party)') !== partyFilter) return false
      return true
    })

    const head = [
      'Date',
      'Particulars',
      'GSTIN/UIN',
      'Place of Supply',
      'Vch Type',
      'Vch No.',
      'Doc No.',
      'Doc Date',
      'Taxable Amount',
      'IGST',
      'CGST',
      'SGST/UTGST',
      'Cess',
      'Tax Amount',
      'Invoice Amount',
      'Filing Status',
      'IMS Action',
      'Recon Status',
      'Portal Status',
      'Rejection Reason',
    ]

    const rows = filtered.map((v) => ({
      cells: [
        formatDay(v.date),
        v.party || v.particulars || '—',
        v.gstin || '—',
        v.place_of_supply || '—',
        v.type || '',
        v.number || '',
        v.doc_no || v.reference || '—',
        v.doc_date ? formatDay(v.doc_date) : '—',
        ...formatMoney(v),
        v.ims_filing_status || '—',
        v.tally_ims_action || v.ims_action_state || v.ims_action || 'Action Required',
        v.tally_recon_status || v.recon_status || '—',
        v.portal_status || '—',
        v.rejection_reason || (v.ims_action === 'Uncertain' ? v.issue || 'Uncertain in Tally' : '—'),
      ],
      open: v.type && v.number ? () => openVoucher(v) : undefined,
    }))

    return (
      <div className="native-gst-report">
        <div className="st-meta-grid">
          <div className="st-meta-item">
            <span>GST Registration</span>
            <strong>{gstin}</strong>
          </div>
          {partyFilter && (
            <div className="st-meta-item">
              <span>Party</span>
              <strong>{partyFilter}</strong>
            </div>
          )}
          {filingFilter && (
            <div className="st-meta-item">
              <span>Supplier Filing</span>
              <strong>{filingFilter}</strong>
            </div>
          )}
          {actionFilter && (
            <div className="st-meta-item">
              <span>IMS Action Filter</span>
              <strong>{actionFilter}</strong>
            </div>
          )}
        </div>
        <StatutoryTable head={head} rows={rows} pageSize={25} />
      </div>
    )
  }

  if (viewMode === 'summary') {
    const selected = sections.find((s) => s.key === sectionKey)
    if (!selected) {
      return (
        <div className="native-gst-report">
          <p className="empty-state">Selected IMS section was not found for this period.</p>
        </div>
      )
    }

    if (IMPG_SECTIONS.has(sectionKey)) {
      const sectionVouchers = vouchers.filter((v) => matchVoucherToSection(sectionKey, v))
      const impgTotals = sumRows(sectionVouchers, IMPG_AMOUNT_FIELDS)
      const head = [
        'Date',
        'Particulars',
        'Doc No.',
        'Doc Date',
        'Taxable Amount',
        'IGST',
        'Cess',
        'Tax Amount',
        'Invoice Amount',
      ]

      const rows = [
        ...sectionVouchers.map((v) => ({
          cells: [
            formatDay(v.date),
            v.party || v.particulars || '—',
            v.doc_no || v.reference || v.number || '—',
            v.doc_date ? formatDay(v.doc_date) : '—',
            ...formatMoney(v, IMPG_AMOUNT_FIELDS),
          ],
          open: v.type && v.number ? () => openVoucher(v) : undefined,
        })),
        ...(sectionVouchers.length > 0
          ? [
              {
                cells: ['Total', '', '', '', ...formatMoney(impgTotals, IMPG_AMOUNT_FIELDS)],
                total: true,
              },
            ]
          : []),
      ]

      return (
        <div className="native-gst-report">
          <div className="st-meta-grid">
            <div className="st-meta-item">
              <span>Vouchers of</span>
              <strong>{selected.label}</strong>
            </div>
            <div className="st-meta-item">
              <span>GST Registration</span>
              <strong>{gstin}</strong>
            </div>
          </div>
          <StatutoryTable head={head} rows={rows} pageSize={25} />
        </div>
      )
    }

    const parties = selected.parties || []
    const partyTotals = sumRows(parties)
    const head = [
      'Particulars',
      'GSTIN/UIN',
      'Place of Supply',
      'Voucher Count',
      'Taxable Amount',
      'IGST',
      'CGST',
      'SGST/UTGST',
      'Cess',
      'Tax Amount',
      'Invoice Amount',
      'IMS Status',
    ]

    const rows = [
      ...parties.map((p) => ({
        cells: [
          p.party_name || p.particulars || '—',
          p.gstin || '—',
          p.place_of_supply || '—',
          p.voucher_count || '',
          ...formatMoney(p),
          p.status || '',
        ],
        open: goVouchers({ section: sectionKey, party: p.party_name }),
      })),
      ...(parties.length > 0
        ? [
            {
              cells: [
                'Total',
                '',
                '',
                partyTotals.voucher_count || '',
                ...formatMoney(partyTotals),
                selected.status || '',
              ],
              total: true,
            },
          ]
        : []),
    ]

    return (
      <div className="native-gst-report">
        <div className="st-meta-grid">
          <div className="st-meta-item">
            <span>Section</span>
            <strong>{selected.label}</strong>
          </div>
          <div className="st-meta-item">
            <span>GST Registration</span>
            <strong>{gstin}</strong>
          </div>
        </div>
        <StatutoryTable head={head} rows={rows} pageSize={25} />
      </div>
    )
  }

  // Main IMS Default View matching TallyPrime's IMS Inward Supplies screen
  const topStatusRows = [
    {
      label: 'Total Vouchers',
      count: actionSummary.total_count ?? '',
      section: true,
      open: (actionSummary.total_count ?? 0) > 0 ? goVouchers({}) : undefined,
    },
    {
      label: 'Invoices Filed by Supplier',
      count: filedSummary.total ?? '',
      section: true,
      open: (filedSummary.total ?? 0) > 0 ? goVouchers({ filing: 'Filed' }) : undefined,
    },
    {
      label: '  Action Required',
      count: filedSummary.action_required ?? '',
      open: (filedSummary.action_required ?? 0) > 0 ? goVouchers({ filing: 'Filed', action: 'Action Required' }) : undefined,
    },
    {
      label: '  Action Taken - Ready for Upload',
      count: filedSummary.ready_for_upload ?? '',
      open: (filedSummary.ready_for_upload ?? 0) > 0 ? goVouchers({ filing: 'Filed', action: 'Action Taken - Ready for Upload' }) : undefined,
    },
    {
      label: '  Action Taken - Uploaded',
      count: filedSummary.uploaded ?? '',
      open: (filedSummary.uploaded ?? 0) > 0 ? goVouchers({ filing: 'Filed', action: 'Action Taken - Uploaded' }) : undefined,
    },
    {
      label: 'Invoices Yet to Be Filed by Supplier',
      count: yetToFileSummary.total ?? '',
      section: true,
      open: (yetToFileSummary.total ?? 0) > 0 ? goVouchers({ filing: 'Yet to Be Filed' }) : undefined,
    },
    {
      label: '  Action Required',
      count: yetToFileSummary.action_required ?? '',
      open: (yetToFileSummary.action_required ?? 0) > 0 ? goVouchers({ filing: 'Yet to Be Filed', action: 'Action Required' }) : undefined,
    },
    {
      label: '  Action Taken - Ready for Upload',
      count: yetToFileSummary.ready_for_upload ?? '',
      open: (yetToFileSummary.ready_for_upload ?? 0) > 0 ? goVouchers({ filing: 'Yet to Be Filed', action: 'Action Taken - Ready for Upload' }) : undefined,
    },
    {
      label: '  Action Taken - Uploaded',
      count: yetToFileSummary.uploaded ?? '',
      open: (yetToFileSummary.uploaded ?? 0) > 0 ? goVouchers({ filing: 'Yet to Be Filed', action: 'Action Taken - Uploaded' }) : undefined,
    },
  ]

  const sectionHead = [
    'Particulars',
    'Voucher Count',
    'Taxable Amount',
    'IGST',
    'CGST',
    'SGST/UTGST',
    'Cess',
    'Tax Amount',
    'Invoice Amount',
    'IMS Status',
  ]

  const sectionRows = [
    {
      key: 'ims-return-view-header',
      cells: ['Return View (Comparison of Books & Portal Values)', '', '', '', '', '', '', '', '', ''],
      section: true,
    },
    ...sections.map((sec) => ({
      key: sec.key,
      cells: [
        sec.label,
        sec.voucher_count || '',
        ...formatMoney(sec),
        sec.status || '',
      ],
      open: goSummary(sec.key),
    })),
    {
      key: 'ims-total',
      cells: [
        'Total',
        totals.voucher_count || '',
        ...formatMoney(totals),
        statusLabel === 'No Inward Supplies' ? '' : statusLabel,
      ],
      total: true,
    },
  ]

  return (
    <div className="native-gst-report">
      <div className="st-meta-grid">
        <div className="st-meta-item">
          <span>GST Registration</span>
          <strong>{gstin}</strong>
        </div>
        <div className="st-meta-item">
          <span>Current View</span>
          <strong>{currentView}</strong>
        </div>
      </div>

      <StatutoryTable
        head={['Particulars', 'Voucher Count']}
        rows={topStatusRows.map((item) => ({
          cells: [item.label, item.count === 0 ? '' : String(item.count)],
          section: item.section,
          open: item.open,
        }))}
      />

      <StatutoryTable head={sectionHead} rows={sectionRows} />
    </div>
  )
}
