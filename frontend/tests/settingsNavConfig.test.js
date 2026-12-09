import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getVisibleSettingsNav,
  resolveLegacySettingsRedirect,
  resolveSettingsRoute,
} from '../src/pages/settings/settingsNavConfig.js'

test('getVisibleSettingsNav enforces role-based visibility', () => {
  const normalNav = getVisibleSettingsNav({ roles: ['user'] })
  assert.deepEqual(
    normalNav.map((item) => item.id),
    ['security', 'appearance']
  )

  const adminNav = getVisibleSettingsNav({ roles: ['admin'] })
  assert.deepEqual(
    adminNav.map((item) => item.id),
    ['security', 'appearance', 'user-management']
  )
  assert.deepEqual(
    adminNav[2].children.map((c) => c.id),
    ['users', 'activity-logs', 'roles-permissions']
  )
})

test('resolveSettingsRoute resolves hub, nested child, and unauthorized access', () => {
  const normalNav = getVisibleSettingsNav({ roles: ['user'] })
  assert.equal(resolveSettingsRoute('/settings', normalNav).view, 'hub')

  const denied = resolveSettingsRoute('/settings/user-management/activity-logs', normalNav)
  assert.equal(denied.unauthorized, true)

  const unknown = resolveSettingsRoute('/settings/nonexistent', normalNav)
  assert.equal(unknown.unknown, true)

  const adminNav = getVisibleSettingsNav({ roles: ['superadmin'] })
  const userMgmt = resolveSettingsRoute('/settings/user-management', adminNav)
  assert.equal(userMgmt.view, 'category')
  assert.equal(userMgmt.activeParent.id, 'user-management')
  assert.equal(userMgmt.activeChild, null)

  const activity = resolveSettingsRoute('/settings/user-management/activity-logs', adminNav)
  assert.equal(activity.view, 'section')
  assert.equal(activity.activeParent.id, 'user-management')
  assert.equal(activity.activeChild.id, 'activity-logs')
})

test('resolveLegacySettingsRedirect maps legacy ?tab links safely', () => {
  assert.equal(
    resolveLegacySettingsRedirect(new URLSearchParams('tab=security'), false),
    '/settings/security'
  )
  assert.equal(
    resolveLegacySettingsRedirect(new URLSearchParams('tab=users&subtab=activity'), true),
    '/settings/user-management/activity-logs'
  )
  assert.equal(
    resolveLegacySettingsRedirect(new URLSearchParams('tab=users&subtab=activity'), false),
    '/settings'
  )
})
