import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, LogOut, X } from 'lucide-react'

function LogoutConfirmModal({ open, onCancel, onConfirm }) {
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) {
      return undefined
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape' && !submitting) {
        onCancel()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, submitting, onCancel])

  if (!open || typeof document === 'undefined') {
    return null
  }

  async function handleConfirm() {
    setSubmitting(true)
    try {
      await onConfirm()
    } finally {
      setSubmitting(false)
    }
  }

  return createPortal(
    <div
      className="um-modal-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !submitting) {
          onCancel()
        }
      }}
    >
      <div
        className="logout-confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="logout-confirm-title"
      >
        <button
          type="button"
          className="um-icon-close logout-confirm-close"
          onClick={onCancel}
          disabled={submitting}
          aria-label="Cancel logout"
        >
          <X size={18} />
        </button>

        <div className="logout-confirm-icon" aria-hidden="true">
          <LogOut size={22} />
        </div>

        <h2 id="logout-confirm-title">Do you really want to log out?</h2>
        <p>
          You will need to sign in again with your username and password to access your workspace.
        </p>

        <div className="logout-confirm-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onCancel}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn logout-confirm-btn"
            onClick={handleConfirm}
            disabled={submitting}
          >
            {submitting ? (
              <>
                <Loader2 size={15} className="spin" aria-hidden="true" />
                Logging out...
              </>
            ) : (
              <>
                <LogOut size={15} aria-hidden="true" />
                Yes, Log Out
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

export default LogoutConfirmModal
