import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { AlertTriangle, Search } from 'lucide-react'

import StatCard from '../../components/common/StatCard'
import StatutoryTable from './StatutoryTable'
import { formatAmount, formatDay } from './gstUtils'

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

const ALL = 'All Items'

function PickList({ title, items, onPick }) {
  const [query, setQuery] = useState('')
  const shown = items.filter((i) => i.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div className="st-msme-pick">
      <h3 className="st-subheading">{title}</h3>
      <input type="search" autoFocus value={query} placeholder="Type to search..." aria-label={title}
        onChange={(e) => setQuery(e.target.value)} />
      <ul>
        {shown.map((item) => (
          <li key={item}>
            <button type="button" onClick={() => onPick(item)}>{item}</button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function MsmePartyDetailsView({ report, group, ledger, mode, onFilterChange, openRoute }) {
  if (!report) return null
  if (!report.ledgers) {
    return (
      <p className="empty-state">
        The server did not send the ledger list. Restart the backend with the updated files, then click Refresh.
      </p>
    )
  }
  const all = report.ledgers
  const inGroup = group === ALL ? all : all.filter((p) => p.group_path.includes(group))

  if (!group) {
    return <PickList key="group" title="Name of Group" items={[ALL, ...(report.ledger_groups || [])]}
      onPick={(g) => onFilterChange({ group: g })} />
  }
  if (!ledger) {
    return <PickList key="ledger" title={`Name of Ledger (Group: ${group})`} items={[ALL, ...inGroup.map((p) => p.name)]}
      onPick={(l) => onFilterChange({ group, ledger: l })} />
  }

  const single = ledger !== ALL
  const showAll = mode === 'all'
  const list = single
    ? inGroup.filter((p) => p.name === ledger)
    : inGroup.filter((p) => showAll || p.is_incomplete)
  const head = ['Sl. No.', 'Particulars', 'Maintain Balance Bill-by-Bill', 'Default Credit Period',
    'State', 'Country', 'Type of Enterprise', 'UDYAM Reg No.', 'Activity Type']
  const rows = list.map((p, i) => ({
    cells: [i + 1, p.name, p.billwise, p.credit_period, p.state, p.country,
      p.enterprise_type, p.udyam_no, p.activity_type],
    open: openRoute('/reports/statutory/msme/party-details/ledger', {
      group, ledger: p.name, sel: ledger, ...(showAll && { mode: 'all' }),
    }),
  }))

  return (
    <>
      <div className="st-msme-tabs">
        <button type="button" className="btn btn-sm btn-secondary" onClick={() => onFilterChange({})}>
          Change Group
        </button>
        <button type="button" className="btn btn-sm btn-secondary" onClick={() => onFilterChange({ group })}>
          Change Ledger
        </button>
        {!single && (
          <button type="button" className="btn btn-sm"
            onClick={() => onFilterChange({ group, ledger, mode: showAll ? '' : 'all' })}>
            {showAll ? 'Show Incomplete Only' : 'Show All Ledgers'}
          </button>
        )}
      </div>
      <h3 className="st-subheading">
        {single ? `Party Name : ${ledger}`
          : `${showAll ? 'All Ledgers' : 'Parties with Incomplete Details'} under : ${group}`}
      </h3>
      <StatutoryTable head={head} rows={rows} pageSize={25} />
    </>
  )
}

export function MsmePartyLedgerDetailView({ report, ledgerName }) {
  if (!report) return null
  const p = (report.ledgers || []).find((l) => l.name === ledgerName)
  if (!p) return <p className="empty-state">Ledger "{ledgerName}" was not found in Tally.</p>

  const [under, ...above] = p.group_path
  const hasBank = Boolean(p.account_number || p.ifsc || p.bank_name)
  const section = (title, fields) => (
    <section>
      {title && <h4>{title}</h4>}
      <dl>
        {fields.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>
        ))}
      </dl>
    </section>
  )

  return (
    <div className="st-msme-alter">
      <div>
        {section('', [['Name', p.name], ['(alias)', p.alias]])}
        {section('', [['Under', under && `${under}${above.length ? ` (${above[above.length - 1]})` : ''}`],
          ['Maintain balances bill-by-bill', p.billwise], ['Default credit period', p.credit_period]])}
        {section('MSME Registration Details', [['Type of Enterprise', p.enterprise_type],
          ['UDYAM Reg No.', p.udyam_no], ['Activity Type', p.activity_type]])}
      </div>
      <div>
        {section('Mailing Details', [['Name', p.mailing_name], ['Address', p.address.join(', ')],
          ['State', p.state], ['Country', p.country], ['Pincode', p.pincode]])}
        {section('Banking Details', [['Provide bank details', hasBank ? 'Yes' : 'No'],
          ...(hasBank ? [['A/c No.', p.account_number], ['IFS Code', p.ifsc], ['Bank Name', p.bank_name]] : [])])}
        {section('Tax Registration Details', [['PAN/IT No.', p.pan], ['GSTIN/UIN', p.gstin]])}
      </div>
    </div>
  )
}
