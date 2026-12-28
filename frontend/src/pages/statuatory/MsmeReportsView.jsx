import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { AlertTriangle, CheckCircle2, ExternalLink, Search } from 'lucide-react'

import StatCard from '../../components/common/StatCard'
import StatutoryTable from './StatutoryTable'
import { buildStatutoryUrl, formatAmount, formatDay } from './gstUtils'

export function filterPartiesForMsme(parties = [], { group = 'All Items', ledger = 'All Items', mode = 'incomplete', query = '' } = {}) {
  const q = query.trim().toLowerCase()
  return parties.filter((p) => {
    if (group && group !== 'All Items' && p.root_group !== group && p.parent !== group) {
      return false
    }
    if (ledger && ledger !== 'All Items' && p.name !== ledger) {
      return false
    }
    if (mode !== 'all' && !p.is_incomplete) {
      return false
    }
    if (q) {
      const hay = [
        p.name,
        p.parent,
        p.root_group,
        p.state,
        p.country,
        p.enterprise_type,
        p.udyam_no,
        p.activity_type,
      ]
        .join(' ')
        .toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

export function MsmeForm1View({ report, from, to, openRoute }) {
  const navigate = useNavigate()
  const [tab, setTab] = useState('pan-wise')
  const [query, setQuery] = useState('')

  const company = report?.company || {}
  const summary = report?.summary || {}
  const panWiseSummary = useMemo(() => report?.pan_wise_summary || [], [report?.pan_wise_summary])
  const annexureRows = useMemo(() => report?.annexure_rows || [], [report?.annexure_rows])
  const allOverdueBills = useMemo(() => report?.all_overdue_bills || [], [report?.all_overdue_bills])
  const supplierSummary = useMemo(() => report?.supplier_summary || [], [report?.supplier_summary])

  const visiblePanRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return panWiseSummary
    return panWiseSummary.filter((s) =>
      [s.party, s.pan, s.udyam_no, s.enterprise_type, s.activity_type]
        .join(' ')
        .toLowerCase()
        .includes(q)
    )
  }, [panWiseSummary, query])

  const filterBills = (list) => {
    const q = query.trim().toLowerCase()
    if (!q) return list
    return list.filter((r) =>
      [r.party, r.pan, r.udyam_no, r.enterprise_type, r.bill_reference, r.status]
        .join(' ')
        .toLowerCase()
        .includes(q)
    )
  }

  const visibleBills = useMemo(
    () => filterBills(tab === 'all-overdue' ? allOverdueBills : annexureRows),
    [tab, annexureRows, allOverdueBills, query]
  )

  const visibleSuppliers = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return supplierSummary
    return supplierSummary.filter((s) =>
      [s.party, s.pan, s.udyam_no, s.enterprise_type, s.activity_type]
        .join(' ')
        .toLowerCase()
        .includes(q)
    )
  }, [supplierSummary, query])

  const openBillOrParty = (r) => {
    if (r.voucher_type && r.voucher_number) {
      const vp = new URLSearchParams({
        voucher_type: r.voucher_type,
        voucher_number: r.voucher_number,
      })
      if (r.bill_date) vp.set('date', r.bill_date)
      if (r.party) vp.set('ledger_name', r.party)
      navigate(`/reports/voucher?${vp.toString()}`)
      return
    }
    openRoute('/reports/statutory/msme/party-details/ledger', { ledger: r.party })()
  }

  const billHead = [
    'Sl. No.',
    'Name of Supplier',
    'PAN',
    'Type of Enterprise',
    'UDYAM Reg No.',
    'Activity Type',
    'Bill / Invoice No.',
    'Bill Date',
    'Due Date',
    'Payment Date',
    'Days Pending / Delay',
    'Principal Amount',
    'Status',
  ]

  const billTableRows = visibleBills.map((r, idx) => ({
    cells: [
      idx + 1,
      r.party || '—',
      r.pan || '—',
      r.enterprise_type || '—',
      r.udyam_no || '—',
      r.activity_type || '—',
      r.bill_reference || '—',
      formatDay(r.bill_date),
      formatDay(r.due_date),
      r.payment_date ? formatDay(r.payment_date) : 'Pending',
      r.days_outstanding ?? 0,
      formatAmount(r.amount),
      r.status || '—',
    ],
    open: () => openBillOrParty(r),
  }))

  if (visibleBills.length > 0) {
    const totalAmt = visibleBills.reduce((sum, r) => sum + (r.amount || 0), 0)
    billTableRows.push({
      cells: ['Total', '', '', '', '', '', `${visibleBills.length} bill(s)`, '', '', '', '', formatAmount(totalAmt), ''],
      total: true,
    })
  }

  const supplierHead = [
    'Sl. No.',
    'Name of Supplier',
    'PAN',
    'Type of Enterprise',
    'UDYAM Reg No.',
    'Activity Type',
    'Bills (> 45 Days)',
    'Pending (> 45 Days)',
    'Paid (> 45 Days)',
    'Total Amount',
  ]

  const supplierTableRows = visibleSuppliers.map((s, idx) => ({
    cells: [
      idx + 1,
      s.party,
      s.pan || '—',
      s.enterprise_type || '—',
      s.udyam_no || '—',
      s.activity_type || '—',
      s.bills,
      formatAmount(s.pending_amount),
      formatAmount(s.paid_delayed_amount),
      formatAmount(s.total_amount),
    ],
    open: openRoute('/reports/statutory/msme/party-details/ledger', { ledger: s.party }),
  }))

  if (visibleSuppliers.length > 0) {
    const sumPending = visibleSuppliers.reduce((acc, s) => acc + (s.pending_amount || 0), 0)
    const sumPaid = visibleSuppliers.reduce((acc, s) => acc + (s.paid_delayed_amount || 0), 0)
    const sumTotal = visibleSuppliers.reduce((acc, s) => acc + (s.total_amount || 0), 0)
    supplierTableRows.push({
      cells: [
        'Total',
        '',
        '',
        '',
        '',
        '',
        visibleSuppliers.reduce((acc, s) => acc + (s.bills || 0), 0),
        formatAmount(sumPending),
        formatAmount(sumPaid),
        formatAmount(sumTotal),
      ],
      total: true,
    })
  }

  return (
    <>
      <div className="st-meta-grid">
        <div className="st-meta-item">
          <span>Company</span>
          <strong>{company.name || '—'}</strong>
        </div>
        <div className="st-meta-item">
          <span>GSTIN</span>
          <strong>{company.gstin || 'Not available'}</strong>
        </div>
        <div className="st-meta-item">
          <span>Period</span>
          <strong>{from && to ? `${formatDay(from)} to ${formatDay(to)}` : '—'}</strong>
        </div>
        <div className="st-meta-item">
          <span>Due On / Credit Days from</span>
          <strong>MSME Credit Period (From Company Features, as per agreement)</strong>
        </div>
        <div className="st-meta-item">
          <span>Allowed Credit Period</span>
          <strong>45 Days (As per MSME Agreement)</strong>
        </div>
        <div className="st-meta-item">
          <span>Micro &amp; Small Suppliers</span>
          <strong>{summary.micro_small_suppliers || 0}</strong>
        </div>
        <div className="st-meta-item">
          <span>Incomplete Party MSME Details</span>
          <strong>
            <button
              type="button"
              className="st-row-link"
              onClick={openRoute('/reports/statutory/msme/party-details')}
            >
              {summary.incomplete_parties || 0} party ledger(s)
            </button>
          </strong>
        </div>
      </div>

      <div className="st-counts-grid">
        <StatCard label="MSME Form 1 Bills (> 45 Days)" value={summary.annexure_count || 0} />
        <StatCard label="Pending > 45 Days" value={`₹ ${formatAmount(summary.overdue_pending_amount) || '0.00'}`} />
        <StatCard label="Paid > 45 Days" value={`₹ ${formatAmount(summary.overdue_paid_amount) || '0.00'}`} />
        <StatCard label="All Creditor Bills > 45 Days" value={summary.all_overdue_45_count || 0} />
      </div>

      {(summary.incomplete_parties || 0) > 0 && (
        <div className="st-msme-banner">
          <span>
            <AlertTriangle size={14} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
            {summary.incomplete_parties} party ledger(s) have incomplete MSME registration details in Tally.
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={openRoute('/reports/statutory/msme/party-details')}
          >
            Open Update Party MSME Details
          </button>
        </div>
      )}

      <div className="st-msme-toolbar">
        <div className="st-msme-tabs" role="tablist" aria-label="MSME Form 1 Annexure views">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'pan-wise'}
            className={`btn btn-sm ${tab === 'pan-wise' ? '' : 'btn-secondary'}`}
            onClick={() => setTab('pan-wise')}
          >
            PAN-wise View ({panWiseSummary.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'annexure'}
            className={`btn btn-sm ${tab === 'annexure' ? '' : 'btn-secondary'}`}
            onClick={() => setTab('annexure')}
          >
            MSME Form 1 Bills ({annexureRows.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'suppliers'}
            className={`btn btn-sm ${tab === 'suppliers' ? '' : 'btn-secondary'}`}
            onClick={() => setTab('suppliers')}
          >
            Supplier Summary ({supplierSummary.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'all-overdue'}
            className={`btn btn-sm ${tab === 'all-overdue' ? '' : 'btn-secondary'}`}
            onClick={() => setTab('all-overdue')}
          >
            All Creditor Bills &gt; 45 Days ({allOverdueBills.length})
          </button>
        </div>
        <div className="form-field" style={{ minWidth: 220 }}>
          <label htmlFor="msme-form1-search">
            <Search size={13} style={{ marginRight: 4, verticalAlign: 'middle' }} />
            Search Supplier / Bill / UDYAM
          </label>
          <input
            id="msme-form1-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter supplier, PAN, UDYAM, bill..."
          />
        </div>
      </div>

      {tab === 'pan-wise' ? (
        <div className="data-table-scroll st-table-scroll">
          <table className="data-table st-msme-grouped-table">
            <thead>
              <tr>
                <th rowSpan={3}>Particulars</th>
                <th rowSpan={3}>PAN/IT No.</th>
                <th colSpan={4} className="st-group-head">Paid Bills</th>
                <th colSpan={4} className="st-group-head">Outstanding Bills</th>
              </tr>
              <tr>
                <th colSpan={2} className="st-group-head">Within Credit Period</th>
                <th colSpan={2} className="st-group-head">After Credit Period</th>
                <th colSpan={2} className="st-group-head">Within Credit Period</th>
                <th colSpan={2} className="st-group-head">After Credit Period</th>
              </tr>
              <tr>
                <th className="is-numeric">No. of Bills</th>
                <th className="is-numeric">Amount</th>
                <th className="is-numeric">No. of Bills</th>
                <th className="is-numeric">Amount</th>
                <th className="is-numeric">No. of Bills</th>
                <th className="is-numeric">Amount</th>
                <th className="is-numeric">No. of Bills</th>
                <th className="is-numeric">Amount</th>
              </tr>
            </thead>
            <tbody>
              {visiblePanRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="empty-state">
                    No MSME supplier transactions found for this period.
                  </td>
                </tr>
              ) : (
                <>
                  {visiblePanRows.map((s) => (
                    <tr
                      key={s.party}
                      className="data-table-row--clickable"
                      onClick={openRoute('/reports/statutory/msme/party-details/ledger', { ledger: s.party })}
                    >
                      <td>
                        <button
                          type="button"
                          className="st-row-link"
                          onClick={(e) => {
                            e.stopPropagation()
                            openRoute('/reports/statutory/msme/party-details/ledger', { ledger: s.party })()
                          }}
                        >
                          {s.party}
                        </button>
                      </td>
                      <td>{s.pan || '—'}</td>
                      <td className="is-numeric">{s.paid_within_count || ''}</td>
                      <td className="is-numeric">{formatAmount(s.paid_within_amount)}</td>
                      <td className="is-numeric">{s.paid_after_count || ''}</td>
                      <td className="is-numeric">{formatAmount(s.paid_after_amount)}</td>
                      <td className="is-numeric">{s.outstanding_within_count || ''}</td>
                      <td className="is-numeric">{formatAmount(s.outstanding_within_amount)}</td>
                      <td className="is-numeric">{s.outstanding_after_count || ''}</td>
                      <td className="is-numeric">{formatAmount(s.outstanding_after_amount)}</td>
                    </tr>
                  ))}
                  <tr className="st-total">
                    <td><strong>Total</strong></td>
                    <td />
                    <td className="is-numeric">
                      <strong>{visiblePanRows.reduce((a, s) => a + (s.paid_within_count || 0), 0)}</strong>
                    </td>
                    <td className="is-numeric">
                      <strong>{formatAmount(visiblePanRows.reduce((a, s) => a + (s.paid_within_amount || 0), 0)) || '0.00'}</strong>
                    </td>
                    <td className="is-numeric">
                      <strong>{visiblePanRows.reduce((a, s) => a + (s.paid_after_count || 0), 0)}</strong>
                    </td>
                    <td className="is-numeric">
                      <strong>{formatAmount(visiblePanRows.reduce((a, s) => a + (s.paid_after_amount || 0), 0)) || '0.00'}</strong>
                    </td>
                    <td className="is-numeric">
                      <strong>{visiblePanRows.reduce((a, s) => a + (s.outstanding_within_count || 0), 0)}</strong>
                    </td>
                    <td className="is-numeric">
                      <strong>{formatAmount(visiblePanRows.reduce((a, s) => a + (s.outstanding_within_amount || 0), 0)) || '0.00'}</strong>
                    </td>
                    <td className="is-numeric">
                      <strong>{visiblePanRows.reduce((a, s) => a + (s.outstanding_after_count || 0), 0)}</strong>
                    </td>
                    <td className="is-numeric">
                      <strong>{formatAmount(visiblePanRows.reduce((a, s) => a + (s.outstanding_after_amount || 0), 0)) || '0.00'}</strong>
                    </td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
      ) : tab === 'suppliers' ? (
        <StatutoryTable head={supplierHead} rows={supplierTableRows} pageSize={25} />
      ) : (
        <StatutoryTable head={billHead} rows={billTableRows} pageSize={25} />
      )}
    </>
  )
}

export function MsmePartyDetailsView({ report, group, ledger, mode, onFilterChange, openRoute }) {
  const [query, setQuery] = useState('')
  const groups = useMemo(() => report?.groups || ['All Items'], [report?.groups])
  const parties = useMemo(() => report?.parties || [], [report?.parties])

  const selectedGroup = group || 'All Items'
  const selectedLedger = ledger || 'All Items'
  const activeMode = mode === 'all' ? 'all' : 'incomplete'

  const ledgersInGroup = useMemo(() => {
    const scoped =
      selectedGroup === 'All Items'
        ? parties
        : parties.filter((p) => p.root_group === selectedGroup || p.parent === selectedGroup)
    return ['All Items', ...scoped.map((p) => p.name)]
  }, [parties, selectedGroup])

  const filtered = useMemo(
    () =>
      filterPartiesForMsme(parties, {
        group: selectedGroup,
        ledger: selectedLedger,
        mode: activeMode,
        query,
      }),
    [parties, selectedGroup, selectedLedger, activeMode, query]
  )

  const totalInGroup = useMemo(() => {
    if (selectedGroup === 'All Items') return parties.length
    return parties.filter((p) => p.root_group === selectedGroup || p.parent === selectedGroup).length
  }, [parties, selectedGroup])

  const incompleteInGroup = useMemo(() => {
    const scoped =
      selectedGroup === 'All Items'
        ? parties
        : parties.filter((p) => p.root_group === selectedGroup || p.parent === selectedGroup)
    return scoped.filter((p) => p.is_incomplete).length
  }, [parties, selectedGroup])

  const head = [
    'Sl. No.',
    'Particulars',
    'Maintain Balance Bill-by-Bill',
    'Default Credit Period',
    'State',
    'Country',
    'Type of Enterprise',
    'UDYAM Reg No.',
    'Activity Type',
  ]

  const rows = filtered.map((p, idx) => ({
    cells: [
      idx + 1,
      p.name,
      p.billwise || '—',
      p.credit_period || '—',
      p.state || '—',
      p.country || '—',
      p.enterprise_type || '—',
      p.udyam_no || '—',
      p.activity_type || '—',
    ],
    open: openRoute('/reports/statutory/msme/party-details/ledger', {
      ledger: p.name,
      ...(selectedGroup !== 'All Items' && { group: selectedGroup }),
      ...(activeMode === 'all' && { mode: 'all' }),
    }),
  }))

  return (
    <>
      <div className="st-msme-toolbar">
        <div className="st-msme-filters">
          <div className="form-field">
            <label htmlFor="msme-group-select">Name of Group</label>
            <select
              id="msme-group-select"
              value={selectedGroup}
              onChange={(e) =>
                onFilterChange({
                  group: e.target.value,
                  ledger: 'All Items',
                  mode: activeMode,
                })
              }
            >
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="msme-ledger-select">Name of Ledger</label>
            <select
              id="msme-ledger-select"
              value={ledgersInGroup.includes(selectedLedger) ? selectedLedger : 'All Items'}
              onChange={(e) =>
                onFilterChange({
                  group: selectedGroup,
                  ledger: e.target.value,
                  mode: activeMode,
                })
              }
            >
              {ledgersInGroup.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="msme-party-search">Filter</label>
            <input
              id="msme-party-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search party, state, UDYAM..."
            />
          </div>
        </div>

        <div className="st-msme-tabs" style={{ marginBottom: 0 }}>
          <button
            type="button"
            className={`btn btn-sm ${activeMode === 'incomplete' ? '' : 'btn-secondary'}`}
            onClick={() =>
              onFilterChange({
                group: selectedGroup,
                ledger: selectedLedger,
                mode: 'incomplete',
              })
            }
          >
            Incomplete Details ({incompleteInGroup})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${activeMode === 'all' ? '' : 'btn-secondary'}`}
            onClick={() =>
              onFilterChange({
                group: selectedGroup,
                ledger: selectedLedger,
                mode: 'all',
              })
            }
          >
            All Ledgers ({totalInGroup})
          </button>
        </div>
      </div>

      <h3 className="st-subheading">
        {activeMode === 'all'
          ? `All Ledgers under : ${selectedGroup}`
          : `Parties with Incomplete Details under : ${selectedGroup}`}
      </h3>

      <StatutoryTable head={head} rows={rows} pageSize={25} />
    </>
  )
}

export function MsmePartyLedgerDetailView({ report, ledgerName, from, to }) {
  const navigate = useNavigate()
  const parties = report?.parties || []
  const party = parties.find((p) => p.name === ledgerName)

  if (!ledgerName || !party) {
    return (
      <p className="empty-state">
        Party ledger {ledgerName ? `"${ledgerName}"` : ''} was not found in the MSME ledger list.
      </p>
    )
  }

  const fields = [
    { label: 'Particulars (Ledger Name)', value: party.name, required: true },
    { label: 'Primary Group', value: party.root_group, required: true },
    { label: 'Parent Group', value: party.parent, required: true },
    { label: 'Maintain Balance Bill-by-Bill', value: party.billwise, required: true },
    { label: 'Default Credit Period', value: party.credit_period, required: true },
    { label: 'State', value: party.state, required: true },
    { label: 'Country', value: party.country, required: true },
    { label: 'Type of Enterprise', value: party.enterprise_type, required: true },
    {
      label: 'UDYAM Reg No.',
      value: party.udyam_no,
      required: party.is_msme,
    },
    {
      label: 'Activity Type',
      value: party.activity_type,
      required: party.is_msme,
    },
    { label: 'PAN', value: party.pan, required: false },
    { label: 'GSTIN', value: party.gstin, required: false },
  ]

  const rows = fields.map((f) => {
    const present = Boolean(f.value)
    const status = present ? (
      <span className="st-msme-badge st-msme-badge--ok">
        <CheckCircle2 size={12} style={{ marginRight: 4 }} />
        Available
      </span>
    ) : f.required ? (
      <span className="st-msme-badge st-msme-badge--warn">
        <AlertTriangle size={12} style={{ marginRight: 4 }} />
        Missing in Tally
      </span>
    ) : (
      'Optional'
    )
    return {
      cells: [f.label, f.value || '—', status],
    }
  })

  const openLedgerVouchers = () => {
    const qp = new URLSearchParams({ ledger: party.name })
    if (from) qp.set('from', from)
    if (to) qp.set('to', to)
    navigate(`/reports/ledger?${qp.toString()}`)
  }

  return (
    <>
      <div className="st-meta-grid">
        <div className="st-meta-item">
          <span>Particulars</span>
          <strong>{party.name}</strong>
        </div>
        <div className="st-meta-item">
          <span>Group</span>
          <strong>{party.root_group}</strong>
        </div>
        <div className="st-meta-item">
          <span>Type of Enterprise</span>
          <strong>{party.enterprise_type || 'Not specified'}</strong>
        </div>
        <div className="st-meta-item">
          <span>UDYAM Reg No.</span>
          <strong>{party.udyam_no || '—'}</strong>
        </div>
        <div className="st-meta-item">
          <span>Closing Balance</span>
          <strong>
            {party.closing_balance
              ? `₹ ${formatAmount(Math.abs(party.closing_balance))} ${party.closing_balance > 0 ? 'Cr' : 'Dr'}`
              : '₹ 0.00'}
          </strong>
        </div>
      </div>

      <div className="st-msme-toolbar">
        <h3 className="st-subheading" style={{ margin: 0 }}>
          Party MSME Registration &amp; Bill-wise Fields
        </h3>
        <button type="button" className="btn btn-secondary btn-sm" onClick={openLedgerVouchers}>
          <ExternalLink size={14} style={{ marginRight: 6 }} />
          Open Ledger Vouchers
        </button>
      </div>

      <StatutoryTable head={['Field', 'Tally Value', 'Status']} rows={rows} />
    </>
  )
}
