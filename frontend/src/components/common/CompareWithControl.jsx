import { useEffect, useState } from 'react'
import { GitCompareArrows } from 'lucide-react'
import { useFetch } from '../../hooks/useFetch'
import { getStoredSelectedCompany, normalizeCompanyName } from '../../utils/companySelection'

const BASE_OPTIONS = [
  { value: '', label: 'None (Single Period)' },
  { value: 'previous_period', label: 'Previous Period' },
  { value: 'last_fy', label: 'Last Financial Year' },
  { value: 'last_month', label: 'Last Month' },
]

/**
 * Reusable "Compare With" selector shared by Profit & Loss, Balance Sheet,
 * and the Dashboard's Sales vs Purchases panel.
 *
 * Queries /tally/budgets for the active company so the "Budget" option only
 * renders when real Budget masters exist in Tally.
 */
function CompareWithControl({
  value,
  onChange,
  budgetName = '',
  onBudgetChange,
  id = 'compare-with-select',
  compact = false,
  disabled = false,
}) {
  const [selectedCompany, setSelectedCompany] = useState(() => getStoredSelectedCompany())

  useEffect(() => {
    function handleCompanyChange(event) {
      setSelectedCompany(
        normalizeCompanyName(event?.detail?.company) ?? getStoredSelectedCompany(),
      )
    }
    window.addEventListener('tfi:company-changed', handleCompanyChange)
    return () => window.removeEventListener('tfi:company-changed', handleCompanyChange)
  }, [])

  const budgetPath = selectedCompany
    ? `/tally/budgets?company_name=${encodeURIComponent(selectedCompany)}`
    : '/tally/budgets'

  const { data: budgetData } = useFetch(budgetPath, { timeoutMs: 12000 })
  const budgets = Array.isArray(budgetData?.budgets) ? budgetData.budgets : []
  const budgetAvailable = Boolean(budgetData?.available) && budgets.length > 0

  // If the user switches to a company that has no Tally budgets while "budget"
  // was selected, reset cleanly back to single-period mode.
  useEffect(() => {
    if (value === 'budget' && budgetData && !budgetAvailable) {
      onChange('')
    }
  }, [value, budgetData, budgetAvailable, onChange])

  const options = budgetAvailable
    ? [...BASE_OPTIONS, { value: 'budget', label: 'Budget' }]
    : BASE_OPTIONS

  return (
    <div className={`compare-control${compact ? ' compare-control--compact' : ''}`}>
      <label className="compare-control-label" htmlFor={id}>
        <GitCompareArrows size={14} aria-hidden="true" />
        <span>Compare With</span>
      </label>

      <select
        id={id}
        className="compare-control-select"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        {options.map((opt) => (
          <option key={opt.value || 'none'} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>

      {value === 'budget' && budgetAvailable && budgets.length > 1 && onBudgetChange && (
        <select
          className="compare-control-select"
          aria-label="Select Tally budget"
          value={budgetName || budgets[0]?.name || ''}
          onChange={(event) => onBudgetChange(event.target.value)}
          disabled={disabled}
        >
          {budgets.map((b) => (
            <option key={b.name} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

export default CompareWithControl
