import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { NavLink } from 'react-router'

/**
 * Floating flyout menu shown next to a collapsed sidebar category icon.
 * Closes on outside click, Escape key, or window resize.
 */
function SidebarReportPopover({
  anchorEl,
  group,
  open,
  onClose,
  onNavigate,
}) {
  const menuRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined

    function handleMouseDown(event) {
      const target = event.target
      if (
        menuRef.current?.contains(target) ||
        anchorEl?.contains(target)
      ) {
        return
      }
      onClose()
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        onClose()
      }
    }

    document.addEventListener('mousedown', handleMouseDown)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', onClose)

    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', onClose)
    }
  }, [open, anchorEl, onClose])

  if (!open || !anchorEl || !group || typeof document === 'undefined') {
    return null
  }

  const rect = anchorEl.getBoundingClientRect()
  const menuWidth = 224
  const estimatedHeight = Math.min(window.innerHeight - 24, group.links.length * 40 + 60)
  const left = Math.min(rect.right + 10, window.innerWidth - menuWidth - 10)
  const top = Math.max(12, Math.min(rect.top, window.innerHeight - estimatedHeight - 12))

  return createPortal(
    <div
      ref={menuRef}
      className="sidebar-report-popover"
      role="menu"
      aria-label={group.label}
      style={{
        position: 'fixed',
        left: `${left}px`,
        top: `${top}px`,
        width: `${menuWidth}px`,
        maxHeight: 'calc(100vh - 24px)',
        overflowY: 'auto',
      }}
    >
      <div className="sidebar-report-popover-title">{group.label}</div>

      <div className="sidebar-report-popover-list">
        {group.links.map((link) => {
          const Icon = link.icon
          return (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              role="menuitem"
              onClick={() => {
                onClose()
                onNavigate?.()
              }}
              className={({ isActive }) =>
                `sidebar-report-popover-item${isActive ? ' is-active' : ''}`
              }
            >
              {Icon && <Icon size={15} aria-hidden="true" />}
              <span>{link.label}</span>
            </NavLink>
          )
        })}
      </div>
    </div>,
    document.body
  )
}

export default SidebarReportPopover
