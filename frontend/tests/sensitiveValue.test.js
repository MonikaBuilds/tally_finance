import test from 'node:test'
import assert from 'node:assert/strict'

import { placeholderFor } from '../src/components/dashboard/masking.js'

test('replaces every digit but keeps the currency shape', () => {
  assert.equal(placeholderFor('₹36,30,000'), '₹00,00,000')
  assert.equal(placeholderFor('₹5,00,000'), '₹0,00,000')
})

test('the real digits never survive into the placeholder', () => {
  // The whole point of the mask: what is rendered while hidden must not
  // contain the figure, so copy/paste and Ctrl+F cannot recover it.
  const real = '₹1,23,456.78'
  const masked = placeholderFor(real)

  assert.ok(!masked.includes('1'))
  assert.ok(!masked.includes('23'))
  assert.ok(!masked.includes('456'))
  assert.equal(masked.replace(/\D/g, ''), real.replace(/\D/g, '').replace(/\d/g, '0'))
})

test('handles negatives and paise without changing length', () => {
  assert.equal(placeholderFor('-₹20,00,000'), '-₹00,00,000')
  // 5,19,053.47 -> one digit in the first group, five after commas.
  assert.equal(placeholderFor('₹5,19,053.47'), '₹0,00,000.00')
  assert.equal(placeholderFor('₹5,19,053.47').length, '₹5,19,053.47'.length)
})

test('handles compact axis labels', () => {
  assert.equal(placeholderFor('₹40L'), '₹00L')
  assert.equal(placeholderFor('-₹10L'), '-₹00L')
})

test('falls back to an em dash for missing values', () => {
  assert.equal(placeholderFor(null), '—')
  assert.equal(placeholderFor(undefined), '—')
  assert.equal(placeholderFor(''), '—')
  assert.equal(placeholderFor('   '), '—')
})

test('a value with no digits is returned unchanged', () => {
  assert.equal(placeholderFor('Unavailable'), 'Unavailable')
  assert.equal(placeholderFor('—'), '—')
})
