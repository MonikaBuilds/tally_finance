import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildActionFilterOptions,
  buildAuditQueryString,
  extractBeforeAfterChanges,
  formatActivityHeadline,
  formatReadableResource,
  getActionMeta,
  getEventColorTone,
  getResultBadgeClass,
  summarizeAuditDetails,
} from '../src/components/admin/auditVisuals.js'

test('getActionMeta formats known and fallback actions', () => {
  assert.deepEqual(getActionMeta('LOGIN_SUCCESS'), {
    label: 'Login Success',
    tone: 'blue',
    category: 'auth',
  })
  assert.deepEqual(getActionMeta('CUSTOM_AUDIT_EVENT'), {
    label: 'Custom Audit Event',
    tone: 'muted',
    category: 'system',
  })
})

test('getResultBadgeClass maps SUCCESS, DENIED, and FAILURE', () => {
  assert.equal(getResultBadgeClass('SUCCESS'), 'um-badge um-badge--emerald')
  assert.equal(getResultBadgeClass('DENIED'), 'um-badge um-badge--amber')
  assert.equal(getResultBadgeClass('FAILURE'), 'um-badge um-badge--rose')
})

test('summarizeAuditDetails extracts concise summary safely', () => {
  assert.equal(
    summarizeAuditDetails(
      JSON.stringify({ target_username: 'mansi', permission_code: 'financial' })
    ),
    '@mansi · financial'
  )
  assert.equal(
    summarizeAuditDetails(JSON.stringify({ question_preview: 'Total sales?' })),
    'Total sales?'
  )
  assert.equal(summarizeAuditDetails(null), '—')
})

test('formatReadableResource translates PDF/Excel report endpoints to readable names', () => {
  assert.equal(
    formatReadableResource('/api/v1/reports/profit-loss/export/pdf', null),
    'Profit & Loss (PDF)'
  )
  assert.equal(
    formatReadableResource('/api/v1/reports/balance-sheet/export/xlsx', null),
    'Balance Sheet (Excel)'
  )
  assert.equal(
    formatReadableResource('/api/v1/chat/exports/123.xlsx', null),
    'AI Assistant Export (Excel)'
  )
})

test('buildActionFilterOptions merges dynamic backend actions and excludes REPORT_VIEW', () => {
  const options = buildActionFilterOptions(['REPORT_VIEW', 'FUTURE_CUSTOM_EVENT'])
  assert.equal(options.some((o) => o.value === 'REPORT_VIEW'), false)
  assert.equal(
    options.some((o) => o.value === 'FUTURE_CUSTOM_EVENT' && o.label === 'Future Custom Event'),
    true
  )
  assert.equal(options.some((o) => o.value === 'LOGIN_SUCCESS'), true)
})

test('buildAuditQueryString omits empty filters and trims search query', () => {
  const qs = buildAuditQueryString({
    page: 2,
    pageSize: 20,
    q: '  mansi  ',
    category: 'reports',
    username: '',
    action: 'LOGIN_SUCCESS',
    company: 'ABC Pvt Ltd',
    result: 'SUCCESS',
    fromDate: '2026-12-01',
    toDate: '',
  })
  assert.equal(
    qs,
    'page=2&page_size=20&q=mansi&category=reports&action=LOGIN_SUCCESS&company=ABC+Pvt+Ltd&result=SUCCESS&from_date=2026-12-01'
  )
})

test('getEventColorTone, formatActivityHeadline, and extractBeforeAfterChanges', () => {
  assert.equal(getEventColorTone('REPORT_EXPORT', 'SUCCESS'), 'emerald')
  assert.equal(getEventColorTone('REPORT_EXPORT', 'FAILURE'), 'rose')
  assert.equal(getEventColorTone('PERMISSION_ASSIGN', 'SUCCESS'), 'purple')

  assert.equal(
    formatActivityHeadline({
      action: 'REPORT_EXPORT',
      resource: '/api/v1/reports/profit-loss/export/pdf',
      details_json: null,
    }),
    'Downloaded Profit & Loss (PDF)'
  )

  const changes = extractBeforeAfterChanges({
    action: 'USER_ROLE_CHANGE',
    result: 'SUCCESS',
    details_json: JSON.stringify({
      previous_roles: ['user'],
      role_name: 'admin',
    }),
  })
  assert.deepEqual(changes, [
    { field: 'Role', before: 'user', after: 'admin' },
  ])
})
