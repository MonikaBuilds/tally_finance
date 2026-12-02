/*
 * Masking helpers, kept in their own module so the component file only
 * exports components (React Fast Refresh requirement).
 */

// How many trailing digits of a figure stay readable while it is hidden.
// Set to 0 for a full mask. Partial masking intentionally exposes these
// digits, so it is less private than a full mask: keep it small, and do
// not rely on it for highly sensitive values.
export const VISIBLE_DIGITS = 3

const BULLET = '•'

// One number inside a display string: digits, grouping commas and an
// optional decimal part. Everything else ("₹ ", "Dr", "−", "L") is text.
const NUMBER = /\d[\d,]*(?:\.\d+)?/g

/*
 * "₹36,30,000" -> "₹00,00,000": same punctuation and digit count, no data.
 *
 * Used as an invisible sizer behind the partial mask so a card keeps the
 * same width whether its figure is hidden or shown, and wherever a figure
 * has to be hidden without keeping any digit. It contains no real digits,
 * so copy/paste, Ctrl+F and the element inspector see only zeros.
 */
export function placeholderFor(display) {
  if (display === null || display === undefined) return '—'

  const text = String(display)
  if (!text.trim()) return '—'

  return text.replace(/\d/g, '0')
}

/*
 * Partial mask: every digit becomes a bullet except the last few.
 *
 *   "₹ 32,85,000 Dr"  ->  "₹ ••,••,000 Dr"
 *   "₹ 74,10,000"     ->  "₹ ••,••,000"
 *   "−₹ 4,00,000"     ->  "−₹ •,••,000"
 *
 * Rules that keep it from leaking more than intended:
 *  - Only the whole-number part ever shows digits; a decimal part is
 *    always fully masked.
 *  - A value with `visibleDigits` or fewer digits ("₹ 0", "₹ 850") is
 *    masked completely, otherwise the "partial" mask would be the number.
 *  - Never more than half of the digits are shown, so a short value such
 *    as "₹ 1,200" still keeps most of itself hidden.
 *
 * The result is built from the trailing digits only: the full value is
 * never rendered while a figure is hidden.
 */
export function maskAmount(display, visibleDigits = VISIBLE_DIGITS) {
  if (display === null || display === undefined) return '—'

  const text = String(display)
  if (!text.trim()) return '—'

  const keep = Math.max(0, Math.floor(Number(visibleDigits) || 0))

  return text.replace(NUMBER, (token) => {
    const [whole, fraction] = token.split('.')
    const total = (whole.match(/\d/g) || []).length

    const visible = total <= keep ? 0 : Math.min(keep, Math.floor(total / 2))
    const firstVisible = total - visible

    let seen = 0
    const maskedWhole = whole.replace(/\d/g, (digit) => {
      seen += 1
      return seen > firstVisible ? digit : BULLET
    })

    return fraction === undefined
      ? maskedWhole
      : `${maskedWhole}.${fraction.replace(/\d/g, BULLET)}`
  })
}
