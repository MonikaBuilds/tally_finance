import { formatAmount } from '../../utils/stockFormat.js'

export function filterTaxLedgers(ledgers = [], query = '') {
  const needle = String(query || '').trim().toLowerCase()
  const items = Array.isArray(ledgers) ? ledgers : []
  if (!needle) return items
  return items.filter(
    (item) =>
      (item.name || '').toLowerCase().includes(needle) ||
      (item.parent || '').toLowerCase().includes(needle) ||
      (item.head || '').toLowerCase().includes(needle)
  )
}

export function formatTaxBalance(amount, side) {
  const num = Number(amount) || 0
  if (num === 0) return formatAmount(0)
  return `${formatAmount(num)}${side ? ` ${side}` : ''}`
}

export function buildTaxLedgerLink(ledgerName, asOn, companyFy) {
  const params = new URLSearchParams()
  if (ledgerName) params.set('ledger', ledgerName)
  if (companyFy?.from) params.set('from', companyFy.from)
  const to = asOn || companyFy?.to
  if (to) params.set('to', to)
  return `/reports/account-books/ledger?${params.toString()}`
}
