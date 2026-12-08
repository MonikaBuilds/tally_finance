import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { KeyRound, LogOut, Moon, Sun, Users } from 'lucide-react'
import { getActiveTheme, setTheme } from '../../utils/theme'

function SidebarSettingsMenu({
  anchorEl,
  open,
  canManageUsers,
  onClose,
  onNavigate,
  onRequestLogout,
}) {
  const menuRef = useRef(null)
  const [theme, setThemeState] = useState(() => getActiveTheme())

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
  const menuWidth = 236
  const left = Math.max(
    10,
    Math.min(rect.left, window.innerWidth - menuWidth - 10)
  )
  const bottom = Math.max(12, window.innerHeight - rect.top + 8)

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'
    setThemeState(setTheme(next))
  }

  return createPortal(
    <div
      ref={menuRef}
      className="sidebar-settings-popover"
      role="menu"
      aria-label="Account and workspace settings"
      style={{
        position: 'fixed',
        left: `${left}px`,
        bottom: `${bottom}px`,
        width: `${menuWidth}px`,
      }}
    >
      {canManageUsers && (
        <button
          type="button"
          role="menuitem"
          className="sidebar-settings-item"
          onClick={() => {
            onClose()
            onNavigate('/settings?tab=users')
          }}
        >
          <span className="sidebar-settings-item-left">
            <Users size={15} aria-hidden="true" />
            <span>User Management</span>
          </span>
        </button>
      )}

      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={theme === 'dark'}
        className="sidebar-settings-item"
        onClick={toggleTheme}
      >
        <span className="sidebar-settings-item-left">
          {theme === 'dark' ? (
            <Moon size={15} aria-hidden="true" />
          ) : (
            <Sun size={15} aria-hidden="true" />
          )}
          <span>Appearance</span>
        </span>
        <span className={`sidebar-theme-pill ${theme === 'dark' ? 'is-dark' : ''}`}>
          {theme === 'dark' ? 'Dark' : 'Light'}
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="sidebar-settings-item"
        onClick={() => {
          onClose()
          onNavigate('/settings?tab=security')
        }}
      >
        <span className="sidebar-settings-item-left">
          <KeyRound size={15} aria-hidden="true" />
          <span>Change Password</span>
        </span>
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
