import {
  Crown,
  Download,
  Landmark,
  Lock,
  Package,
  Percent,
  Shield,
  TrendingUp,
  User,
} from 'lucide-react'

export const PERMISSION_THEME = {
  financial: {
    icon: TrendingUp,
    tone: 'emerald',
    shortDesc: 'Invoices, receivables, payables, P&L and Balance Sheet',
  },
  banking: {
    icon: Landmark,
    tone: 'blue',
    shortDesc: 'Bank balances, cash flow and bank transactions',
  },
  tax: {
    icon: Percent,
    tone: 'violet',
    shortDesc: 'GST reports, tax liabilities and TDS',
  },
  inventory: {
    icon: Package,
    tone: 'purple',
    shortDesc: 'Stock summary, stock items and inventory reports',
  },
  sensitive_data: {
    icon: Lock,
    tone: 'amber',
    shortDesc: 'Access to confidential financial information (requires additional authorization)',
  },
  export: {
    icon: Download,
    tone: 'teal',
    shortDesc: 'Download reports and chat results as PDF or Excel (logged)',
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
