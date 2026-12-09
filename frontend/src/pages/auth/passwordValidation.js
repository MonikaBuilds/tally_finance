export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_LENGTH = 16

export const USERNAME_MIN_LENGTH = 3
export const USERNAME_MAX_LENGTH = 50

const USERNAME_PATTERN = /^[A-Za-z0-9._-]+$/

export function validateUsername(username) {
  const clean = typeof username === 'string' ? username.trim() : ''

  if (!clean) {
    return 'Username is required.'
  }
  if (/\s/.test(clean)) {
    return 'Username cannot contain spaces.'
  }
  if (clean.length < USERNAME_MIN_LENGTH || clean.length > USERNAME_MAX_LENGTH) {
    return `Username must be ${USERNAME_MIN_LENGTH} to ${USERNAME_MAX_LENGTH} characters.`
  }
  if (!USERNAME_PATTERN.test(clean)) {
    return 'Username may only contain letters, numbers, dots (.), underscores (_), and hyphens (-).'
  }
  return null
}

export function getPasswordChecks(password = '', username = '') {
  const value = typeof password === 'string' ? password : ''
  const cleanUser = typeof username === 'string' ? username.trim().toLowerCase() : ''

  const checks = [
    {
      id: 'length',
      label: `${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters`,
      passed:
        value.length >= PASSWORD_MIN_LENGTH &&
        value.length <= PASSWORD_MAX_LENGTH,
    },
    {
      id: 'no-spaces',
      label: 'No spaces',
      passed: value.length > 0 && !/\s/.test(value),
    },
    {
      id: 'uppercase',
      label: 'One uppercase letter (A–Z)',
      passed: /[A-Z]/.test(value),
    },
    {
      id: 'lowercase',
      label: 'One lowercase letter (a–z)',
      passed: /[a-z]/.test(value),
    },
    {
      id: 'number',
      label: 'One number (0–9)',
      passed: /\d/.test(value),
    },
    {
      id: 'special',
      label: 'One special character (!@#$...)',
      passed: /[^A-Za-z0-9\s]/.test(value),
    },
  ]

  if (cleanUser) {
    checks.push({
      id: 'not-username',
      label: 'Different from username',
      passed: value.length > 0 && value.toLowerCase() !== cleanUser,
    })
  }

  return checks
}

export function validatePassword(
  password,
  { username = '', currentPassword = null } = {}
) {
  if (typeof password !== 'string' || !password) {
    return 'Password is required.'
  }
  if (/\s/.test(password)) {
    return 'Password cannot contain spaces.'
  }
  if (
    password.length < PASSWORD_MIN_LENGTH ||
    password.length > PASSWORD_MAX_LENGTH
  ) {
    return `Password must be ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must include at least one uppercase letter.'
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must include at least one lowercase letter.'
  }
  if (!/\d/.test(password)) {
    return 'Password must include at least one number.'
  }
  if (!/[^A-Za-z0-9\s]/.test(password)) {
    return 'Password must include at least one special character.'
  }
  if (
    typeof username === 'string' &&
    username.trim() &&
    password.toLowerCase() === username.trim().toLowerCase()
  ) {
    return 'Password cannot be the same as your username.'
  }
  if (currentPassword !== null && password === currentPassword) {
    return 'New password must be different from your current password.'
  }
  return null
}
