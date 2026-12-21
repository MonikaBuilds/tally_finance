/**
 * Drive Account Books register columns and display mode from the backend
 * register response so adding/toggling amount columns never requires a
 * separate frontend list.
 */

const DEFAULT_COUNT_COLUMNS = [
  { key: 'month', label: 'Particulars' },
  { key: 'total_vouchers', label: 'Total Vouchers', align: 'right' },
  { key: 'cancelled_vouchers', label: '(cancelled)', align: 'right' },
]

const DEFAULT_AMOUNT_COLUMNS = [
  { key: 'month', label: 'Particulars' },
  { key: 'debit', label: 'Debit', align: 'right' },
  { key: 'credit', label: 'Credit', align: 'right' },
  { key: 'closing_balance', label: 'Closing Balance', align: 'right' },
]

function columnRenderer(key, formatAmount) {
  switch (key) {
    case 'total_vouchers':
      return (row) => row.total_vouchers || ''
    case 'cancelled_vouchers':
      return (row) => (row.cancelled_vouchers ? row.cancelled_vouchers : '')
    case 'debit':
      return (row) => (row.debit ? formatAmount(row.debit) : '')
    case 'credit':
      return (row) => (row.credit ? formatAmount(row.credit) : '')
    case 'closing_balance':
      return (row) =>
        row.closing_balance
          ? `${formatAmount(row.closing_balance)}${row.balance_type ? ` ${row.balance_type}` : ''}`
          : ''
    default:
      return undefined
  }
}

export function resolveRegisterDisplay(response, formatAmount) {
  const backendColumns = Array.isArray(response?.columns) && response.columns.length
    ? response.columns
    : null

  const showAmounts = Boolean(
    response?.show_amounts ??
    (backendColumns && backendColumns.some((col) => col.key === 'debit' || col.key === 'credit'))
  )

  const baseColumns = backendColumns || (showAmounts ? DEFAULT_AMOUNT_COLUMNS : DEFAULT_COUNT_COLUMNS)

  const columns = baseColumns.map((col) => {
    const render = columnRenderer(col.key, formatAmount)
    return render ? { ...col, render } : { ...col }
  })

  return { showAmounts, columns }
}
