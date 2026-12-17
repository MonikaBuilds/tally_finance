export const DEFAULT_TAX_TAB = 'gst'

export const TAX_TABS = [
  { key: 'gst', label: 'GST Summary' },
  { key: 'tds', label: 'TDS Summary' },
]

export function normalizeTaxTab(value) {
  const clean = String(value || '').trim().toLowerCase()
  return TAX_TABS.some((tab) => tab.key === clean) ? clean : DEFAULT_TAX_TAB
}
