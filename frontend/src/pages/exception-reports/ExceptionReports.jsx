import { Link } from 'react-router'
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  CalendarDays,
  ChevronRight,
  FileClock,
  Package,
} from 'lucide-react'

import PageHeader from '../../components/layout/PageHeader'
import { canOpen, readCurrentUser } from '../../utils/permissions'

const SECTIONS = [
  {
    label: 'Registers',
    items: [
      {
        to: '/reports/exception-reports/optional-vouchers',
        label: 'Optional Vouchers',
        description: 'Optional vouchers recorded in the period.',
        icon: FileClock,
      },
      {
        to: '/reports/exception-reports/cancelled-vouchers',
        label: 'Cancelled Vouchers',
        description: 'Cancelled vouchers recorded in the period.',
        icon: Ban,
      },
      {
        to: '/reports/exception-reports/postdated-vouchers',
        label: 'Post-Dated Vouchers',
        description: 'Vouchers dated after the period they belong to.',
        icon: CalendarDays,
      },
    ],
  },
  {
    label: 'Reports',
    items: [
      {
        to: '/reports/exception-reports/negative-ledgers',
        label: 'Negative Ledgers',
        description: 'Ledger accounts whose closing balance is on the wrong side.',
        icon: AlertTriangle,
      },
      {
        to: '/reports/exception-reports/negative-stock',
        label: 'Negative Stock',
        description: 'Stock items whose closing quantity is below zero.',
        icon: Package,
      },
      {
        to: '/reports/exception-reports/overdue-receivables',
        label: 'Overdue Receivables',
        description: 'Bills receivable past their due date.',
        icon: ArrowDownLeft,
      },
      {
        to: '/reports/exception-reports/overdue-payables',
        label: 'Overdue Payables',
        description: 'Bills payable past their due date.',
        icon: ArrowUpRight,
      },
    ],
  },
]

// Tally Prime > Gateway of Tally > Display More Reports > Exception Reports.
// Each card opens its own page; the live Tally data and date filter live there.
function ExceptionReports() {
  const user = readCurrentUser()

  const sections = SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => canOpen(user, item.to)),
  })).filter((section) => section.items.length > 0)

  return (
    <>
      <PageHeader
        title="Exception Reports"
        subtitle="Vouchers and balances Tally Prime flags for attention."
        backFallback="/reports"
      />

      {sections.length === 0 && (
        <div className="empty-state">
          <AlertTriangle size={26} strokeWidth={1.5} />
          <span>No exception reports are available for your permissions.</span>
        </div>
      )}

      {sections.map((section) => (
        <section key={section.label} className="exception-section">
          <h2 className="exception-section-title">{section.label}</h2>
          <div className="reports-grid">
            {section.items.map((item) => {
              const Icon = item.icon
              return (
                <Link key={item.to} to={item.to} className="report-card">
                  <span className="report-card-icon">
                    <Icon size={18} />
                  </span>
                  <span className="report-card-body">
                    <span className="report-card-title">{item.label}</span>
                    <span className="report-card-desc">{item.description}</span>
                  </span>
                  <ChevronRight size={16} className="report-card-arrow" />
                </Link>
              )
            })}
          </div>
        </section>
      ))}
    </>
  )
}

export default ExceptionReports
