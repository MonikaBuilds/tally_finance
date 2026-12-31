import StatutoryTable from './StatutoryTable'
import { buildStatutoryUrl, formatAmount, formatDay } from './gstUtils'

const AMOUNT_FIELDS = ['taxable', 'igst', 'cgst', 'sgst', 'cess', 'tax', 'invoice']
const PARTY_AMOUNT_FIELDS = ['taxable', 'igst', 'cgst', 'sgst', 'cess', 'tax']

const formatMoney = (row, fields = AMOUNT_FIELDS) =>
  fields.map((f) => formatAmount(row?.[f]))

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

function findSection(sections, sectionKey, subKey) {
  const primary = (sections || []).find((s) => s.key === sectionKey)
  if (!primary) return null
  if (subKey && Array.isArray(primary.children)) {
    return primary.children.find((c) => c.key === subKey) || null
  }
  return primary
}

function matchVoucherToSection(reconType, sectionKey, subKey, v) {
  const reconStatus = v.recon_status || 'Unreconciled'
  if (reconStatus === 'Uncertain') return false
  const note = v.base === 'Credit Note' || v.base === 'Debit Note'
  const exp = v.outward && v.country !== '' && v.country !== 'India'
  const b2b = v.outward && Boolean(v.gstin) && !exp
  const b2c = v.outward && !v.gstin && !exp
  const large = b2c && !note && (v.igst || 0) > 0 && (v.invoice || 0) > 100000
  const sez = String(v.reg_type || '').toLowerCase().includes('sez')

  if (reconType === 'gstr1') {
    const map = {
      b2b: b2b && !note && !v.is_nil_exempt && !v.amended,
      b2cl: large && !v.amended,
      exp: exp && !note && !v.amended,
      cdnr: b2b && note && !v.amended,
      cdnur: b2c && note && !v.amended,
      ab2b: Boolean(v.amended) && b2b && !note,
      ab2cl: Boolean(v.amended) && large,
      aexp: Boolean(v.amended) && exp && !note,
      acdnr: Boolean(v.amended) && b2b && note,
      acdnur: Boolean(v.amended) && b2c && note,
      b2cs: b2c && !note && !large && !v.is_nil_exempt && !v.amended,
      'nil-rated': (() => {
        if (!v.is_nil_exempt) return false
        if (!subKey) return true
        if (subKey === 'inter-reg') return Boolean(v.is_inter_state) && Boolean(v.gstin)
        if (subKey === 'inter-unreg') return Boolean(v.is_inter_state) && !v.gstin
        if (subKey === 'intra-reg') return !v.is_inter_state && Boolean(v.gstin)
        if (subKey === 'intra-unreg') return !v.is_inter_state && !v.gstin
        return true
      })(),
      ab2cs: Boolean(v.amended) && b2c && !note && !large && !v.is_nil_exempt,
      'adv-rec': Boolean(v.is_advance_receipt) && !v.amended,
      'adv-adj': Boolean(v.is_advance_adjustment) && !v.amended,
      'aadv-rec': Boolean(v.amended) && Boolean(v.is_advance_receipt),
      'aadv-adj': Boolean(v.amended) && Boolean(v.is_advance_adjustment),
    }
    return Boolean(map[sectionKey])
  }

  if (reconType === 'gstr2a') {
    const isB2bIn = Boolean(v.gstin) && !v.is_import_goods && !v.is_isd
    const map = {
      b2b: isB2bIn && !note && !v.amended,
      ab2b: isB2bIn && !note && Boolean(v.amended),
      cdn: !v.is_import_goods && !v.is_isd && note && !v.amended,
      acdn: !v.is_import_goods && !v.is_isd && note && Boolean(v.amended),
      isd: Boolean(v.is_isd),
      'imp-overseas': Boolean(v.is_import_goods) && !sez,
      'imp-sez': Boolean(v.is_import_goods) && sez,
      'other-inward':
        !(isB2bIn && !note) &&
        !(!v.is_import_goods && !v.is_isd && note) &&
        !v.is_isd &&
        !v.is_import_goods,
    }
    return Boolean(map[sectionKey])
  }

  if (reconType === 'gstr2b') {
    const targetKey = subKey || sectionKey
    const regularItc = !v.is_rcm && !v.is_isd && !v.is_import_goods && !v.is_itc_reversal && !v.is_itc_ineligible
    const map = {
      'all-other-itc': regularItc,
      b2b: regularItc && !note && !v.amended,
      'b2b-dn': regularItc && note && !v.amended,
      ab2b: regularItc && !note && Boolean(v.amended),
      'ab2b-dn': regularItc && note && Boolean(v.amended),
      'inward-isd': Boolean(v.is_isd),
      'isd-inv': Boolean(v.is_isd) && !note,
      'isd-cn': Boolean(v.is_isd) && note,
      'inward-rcm': Boolean(v.is_rcm) || Boolean(v.is_import_services),
      'rcm-b2b': Boolean(v.is_rcm) && !v.is_import_services,
      'rcm-imps': Boolean(v.is_import_services),
      'import-goods': Boolean(v.is_import_goods),
      'imp-overseas': Boolean(v.is_import_goods) && !sez,
      'imp-sez': Boolean(v.is_import_goods) && sez,
      'part-b-others': Boolean(v.is_itc_reversal),
      'itc-rev': Boolean(v.is_itc_reversal),
      'ineligible-itc': Boolean(v.is_itc_ineligible),
      'itc-inelig': Boolean(v.is_itc_ineligible),
    }
    return Boolean(map[targetKey])
  }

  return false
}

