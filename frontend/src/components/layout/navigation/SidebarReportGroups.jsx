import { useEffect, useMemo, useState } from 'react'
import { NavLink, useLocation } from 'react-router'
import { ChevronDown } from 'lucide-react'

import {
  REPORT_CATEGORIES,
  REPORT_GROUPS_STORAGE_KEY,
} from './reportGroupsConfig'
import {
  buildGroupedReportSections,
  findActiveCategoryKey,
  isPathInGroup,
  readExpandedGroups,
  toggleCategoryKey,
  writeExpandedGroups,
} from './navigationUtils'
import SidebarReportPopover from './SidebarReportPopover'
import './sidebarNavigation.css'

/**
 * Renders the Reports sidebar section as collapsible category dropdowns
 * when expanded, or compact category icons with flyout popovers when collapsed.
 */
function SidebarReportGroups({
  links,
  collapsed,
  onNavigate,
  tooltip,
}) {
  const location = useLocation()

  const groups = useMemo(
    () => buildGroupedReportSections(links, REPORT_CATEGORIES),
    [links]
  )

  const activeCategoryKey = useMemo(
    () => findActiveCategoryKey(groups, location.pathname),
    [groups, location.pathname]
  )

  // Default to expanding the active category (or the first category on initial load).
  const [openKeys, setOpenKeys] = useState(() => {
    const defaultKeys = activeCategoryKey
      ? [activeCategoryKey]
      : groups[0]?.key
        ? [groups[0].key]
        : []
    return readExpandedGroups(REPORT_GROUPS_STORAGE_KEY, defaultKeys)
  })

  // Popover anchor for collapsed sidebar mode: { key, anchorEl }
  const [popoverState, setPopoverState] = useState(null)

  // Auto-expand the category containing the current route when navigating.
  useEffect(() => {
    if (!activeCategoryKey) return
    setOpenKeys((prev) => {
      if (prev.includes(activeCategoryKey)) return prev
      const next = [...prev, activeCategoryKey]
      writeExpandedGroups(REPORT_GROUPS_STORAGE_KEY, next)
      return next
    })
  }, [activeCategoryKey])

  // Close collapsed popover whenever sidebar expands or route changes.
  useEffect(() => {
    setPopoverState(null)
  }, [collapsed, location.pathname])

  const handleToggleGroup = (key) => {
    setOpenKeys((prev) => {
      const next = toggleCategoryKey(prev, key)
      writeExpandedGroups(REPORT_GROUPS_STORAGE_KEY, next)
      return next
    })
  }

  const activePopoverGroup = useMemo(
    () => groups.find((g) => g.key === popoverState?.key) || null,
    [groups, popoverState?.key]
  )

  if (collapsed) {
    return (
      <>
        <div className="sidebar-report-groups sidebar-report-groups--collapsed">
          {groups.map((group) => {
            const GroupIcon = group.icon
            const isActiveGroup = isPathInGroup(group, location.pathname)
            const isPopoverOpen = popoverState?.key === group.key

            return (
              <button
                key={group.key}
                type="button"
                className={`sidebar-link sidebar-group-collapsed-btn${isActiveGroup ? ' sidebar-group-collapsed-btn--active' : ''}${isPopoverOpen ? ' is-open' : ''}`}
                aria-haspopup="menu"
                aria-expanded={isPopoverOpen}
                aria-label={group.label}
                data-tooltip={tooltip?.(group.label) ?? group.label}
                onClick={(event) => {
                  const anchorEl = event.currentTarget
                  setPopoverState((prev) =>
                    prev?.key === group.key ? null : { key: group.key, anchorEl }
                  )
                }}
              >
                {GroupIcon && <GroupIcon size={18} strokeWidth={1.9} />}
              </button>
            )
          })}
        </div>

        <SidebarReportPopover
          anchorEl={popoverState?.anchorEl}
          group={activePopoverGroup}
          open={Boolean(activePopoverGroup)}
          onClose={() => setPopoverState(null)}
          onNavigate={onNavigate}
        />
      </>
    )
  }

  return (
    <div className="sidebar-report-groups">
      {groups.map((group) => {
        const GroupIcon = group.icon
        const isOpen = openKeys.includes(group.key)
        const isActiveGroup = isPathInGroup(group, location.pathname)
        const panelId = `sidebar-report-group-${group.key}`

        return (
          <div
            key={group.key}
            className={`sidebar-report-group${isOpen ? ' is-open' : ''}${isActiveGroup ? ' is-active' : ''}`}
          >
            <button
              type="button"
              className="sidebar-report-group-trigger"
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => handleToggleGroup(group.key)}
            >
              <span className="sidebar-report-group-left">
                {GroupIcon && (
                  <span className="sidebar-report-group-icon" aria-hidden="true">
                    <GroupIcon size={16} strokeWidth={1.9} />
                  </span>
                )}
                <span className="sidebar-report-group-label">{group.label}</span>
              </span>
              <ChevronDown
                size={15}
                className="sidebar-report-group-chevron"
                aria-hidden="true"
              />
            </button>

            {isOpen && (
              <div id={panelId} className="sidebar-report-group-items">
                {group.links.map((link) => {
                  const Icon = link.icon
                  return (
                    <NavLink
                      key={link.to}
                      to={link.to}
                      end={link.end}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        isActive
                          ? 'sidebar-sublink sidebar-sublink--active'
                          : 'sidebar-sublink'
                      }
                    >
                      {Icon && <Icon size={15} strokeWidth={1.9} aria-hidden="true" />}
                      <span className="sidebar-link-label">{link.label}</span>
                    </NavLink>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export default SidebarReportGroups
