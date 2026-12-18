import { formatCurrencyExact } from '../../utils/format'

// Tally prints a negative flow as (-)1,00,000.00. Positive and zero values
// use the app's normal exact-currency format.
export function formatFlow(value) {
  if (value === undefined || value === null || value === '') return '-'

  const number = Number(value)
  if (Number.isFinite(number) && number < 0) {
    return `(-)${formatCurrencyExact(Math.abs(number))}`
  }

  return formatCurrencyExact(value)
}

export function isNegative(value) {
  return Number(value) < 0
}
