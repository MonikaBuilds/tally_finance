import { FALLBACK_CATEGORY_META } from './reportGroupsConfig.js'

/**
 * Group already-permission-filtered report links into configured categories.
 * Empty categories are omitted; any uncategorized visible link is placed
 * in a fallback group so newly added reports are never hidden.
 */
export function buildGroupedReportSections(visibleLinks = [], categories = []) {
  const linkByPath = new Map()
  for (const link of Array.isArray(visibleLinks) ? visibleLinks : []) {
    if (link?.to) {
      linkByPath.set(link.to, link)
    }
  }

  const assigned = new Set()
  const groups = []

  for (const category of Array.isArray(categories) ? categories : []) {
    const links = []
    for (const route of category.routes || []) {
      const match = linkByPath.get(route)
      if (match) {
        links.push(match)
        assigned.add(route)
      }
    }
    if (links.length > 0) {
      groups.push({
        key: category.key,
        label: category.label,
        icon: category.icon,
        routes: category.routes || [],
        matchPrefixes: category.matchPrefixes || [],
        links,
      })
    }
  }

  const uncategorized = (Array.isArray(visibleLinks) ? visibleLinks : []).filter(
    (link) => link?.to && !assigned.has(link.to)
  )
  if (uncategorized.length > 0) {
    groups.push({
      ...FALLBACK_CATEGORY_META,
      routes: uncategorized.map((l) => l.to),
      links: uncategorized,
    })
  }

  return groups
}

/**
 * Return true if `pathname` matches a route or any of its drill-down sub-routes.
 */
export function isPathInGroup(group, pathname = '') {
  if (!pathname || !group) return false

  const routes = group.routes || group.links?.map((l) => l.to) || []
  for (const route of routes) {
    if (pathname === route || pathname.startsWith(`${route}/`)) {
      return true
    }
  }

  for (const prefix of group.matchPrefixes || []) {
    if (pathname.startsWith(prefix)) {
      return true
    }
  }

  return false
}

/**
 * Find the key of the category that owns the current route, or null.
 */
export function findActiveCategoryKey(groups = [], pathname = '') {
  for (const group of Array.isArray(groups) ? groups : []) {
    if (isPathInGroup(group, pathname)) {
      return group.key
    }
  }
  return null
}

/**
 * Toggle a category key inside the open-keys array.
 */
export function toggleCategoryKey(openKeys = [], key) {
  const list = Array.isArray(openKeys) ? openKeys : []
  return list.includes(key)
    ? list.filter((item) => item !== key)
    : [...list, key]
}

/**
 * Read persisted expanded group keys safely.
 * Returns `fallbackKeys` when storage is empty or unavailable.
 */
export function readExpandedGroups(storageKey, fallbackKeys = []) {
  try {
    if (typeof localStorage === 'undefined') return fallbackKeys
    const raw = localStorage.getItem(storageKey)
    if (!raw) return fallbackKeys
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : fallbackKeys
  } catch {
    return fallbackKeys
  }
}

/**
 * Persist expanded group keys safely.
 */
export function writeExpandedGroups(storageKey, keys) {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(storageKey, JSON.stringify(keys))
  } catch {
    // Ignore storage errors (e.g. private browsing quota)
  }
}
