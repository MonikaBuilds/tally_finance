import { useEffect, useRef, useState } from 'react'
import { BookmarkPlus, Save, Trash2, X } from 'lucide-react'

/*
 * Saved Day Book filters.
 *
 * Remembers a filter set (period, voucher type, view, basis, search,
 * detailed) under a name so a commonly used view can be re-applied in
 * one click. Storage is per user + company on the backend; the page
 * keeps the URL as the single source of truth, so "apply" simply
 * rewrites the URL parameters.
 *
 * Properties:
 *   savedFilters  list from GET /day-book/saved-filters
 *   canSave       whether the current view has anything worth saving
 *   onApply(params), onSave(name), onDelete(filterId)
 */
function SavedFiltersMenu({
  savedFilters,
  canSave,
  saving,
  error,
  onApply,
  onSave,
  onDelete,
}) {
  const [open, setOpen] = useState(false)
  const [showSave, setShowSave] = useState(false)
  const [name, setName] = useState('')
  const containerRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined

    function onDocClick(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false)
        setShowSave(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [open])

  const filters = Array.isArray(savedFilters) ? savedFilters : []

  async function handleSave(event) {
    event.preventDefault()
    const clean = name.trim()
    if (!clean) return

    const ok = await onSave(clean)
    if (ok) {
      setName('')
      setShowSave(false)
    }
  }

  return (
    <div className="daybook-saved" ref={containerRef}>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => {
          setOpen((value) => !value)
          setShowSave(false)
          setName('')
        }}
        aria-haspopup="true"
        aria-expanded={open}
      >
        <BookmarkPlus size={15} />
        Saved filters{filters.length ? ` (${filters.length})` : ''}
      </button>

      {open && (
        <div className="daybook-saved-panel" role="menu">
          {error && (
            <div className="um-inline-alert um-inline-alert--error" role="alert">
              {error}
            </div>
          )}

          {filters.length === 0 ? (
            <p className="um-muted-text daybook-saved-empty">
              No saved filters yet.
            </p>
          ) : (
            <ul className="daybook-saved-list">
              {filters.map((filter) => (
                <li key={filter.filter_id} className="daybook-saved-item">
                  <button
                    type="button"
                    className="daybook-saved-apply"
                    onClick={() => {
                      onApply(filter.params || {})
                      setOpen(false)
                    }}
                    title="Apply this filter"
                  >
                    {filter.name}
                  </button>
                  <button
                    type="button"
                    className="um-icon-close"
                    onClick={() => onDelete(filter.filter_id)}
                    disabled={saving}
                    aria-label={`Delete saved filter ${filter.name}`}
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="daybook-saved-save">
            {!showSave ? (
              <button
                type="button"
                className="btn btn-secondary daybook-saved-save-btn"
                onClick={() => {
                  setName('')
                  setShowSave(true)
                }}
                disabled={!canSave || saving}
                title={
                  canSave
                    ? 'Save the current filters'
                    : 'Set a period or filter first'
                }
              >
                <Save size={15} />
                Save current filters
              </button>
            ) : (
              <form className="daybook-saved-form" onSubmit={handleSave}>
                <input
                  type="text"
                  maxLength={120}
                  placeholder="Filter name, e.g. Sales · This month"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  disabled={saving}
                  autoFocus
                />
                <div className="daybook-saved-form-actions">
                  <button
                    type="button"
                    className="um-icon-close"
                    onClick={() => setShowSave(false)}
                    disabled={saving}
                    aria-label="Cancel saving filter"
                  >
                    <X size={15} />
                  </button>
                  <button type="submit" className="btn" disabled={saving}>
                    Save
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default SavedFiltersMenu
