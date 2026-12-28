import { formatCurrencyExact } from './format.js'

const EXACT_DECIMAL_FORMAT = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export function formatComparisonNumber(value, { currency = true, blankZero = false } = {}) {
  if (value === null || value === undefined || value === '') return '—'
  const num = Number(value)
  if (!Number.isFinite(num)) return '—'
  if (blankZero && Math.abs(num) < 0.005) return '0.00'
  if (currency) return formatCurrencyExact(num)
  return num < 0
    ? `(-)${EXACT_DECIMAL_FORMAT.format(Math.abs(num))}`
    : EXACT_DECIMAL_FORMAT.format(num)
}

export function formatSignedVariance(variance, { currency = true } = {}) {
  if (variance === null || variance === undefined) return '—'
  const num = Number(variance)
  if (!Number.isFinite(num)) return '—'
  if (Math.abs(num) < 0.005) return currency ? formatCurrencyExact(0) : '0.00'
  const formatted = currency
    ? formatCurrencyExact(Math.abs(num))
    : EXACT_DECIMAL_FORMAT.format(Math.abs(num))
  return num > 0 ? `+${formatted}` : `-${formatted}`
}

export function formatChangePct(changePct) {
  if (changePct === null || changePct === undefined) return 'New'
  const num = Number(changePct)
  if (!Number.isFinite(num)) return '—'
  if (Math.abs(num) < 0.005) return '0.00%'
  const sign = num > 0 ? '+' : '-'
  return `${sign}${Math.abs(num).toFixed(2)}%`
}

export function getChangeTone(direction, variance) {
  if (variance === null || variance === undefined) return 'neutral'
  const num = Number(variance)
  if (!Number.isFinite(num) || Math.abs(num) < 0.005 || direction === 'flat') return 'neutral'
  return num > 0 || direction === 'up' ? 'positive' : 'negative'
}
