import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'

function useClickOutside(ref, isOpen, onClose) {
  useEffect(() => {
    if (!isOpen) return undefined

    function handleMouseDown(event) {
      if (ref.current && !ref.current.contains(event.target)) {
        onClose()
      }
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        onClose()
      }
    }

    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [ref, isOpen, onClose])
}

export function CompanySelect({
  options = [],
  value = '',
  onChange,
  placeholder = 'Select company...',
  ariaLabel = 'Select company',
  variant = 'topbar',
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const containerRef = useRef(null)
  const searchRef = useRef(null)

  useClickOutside(containerRef, open, () => setOpen(false))

  useEffect(() => {
    if (open && options.length > 5) {
      searchRef.current?.focus()
    }
    if (!open) {
      setQuery('')
    }
  }, [open, options.length])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((item) => item.toLowerCase().includes(q))
  }, [options, query])

  const displayLabel = value || placeholder

  return (
    <div
      ref={containerRef}
      className={`custom-company-select custom-company-select--${variant}${open ? ' is-open' : ''}`}
    >
      <button
        type="button"
        className="custom-company-trigger"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={displayLabel}
      >
        <span className={`custom-company-value${!value ? ' is-placeholder' : ''}`}>
          {displayLabel}
        </span>
        <ChevronDown size={14} className="custom-company-chevron" aria-hidden="true" />
      </button>

      {open && (
        <div className="custom-company-menu" role="listbox" aria-label={ariaLabel}>
          {options.length > 5 && (
            <div className="custom-company-search">
              <Search size={13} aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search companies..."
                aria-label="Search companies"
              />
            </div>
          )}

          <div className="custom-company-list">
            {filtered.length === 0 ? (
              <div className="custom-company-empty">No matching companies</div>
            ) : (
              filtered.map((item) => {
                const selected = item === value
                return (
                  <button
                    key={item}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`custom-company-option${selected ? ' is-selected' : ''}`}
                    onClick={() => {
                      onChange?.(item)
                      setOpen(false)
                    }}
                    title={item}
                  >
                    <span className="custom-company-option-label">{item}</span>
                    {selected && (
                      <Check size={14} className="custom-company-option-check" aria-hidden="true" />
                    )}
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function CompanyMultiSelect({
  options = [],
  selected = [],
  onChange,
  disabled = false,
  placeholder = 'Select companies...',
  ariaLabel = 'Select companies',
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const containerRef = useRef(null)
  const searchRef = useRef(null)

  useClickOutside(containerRef, open, () => setOpen(false))

  useEffect(() => {
    if (open && options.length > 5) {
      searchRef.current?.focus()
    }
    if (!open) {
      setQuery('')
    }
  }, [open, options.length])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((item) => item.toLowerCase().includes(q))
  }, [options, query])

  function toggleItem(company) {
    if (disabled) return
    const exists = selected.includes(company)
    const next = exists
      ? selected.filter((c) => c !== company)
      : [...selected, company]
    onChange?.(next)
  }

  return (
    <div
      ref={containerRef}
      className={`custom-company-multiselect${open ? ' is-open' : ''}${disabled ? ' is-disabled' : ''}`}
    >
      <button
        type="button"
        className="custom-company-trigger custom-company-multiselect-trigger"
        onClick={() => !disabled && setOpen((prev) => !prev)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={selected.length ? selected.join(', ') : placeholder}
      >
        {selected.length === 0 ? (
          <span className="custom-company-value is-placeholder">
            {placeholder}
          </span>
        ) : (
          <span className="custom-company-tags">
            {selected.slice(0, 2).map((item) => (
              <span key={item} className="custom-company-tag">
                {item}
              </span>
            ))}
            {selected.length > 2 && (
              <span className="custom-company-count">+{selected.length - 2}</span>
            )}
          </span>
        )}
        <ChevronDown size={14} className="custom-company-chevron" aria-hidden="true" />
      </button>

      {open && !disabled && (
        <div className="custom-company-menu custom-company-multiselect-menu" role="listbox" aria-multiselectable="true">
          {options.length > 5 && (
            <div className="custom-company-search">
              <Search size={13} aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search companies..."
                aria-label="Search companies"
              />
            </div>
          )}

          {options.length > 1 && (
            <div className="custom-company-actions">
              <button
                type="button"
                onClick={() => onChange?.([...options])}
                disabled={selected.length === options.length}
              >
                Select all
              </button>
              <button
                type="button"
                onClick={() => onChange?.([])}
                disabled={selected.length === 0}
              >
                Clear
              </button>
            </div>
          )}

          <div className="custom-company-list">
            {filtered.length === 0 ? (
              <div className="custom-company-empty">No matching companies</div>
            ) : (
              filtered.map((item) => {
                const isChecked = selected.includes(item)
                return (
                  <button
                    key={item}
                    type="button"
                    role="option"
                    aria-selected={isChecked}
                    className={`custom-company-option${isChecked ? ' is-selected' : ''}`}
                    onClick={() => toggleItem(item)}
                    title={item}
                  >
                    <span className={`custom-company-checkbox${isChecked ? ' is-checked' : ''}`}>
                      {isChecked && <Check size={11} strokeWidth={3} aria-hidden="true" />}
                    </span>
                    <span className="custom-company-option-label">{item}</span>
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}
