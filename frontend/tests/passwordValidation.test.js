import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getPasswordChecks,
  validatePassword,
  validateUsername,
} from '../src/pages/auth/passwordValidation.js'

test('validatePassword enforces 8-16 character industry standard rules', () => {
  assert.match(validatePassword('Ab1!xyz'), /8 to 16/)
  assert.match(validatePassword('Abcdef1!Abcdef1!x'), /8 to 16/)
  assert.match(validatePassword('Abcd 1234!'), /spaces/)
  assert.match(validatePassword('abcd1234!'), /uppercase/)
  assert.match(validatePassword('ABCD1234!'), /lowercase/)
  assert.match(validatePassword('Abcdefgh!'), /number/)
  assert.match(validatePassword('Abcd1234'), /special/)
  assert.match(
    validatePassword('Mansi@123', { username: 'mansi@123' }),
    /same as your username/
  )
  assert.match(
    validatePassword('Valid@123', { currentPassword: 'Valid@123' }),
    /different/
  )

  assert.equal(validatePassword('Valid@123', { username: 'mansi' }), null)
  assert.equal(validatePassword('A1b2c3d4!@#$%^&*'), null)
})

test('validateUsername rejects spaces and invalid characters', () => {
  assert.match(validateUsername(''), /required/)
  assert.match(validateUsername('john doe'), /spaces/)
  assert.match(validateUsername('ab'), /3 to 50/)
  assert.match(validateUsername('user@name!'), /only contain/)
  assert.equal(validateUsername('mansi_01'), null)
})

test('getPasswordChecks reports all 6 rules accurately', () => {
  const checks = getPasswordChecks('Valid@123')
  assert.equal(checks.length, 6)
  assert.equal(checks.every((c) => c.passed), true)

  const withUser = getPasswordChecks('Admin@12', 'admin@12')
  assert.equal(withUser.length, 7)
  assert.equal(withUser.find((c) => c.id === 'not-username')?.passed, false)

  const weakChecks = getPasswordChecks('short')
  assert.equal(weakChecks.find((c) => c.id === 'length')?.passed, false)
  assert.equal(weakChecks.find((c) => c.id === 'uppercase')?.passed, false)
})
