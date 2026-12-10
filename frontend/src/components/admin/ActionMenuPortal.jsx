import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Eye, KeyRound, Pencil, Power, ShieldCheck } from 'lucide-react'

function ActionMenuPortal({
  menuState,
  access,
  onClose,
  onViewUser,
  onManagePermissions,
  onEditUser,
  onResetPassword,
  onToggleStatus,
}) {
  const menuRef = useRef(null)

  useEffect(() => {
    if (!menuState) {
      return undefined
    }

    function handleMouseDown(event) {
      const target = event.target
      if (
        menuRef.current?.contains(target) ||
        menuState.anchorEl?.contains(target)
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

    function handleScrollOrResize() {
      onClose()
    }

    document.addEventListener('mousedown', handleMouseDown)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleScrollOrResize)
    window.addEventListener('scroll', handleScrollOrResize, true)

    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleScrollOrResize)
      window.removeEventListener('scroll', handleScrollOrResize, true)
    }
  }, [menuState, onClose])

  if (!menuState || !menuState.user || typeof document === 'undefined') {
    return null
  }

  const { user, rect } = menuState
  const menuWidth = 204
  const estimatedHeight = access?.canManagePermissions ? 216 : 52
  const openUpward = rect.bottom + estimatedHeight > window.innerHeight - 12
  const left = Math.max(
    8,
    Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)
  )

  const style = openUpward
    ? {
        position: 'fixed',
        left: `${left}px`,
        bottom: `${Math.max(8, window.innerHeight - rect.top + 6)}px`,
        width: `${menuWidth}px`,
      }
    : {
        position: 'fixed',
        left: `${left}px`,
        top: `${Math.min(window.innerHeight - estimatedHeight - 8, rect.bottom + 6)}px`,
        width: `${menuWidth}px`,
      }

  return createPortal(
    <div
      ref={menuRef}
      className="um-dropdown-menu um-dropdown-menu--portal"
      role="menu"
      style={style}
    >
      <button
        type="button"
        role="menuitem"
        className="um-dropdown-item"
        onClick={() => {
          onClose()
          onViewUser(user)
        }}
      >
        <Eye size={14} aria-hidden="true" />
        View User
      </button>

      {access?.canManagePermissions && (
        <button
          type="button"
          role="menuitem"
          className="um-dropdown-item"
          onClick={() => {
            onClose()
            onManagePermissions(user)
          }}
        >
          <ShieldCheck size={14} aria-hidden="true" />
          Manage Permissions
        </button>
      )}

      {access?.canEdit && (
        <button
          type="button"
          role="menuitem"
          className="um-dropdown-item"
          onClick={() => {
            onClose()
            onEditUser(user)
          }}
        >
          <Pencil size={14} aria-hidden="true" />
          Edit User
        </button>
      )}

      {access?.canEdit && onResetPassword && (
        <button
          type="button"
          role="menuitem"
          className="um-dropdown-item"
          onClick={() => {
            onClose()
            onResetPassword(user)
          }}
        >
          <KeyRound size={14} aria-hidden="true" />
          Reset Password
        </button>
      )}

      {access?.canToggleStatus && (
        <>
          <div className="um-dropdown-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className={`um-dropdown-item ${
              user.is_active
                ? 'um-dropdown-item--danger'
                : 'um-dropdown-item--positive'
            }`}
            onClick={() => {
              onClose()
              onToggleStatus(user, !user.is_active)
            }}
          >
            <Power size={14} aria-hidden="true" />
            {user.is_active ? 'Deactivate User' : 'Activate User'}
          </button>
        </>
      )}
    </div>,
    document.body
  )
}

export default ActionMenuPortal
