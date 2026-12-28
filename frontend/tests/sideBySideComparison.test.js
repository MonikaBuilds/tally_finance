import test from 'node:test'
import assert from 'node:assert/strict'

import {
  formatChangePct,
  formatComparisonNumber,
  formatSignedVariance,
  getChangeTone,
} from '../src/utils/comparisonFormat.js'

test('formatComparisonNumber handles null, negative, and Indian currency formatting', () => {
  assert.equal(formatComparisonNumber(null), '—')
  assert.equal(formatComparisonNumber(150000, { currency: true }), '₹1,50,000.00')
  assert.equal(formatComparisonNumber(-1200.5, { currency: false }), '(-)1,200.50')
})

test('formatSignedVariance prefixes + and - clearly', () => {
  assert.equal(formatSignedVariance(null), '—')
  assert.equal(formatSignedVariance(0, { currency: true }), '₹0.00')
  assert.equal(formatSignedVariance(25000, { currency: true }), '+₹25,000.00')
  assert.equal(formatSignedVariance(-12000, { currency: true }), '-₹12,000.00')
})

test('formatChangePct handles zero previous value safely without NaN or Infinity', () => {
  assert.equal(formatChangePct(null), 'New')
  assert.equal(formatChangePct(0), '0.00%')
  assert.equal(formatChangePct(18.75), '+18.75%')
  assert.equal(formatChangePct(-12.5), '-12.50%')
})

test('getChangeTone maps positive, negative, and flat changes accurately', () => {
  assert.equal(getChangeTone('up', 100), 'positive')
  assert.equal(getChangeTone('down', -100), 'negative')
  assert.equal(getChangeTone('flat', 0), 'neutral')
  assert.equal(getChangeTone('flat', null), 'neutral')
})
