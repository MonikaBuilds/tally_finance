import {
  AlertTriangle,
  BookOpen,
  FileClock,
  Package,
  Percent,
  TrendingUp,
} from 'lucide-react'

/**
 * Storage key for remembering which report categories the user left expanded.
 */
export const REPORT_GROUPS_STORAGE_KEY = 'tfi.sidebar.reportGroups'

/**
 * Declarative grouping for the Reports section in the sidebar.
 *
 * Route paths must match `ALL_REPORTS` in `src/reportsConfig.js`.
 * To add a new report category (e.g. Statutory / GST) in the future,
 * append an entry here without modifying any component logic.
 */
export const REPORT_CATEGORIES = [
  {
    key: 'financial-statements',
    label: 'Financial Statements',
    icon: TrendingUp,
    routes: [
      '/reports/profit-loss',
      '/reports/balance-sheet',
      '/reports/cash-flow',
      '/reports/funds-flow',
      '/reports/ratio-analysis',
      '/reports/trial-balance',
    ],
    // Drill-down route prefixes that belong to this category
    matchPrefixes: [
      '/reports/group-summary',
      '/reports/closing-stock',
      '/reports/ratio-analysis/',
    ],
  },
  {
    key: 'books-registers',
    label: 'Books & Registers',
    icon: BookOpen,
    routes: [
      '/reports/day-book',
      '/reports/account-books',
      '/reports/ledger',
    ],
    matchPrefixes: [
      '/reports/voucher',
    ],
  },
  {
    key: 'outstanding-bills',
    label: 'Outstanding & Bills',
    icon: FileClock,
    routes: [
      '/reports/receivables',
      '/reports/payables',
      '/reports/pending-invoices',
    ],
    matchPrefixes: [],
  },
  {
    key: 'exception-reports',
    label: 'Exception Reports',
    icon: AlertTriangle,
    routes: [
      '/reports/exception-reports',
    ],
    matchPrefixes: [
      '/reports/exception-reports/',
    ],
  },
  {
    key: 'statutory-reports',
    label: 'Statutory Reports',
    icon: Percent,
    routes: [
      '/reports/statutory',
    ],
    matchPrefixes: [
      '/reports/statutory/',
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory',
    icon: Package,
    routes: [
      '/reports/inventory',
    ],
    matchPrefixes: [
      '/reports/stock-',
      '/reports/inventory-voucher',
      '/reports/registers/',
      '/reports/godowns/',
      '/reports/location-',
    ],
  },
]

export const FALLBACK_CATEGORY_META = {
  key: 'other-reports',
  label: 'Other Reports',
  icon: BookOpen,
  matchPrefixes: [],
}