export default function GstReconciliationReport({
  reconType,
  viewMode,
  data,
  companyFy,
  from,
  to,
  sectionKey,
  subKey,
  partyFilter,
  statusFilter,
  navigate,
}) {
  const company = data?.company || {}
  const gstin = company.gstin || companyFy?.gstin || 'Not available'
  const reconStatusLabel = company.status || '—'
  const lastActivity = company.last_online_activity || '—'
  const statusSummary = data?.status_summary || {}
  const sections = data?.sections || []
  const totals = data?.totals || {}
  const vouchers = data?.vouchers || []

  const basePath =
    reconType === 'gstr1'
      ? '/reports/statutory/gst/gstr-1-reconciliation'
      : reconType === 'gstr2a'
        ? '/reports/statutory/gst/gstr-2a-reconciliation'
        : '/reports/statutory/gst/gstr-2b-reconciliation'

  const goSummary = (sec, sub) => () =>
    navigate(
      buildStatutoryUrl(`${basePath}/summary`, {
        from,
        to,
        section: sec,
        ...(sub ? { sub } : {}),
      })
    )

  const goVouchers = (extra = {}) => () =>
    navigate(
      buildStatutoryUrl(`${basePath}/vouchers`, {
        from,
        to,
        ...extra,
      })
    )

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

  // ------------------------------------------------------------
  // VOUCHER REGISTER VIEW (Level 3 / Status click)
  // ------------------------------------------------------------
  if (viewMode === 'vouchers') {
    const filtered = vouchers.filter((v) => {
      if (statusFilter && v.recon_status !== statusFilter) return false
      if (sectionKey && !matchVoucherToSection(reconType, sectionKey, subKey, v)) return false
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
      'Taxable Amount',
      'IGST',
      'CGST',
      'SGST/UTGST',
      'Cess',
      'Tax Amount',
      'Invoice Amount',
      'Status',
      ...(statusFilter === 'Uncertain' ? ['Correction Needed'] : []),
    ]

    const rows = filtered.map((v) => ({
      cells: [
        formatDay(v.date),
        v.party || v.particulars || '—',
        v.gstin || '—',
        v.place_of_supply || '—',
        v.type || '',
        v.number || '',
        ...AMOUNT_FIELDS.map((f) => formatAmount(v[f])),
        v.tally_recon_status || v.recon_status || '',
        ...(statusFilter === 'Uncertain' ? [v.issue || 'Marked uncertain in Tally'] : []),
      ],
      open: v.type && v.number ? () => openVoucher(v) : undefined,
    }))

    return (
      <div className="native-gst-report">
        <div className="st-meta-grid">
          <div className="st-meta-item">
            <span>GST Registration</span>
            <strong>{`${gstin} (Comparison of Books & Portal Values)`}</strong>
          </div>
          {partyFilter && (
            <div className="st-meta-item">
              <span>Party</span>
              <strong>{partyFilter}</strong>
            </div>
          )}
          {statusFilter && (
            <div className="st-meta-item">
              <span>Status Filter</span>
              <strong>{statusFilter}</strong>
            </div>
          )}
        </div>
        <StatutoryTable head={head} rows={rows} pageSize={25} />
      </div>
    )
  }

  // ------------------------------------------------------------
  // SUMMARY DRILL-DOWN VIEW (Level 1 / Level 2)
  // ------------------------------------------------------------
  if (viewMode === 'summary') {
    const selected = findSection(sections, sectionKey, subKey)
    const isGroupLevel = Boolean(selected && Array.isArray(selected.children))

    if (!selected) {
      return (
        <div className="native-gst-report">
          <p className="empty-state">Selected reconciliation section was not found for this period.</p>
        </div>
      )
    }

    if (isGroupLevel) {
      const childRows = [
        ...selected.children.map((child) => ({
          cells: [
            child.label,
            child.voucher_count || '',
            ...formatMoney(child),
            child.status || '',
          ],
          open: goSummary(selected.key, child.key),
        })),
        {
          cells: [
            'Total',
            selected.voucher_count || '',
            ...formatMoney(selected),
            selected.status || '',
          ],
          total: true,
        },
      ]

      return (
        <div className="native-gst-report">
          <div className="st-meta-grid">
            <div className="st-meta-item">
              <span>GST Registration</span>
              <strong>{`${gstin} (Comparison of Books & Portal Values)`}</strong>
            </div>
            <div className="st-meta-item">
              <span>Details of</span>
              <strong>{selected.label}</strong>
            </div>
          </div>
          <StatutoryTable
            head={[
              'Particulars',
              'Voucher Count',
              'Taxable Amount',
              'IGST',
              'CGST',
              'SGST/UTGST',
              'Cess',
              'Tax Amount',
              'Invoice Amount',
              'Status',
            ]}
            rows={childRows}
          />
        </div>
      )
    }

    if (selected.key === 'nil-rated' && Array.isArray(selected.nil_summary)) {
      const nilRows = [
        { cells: ['Nil Rated Summary', '', '', '', ''], section: true },
        ...selected.nil_summary.map((item) => ({
          cells: [
            item.label,
            formatAmount(item.nil_rated),
            formatAmount(item.exempted),
            formatAmount(item.non_gst),
            item.status || '',
          ],
          open: item.voucher_count
            ? goVouchers({ section: 'nil-rated', sub: item.key })
            : undefined,
        })),
      ]

      return (
        <div className="native-gst-report">
          <div className="st-meta-grid">
            <div className="st-meta-item">
              <span>GST Registration</span>
              <strong>{`${gstin} (Comparison of Books & Portal Values)`}</strong>
            </div>
            <div className="st-meta-item">
              <span>Details of</span>
              <strong>{selected.label}</strong>
            </div>
          </div>
          <StatutoryTable
            head={['Particulars', 'Nil Rated', 'Exempted', 'Non-GST', 'GST Status']}
            rows={nilRows}
          />
        </div>
      )
    }

    if (selected.key === 'hsn-summary') {
      const hsnRows = (selected.hsn_rows || []).map((h) => ({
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
      }))

      return (
        <div className="native-gst-report">
          <div className="st-meta-grid">
            <div className="st-meta-item">
              <span>GST Registration</span>
              <strong>{`${gstin} (Comparison of Books & Portal Values)`}</strong>
            </div>
            <div className="st-meta-item">
              <span>Details of</span>
              <strong>{selected.label}</strong>
            </div>
          </div>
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
            rows={hsnRows}
          />
        </div>
      )
    }

    const parties = selected.parties || []
    const partyTotals = sumRows(parties, PARTY_AMOUNT_FIELDS)
    const partyRows = [
      ...parties.map((p) => ({
        cells: [
          p.particulars || p.party_name,
          p.party_name,
          p.voucher_count || '',
          ...formatMoney(p, PARTY_AMOUNT_FIELDS),
        ],
        open: goVouchers({
          section: sectionKey,
          ...(subKey ? { sub: subKey } : {}),
          party: p.party_name,
        }),
      })),
      ...(parties.length > 0
        ? [
            {
              cells: [
                'Total',
                '',
                partyTotals.voucher_count || '',
                ...formatMoney(partyTotals, PARTY_AMOUNT_FIELDS),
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
            <span>GST Registration</span>
            <strong>{`${gstin} (Comparison of Books & Portal Values)`}</strong>
          </div>
          <div className="st-meta-item">
            <span>Details of</span>
            <strong>{selected.label}</strong>
          </div>
        </div>
        <StatutoryTable
          head={[
            'Particulars',
            'Party Name',
            'Voucher Count',
            'Taxable Amount',
            'IGST',
            'CGST',
            'SGST/UTGST',
            'Cess',
            'Tax Amount',
          ]}
          rows={partyRows}
        />
      </div>
    )
  }

  // ------------------------------------------------------------
  // MAIN RECONCILIATION RETURN VIEW
  // ------------------------------------------------------------
  const statusRows = [
    {
      cells: ['Reconciled', statusSummary.reconciled_count || ''],
      open: goVouchers({ status: 'Reconciled' }),
    },
    {
      cells: ['Unreconciled', statusSummary.unreconciled_count || ''],
      open: goVouchers({ status: 'Unreconciled' }),
    },
    {
      cells: ['Uncertain Transactions (Corrections needed)', statusSummary.uncertain_count || ''],
      open: goVouchers({ status: 'Uncertain' }),
    },
  ]

  const countColLabel = reconType === 'gstr1' ? 'Vch Count (Summary)' : 'Voucher Count'
  const returnHead = [
    'Particulars',
    countColLabel,
    'Taxable Amount',
    'IGST',
    'CGST',
    'SGST/UTGST',
    'Cess',
    'Tax Amount',
    'Invoice Amount',
    'Status',
  ]

  let returnRows = []
  if (reconType === 'gstr2b') {
    const partsOrder = [
      'Input Tax Credit Available - Part A',
      'Reversal of Available ITC (Purchase Return) - Part B',
      'Input Tax Credit Unavailable - Part A',
    ]
    for (const partName of partsOrder) {
      const partSections = sections.filter((s) => s.part === partName)
      if (!partSections.length) continue
      returnRows.push({ cells: [partName, '', '', '', '', '', '', '', '', ''], section: true })
      for (const s of partSections) {
        returnRows.push({
          cells: [s.label, s.voucher_count || '', ...formatMoney(s), s.status || ''],
          open: goSummary(s.key),
        })
      }
      if (partName === 'Reversal of Available ITC (Purchase Return) - Part B') {
        const availableRows = sections.filter((s) => s.part === 'Input Tax Credit Available - Part A')
        const availSums = sumRows(availableRows)
        returnRows.push({
          cells: [
            'Total Available ITC',
            availSums.voucher_count || '',
            ...formatMoney(availSums),
            '',
          ],
          total: true,
        })
      }
    }
  } else {
    returnRows = [
      ...sections.map((s) => ({
        cells: [s.label, s.voucher_count || '', ...formatMoney(s), s.status || ''],
        open: goSummary(s.key),
      })),
      {
        cells: [
          'Total',
          totals.voucher_count || '',
          ...formatMoney(totals),
          totals.status || '',
        ],
        total: true,
      },
    ]
  }

  return (
    <div className="native-gst-report">
      <div className="st-meta-grid">
        <div className="st-meta-item">
          <span>GST Registration</span>
          <strong>{gstin}</strong>
        </div>
        <div className="st-meta-item">
          <span>Status</span>
          <strong>{reconStatusLabel}</strong>
        </div>
        <div className="st-meta-item">
          <span>Last online GST activity</span>
          <strong>{lastActivity}</strong>
        </div>
      </div>

      <StatutoryTable head={['Particulars', 'Voucher Count']} rows={statusRows} />

      <h3 className="st-subheading" style={{ marginTop: 18 }}>
        Return View (Comparison of Books &amp; Portal Values)
      </h3>
      <StatutoryTable head={returnHead} rows={returnRows} />
    </div>
  )
}
