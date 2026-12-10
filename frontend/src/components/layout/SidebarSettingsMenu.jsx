import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, LogOut, Settings } from 'lucide-react'

function SidebarSettingsMenu({
  anchorEl,
  open,
  onClose,
  onNavigate,
  onRequestLogout,
}) {
  const menuRef = useRef(null)

  useEffect(() => {
    if (!open) {
      return undefined
    }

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

  if (!open || !anchorEl || typeof document === 'undefined') {
    return null
  }

  const rect = anchorEl.getBoundingClientRect()
  const menuWidth = 220
  const left = Math.max(
    10,
    Math.min(rect.left, window.innerWidth - menuWidth - 10)
  )
  const bottom = Math.max(12, window.innerHeight - rect.top + 8)

  return createPortal(
    <div
      ref={menuRef}
      className="sidebar-settings-popover"
      role="menu"
      aria-label="Workspace menu"
      style={{
        position: 'fixed',
        left: `${left}px`,
        bottom: `${bottom}px`,
        width: `${menuWidth}px`,
      }}
    >
      <button
        type="button"
        role="menuitem"
        className="sidebar-settings-item"
        onClick={() => {
          onClose()
          onNavigate('/settings')
        }}
      >
        <span className="sidebar-settings-item-left">
          <Settings size={15} aria-hidden="true" />
          <span>Settings</span>
        </span>
        <ChevronRight size={14} className="sidebar-settings-chevron" aria-hidden="true" />
      </button>

      <div className="sidebar-settings-divider" role="separator" />

      <button
        type="button"
        role="menuitem"
        className="sidebar-settings-item sidebar-settings-item--danger"
        onClick={() => {
          onClose()
          onRequestLogout()
        }}
      >
        <span className="sidebar-settings-item-left">
          <LogOut size={15} aria-hidden="true" />
          <span>Logout</span>
        </span>
      </button>
    </div>,
    document.body
  )
}

export default SidebarSettingsMenu
