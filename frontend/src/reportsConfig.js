// Single source of truth for the Reports tab: every report that
// exists and where it lives. Sidebar and the Reports index page both
// read from this list so they can never fall out of sync.
// No categories/labels on purpose - just one flat list under Reports.

export const ALL_REPORTS = [
  { to: '/reports/profit-loss', label: 'Profit & Loss', description: 'Income and expenditure for the selected period.' },
  { to: '/reports/balance-sheet', label: 'Balance Sheet', description: 'Assets and liabilities as on a given date.' },
  { to: '/reports/cash-flow', label: 'Cash Flow', description: 'Monthly cash inflow, outflow and net flow, as in Tally.' },
  { to: '/reports/funds-flow', label: 'Funds Flow', description: 'Monthly working capital and the sources and applications behind it, as in Tally.' },
  { to: '/reports/ratio-analysis', label: 'Ratio Analysis', description: 'Working capital, principal groups and the ratios Tally derives from them.' },
  { to: '/reports/trial-balance', label: 'Trial Balance', description: 'Ledger-wise debit and credit closing balances.' },
  { to: '/reports/day-book', label: 'Day Book', description: 'Every voucher of a period, day by day.' },
  { to: '/reports/account-books', label: 'Account Books', description: 'Cash/Bank books, ledgers, group summary, group vouchers, and registers.' },
  { to: '/reports/exception-reports', label: 'Exception Reports', description: 'Optional/cancelled/post-dated vouchers, negative ledgers/stock, and overdue bills.' },
  { to: '/reports/ledger', label: 'Ledger', description: 'Voucher-wise entries for any ledger account.' },
  { to: '/reports/receivables', label: 'Receivables', description: 'Bills receivable and ageing by party.' },
  { to: '/reports/payables', label: 'Payables', description: 'Bills payable and ageing by party.' },
  { to: '/reports/pending-invoices', label: 'Pending Invoices', description: 'Invoices awaiting payment or approval.' },
  { to: '/reports/statutory', label: 'Statutory Reports', description: 'GST reports (GSTR-1, GSTR-3B, Annual Computation), TDS reports, and MSME reports.' },
  { to: '/reports/inventory', label: 'Inventory Books', description: 'Stock summary and registers, as in Tally.' },
]

export const REPORT_ROUTES = ALL_REPORTS.map((report) => report.to)