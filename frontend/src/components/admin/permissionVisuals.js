import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Crown,
  Download,
  FileClock,
  Landmark,
  Layers,
  ListChecks,
  Lock,
  Package,
  Percent,
  PieChart,
  ReceiptIndianRupee,
  Scale,
  Shield,
  TrendingUp,
  User,
  Waves,
} from 'lucide-react'

export const PERMISSION_THEME = {
  profit_loss: {
    icon: TrendingUp,
    tone: 'emerald',
    label: 'Profit & Loss',
    shortDesc: 'Income and expenditure for the selected period',
  },
  balance_sheet: {
    icon: Scale,
    tone: 'blue',
    label: 'Balance Sheet',
    shortDesc: 'Assets and liabilities as on a given date',
  },
  cash_flow: {
    icon: Waves,
    tone: 'teal',
    label: 'Cash Flow',
    shortDesc: 'Monthly cash inflow, outflow and net flow',
  },
  funds_flow: {
    icon: Layers,
    tone: 'indigo',
    label: 'Funds Flow',
    shortDesc: 'Monthly working capital sources and applications',
  },
  ratio_analysis: {
    icon: PieChart,
    tone: 'blue',
    label: 'Ratio Analysis',
    shortDesc: 'Working capital and principal Tally financial ratios',
  },
  trial_balance: {
    icon: ListChecks,
    tone: 'indigo',
    label: 'Trial Balance',
    shortDesc: 'Ledger-wise debit and credit closing balances',
  },
  tax_center: {
    icon: ReceiptIndianRupee,
    tone: 'violet',
    label: 'GST & TDS Tax Center',
    shortDesc: 'GST Input/Output summary, net liability, and TDS ledgers',
  },
  day_book: {
    icon: CalendarDays,
    tone: 'teal',
    label: 'Day Book',
    shortDesc: 'Every voucher of a period, day by day',
  },
  account_books: {
    icon: BookOpen,
    tone: 'emerald',
    label: 'Account Books',
    shortDesc: 'Cash/Bank books, ledgers, group summary, and registers',
  },
  ledger: {
    icon: BookOpen,
    tone: 'blue',
    label: 'Ledger',
    shortDesc: 'Voucher-wise entries for any ledger account',
  },
  receivables: {
    icon: ArrowDownLeft,
    tone: 'emerald',
    label: 'Receivables',
    shortDesc: 'Bills receivable and ageing by party',
  },
  payables: {
    icon: ArrowUpRight,
    tone: 'rose',
    label: 'Payables',
    shortDesc: 'Bills payable and ageing by party',
  },
  pending_invoices: {
    icon: FileClock,
    tone: 'amber',
    label: 'Pending Invoices',
    shortDesc: 'Invoices awaiting payment or approval',
  },
  exception_reports: {
    icon: AlertTriangle,
    tone: 'rose',
    label: 'Exception Reports',
    shortDesc: 'Optional/cancelled/post-dated vouchers, negative ledgers/stock, overdue bills',
  },
  inventory_books: {
    icon: Package,
    tone: 'purple',
    label: 'Inventory Books',
    shortDesc: 'Stock summary and registers, as in Tally',
  },
  financial: {
    icon: TrendingUp,
    tone: 'emerald',
    label: 'Financial',
    shortDesc: 'Invoices, receivables, payables, P&L and Balance Sheet',
  },
  banking: {
    icon: Landmark,
    tone: 'blue',
    label: 'Banking',
    shortDesc: 'Bank balances, cash flow and bank transactions',
  },
  tax: {
    icon: Percent,
    tone: 'violet',
    label: 'Tax / TDS',
    shortDesc: 'GST reports, tax liabilities and TDS',
  },
  inventory: {
    icon: Package,
    tone: 'purple',
    label: 'Inventory / Stock',
    shortDesc: 'Stock summary, stock items and inventory reports',
  },
  sensitive_data: {
    icon: Lock,
    tone: 'amber',
    label: 'Sensitive Data Access',
    shortDesc: 'Access to confidential financial information (requires additional authorization)',
  },
  export: {
    icon: Download,
    tone: 'teal',
    label: 'Export / Download (PDF & Excel)',
    shortDesc: 'Download reports and AI Assistant results as PDF or Excel',
  },
}

export const ROLE_THEME = {
  superadmin: {
    icon: Crown,
    tone: 'amber',
    label: 'Superadmin',
  },
  admin: {
    icon: Shield,
    tone: 'emerald',
    label: 'Admin',
  },
  user: {
    icon: User,
    tone: 'blue',
    label: 'User',
  },
}

const AVATAR_TONES = ['blue', 'purple', 'orange', 'teal', 'indigo']

export function getAvatarTone(username) {
  const str = String(username || 'u')
  let hash = 0
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length]
}

export function getPermissionVisual(code) {
  return (
    PERMISSION_THEME[code] || {
      icon: Shield,
      tone: 'slate',
      shortDesc: '',
    }
  )
}

export function getRoleVisual(roleName) {
  const key = String(roleName || 'user').toLowerCase()
  return (
    ROLE_THEME[key] || {
      icon: User,
      tone: 'slate',
      label: key.charAt(0).toUpperCase() + key.slice(1),
    }
  )
}
