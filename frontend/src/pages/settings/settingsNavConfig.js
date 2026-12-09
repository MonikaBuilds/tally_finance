import {
  Activity,
  KeyRound,
  Palette,
  ShieldCheck,
  Users,
} from 'lucide-react'

/**
 * Scalable, data-driven navigation tree for Settings and its nested subpages.
 * Add new top-level categories or nested children here without changing layout JSX.
 */
export const SETTINGS_NAV_ITEMS = [
  {
    id: 'security',
    label: 'Password & Security',
    description: 'Update your password and keep your account protected.',
    icon: KeyRound,
    tone: 'indigo',
    path: '/settings/security',
    requiresAdmin: false,
  },
  {
    id: 'appearance',
    label: 'Appearance',
    description: 'Switch between Light Mode and Dark Mode themes.',
    icon: Palette,
    tone: 'amber',
    path: '/settings/appearance',
    requiresAdmin: false,
  },
  {
    id: 'user-management',
    label: 'User Management',
    description: 'Manage users, activity logs, and role permissions.',
    icon: Users,
    tone: 'emerald',
    path: '/settings/user-management',
    basePath: '/settings/user-management',
    requiresAdmin: true,
    defaultExpanded: true,
    children: [
      {
        id: 'users',
        label: 'Users',
        description: 'Create accounts, assign companies, and manage access.',
        icon: Users,
        tone: 'blue',
        path: '/settings/user-management/users',
      },
      {
        id: 'activity-logs',
        label: 'Activity Logs',
        description: 'Review logins, downloads, and security audit history.',
        icon: Activity,
        tone: 'violet',
        path: '/settings/user-management/activity-logs',
      },
      {
        id: 'roles-permissions',
        label: 'Roles & Permissions',
        description: 'Inspect role capabilities and module access scopes.',
        icon: ShieldCheck,
        tone: 'emerald',
        path: '/settings/user-management/roles-permissions',
      },
    ],
  },
]

export function isUserAdminOrSuperadmin(currentUser) {
  const roles = Array.isArray(currentUser?.roles) ? currentUser.roles : []
  return roles.includes('superadmin') || roles.includes('admin')
}

export function canAccessSettingsItem(item, currentUser) {
  if (!item) return false
  if (!item.requiresAdmin) return true
  return isUserAdminOrSuperadmin(currentUser)
}

function filterNavItems(items, currentUser) {
  return items
    .filter((item) => canAccessSettingsItem(item, currentUser))
    .map((item) => ({
      ...item,
      children: Array.isArray(item.children)
        ? filterNavItems(item.children, currentUser)
        : undefined,
    }))
}

export function getVisibleSettingsNav(currentUser) {
  return filterNavItems(SETTINGS_NAV_ITEMS, currentUser)
}

export function isPathActive(pathname, targetPath, basePath) {
  const clean = String(pathname || '').replace(/\/+$/, '') || '/settings'
  if (clean === targetPath) return true
  if (basePath && (clean === basePath || clean.startsWith(`${basePath}/`))) {
    return true
  }
  return false
}

export function resolveSettingsRoute(pathname, visibleItems) {
  const clean = String(pathname || '').replace(/\/+$/, '') || '/settings'
  if (clean === '/settings') {
    return {
      view: 'hub',
      activeParent: null,
      activeChild: null,
      activeItem: null,
      unauthorized: false,
    }
  }

  for (const parent of visibleItems) {
    if (Array.isArray(parent.children) && parent.children.length > 0) {
      if (clean === parent.basePath || clean === parent.path) {
        return {
          view: 'category',
          activeParent: parent,
          activeChild: null,
          activeItem: parent,
          unauthorized: false,
          unknown: false,
        }
      }
      const matchedChild = parent.children.find(
        (child) => clean === child.path || clean.startsWith(`${child.path}/`)
      )
      if (matchedChild) {
        return {
          view: 'section',
          activeParent: parent,
          activeChild: matchedChild,
          activeItem: matchedChild,
          unauthorized: false,
          unknown: false,
        }
      }
    }

    if (clean === parent.path || clean.startsWith(`${parent.path}/`)) {
      return {
        view: 'section',
        activeParent: parent,
        activeChild: null,
        activeItem: parent,
        unauthorized: false,
        unknown: false,
      }
    }
  }

  const matchesRestricted = SETTINGS_NAV_ITEMS.some(
    (item) =>
      item.requiresAdmin &&
      (clean === item.path ||
        clean === item.basePath ||
        clean.startsWith(`${item.basePath || item.path}/`))
  )

  return {
    view: 'hub',
    activeParent: null,
    activeChild: null,
    activeItem: null,
    unauthorized: matchesRestricted,
    unknown: !matchesRestricted,
  }
}

export function resolveLegacySettingsRedirect(searchParams, canManageUsers) {
  const tab = searchParams.get('tab')
  const subtab = searchParams.get('subtab')
  if (!tab) return null

  if (tab === 'security') return '/settings/security'
  if (tab === 'appearance') return '/settings/appearance'
  if (tab === 'users') {
    if (!canManageUsers) return '/settings'
    if (subtab === 'activity') return '/settings/user-management/activity-logs'
    if (subtab === 'permissions' || subtab === 'roles') {
      return '/settings/user-management/roles-permissions'
    }
    return '/settings/user-management/users'
  }
  return '/settings'
}
