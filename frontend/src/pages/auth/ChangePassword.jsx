import { useState } from 'react'
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogOut,
  ShieldCheck,
} from 'lucide-react'
import { apiPost } from '../../api/client'
import { PASSWORD_MAX_LENGTH, validatePassword } from './passwordValidation'
import './Login.css'

function ChangePassword({
  currentUser,
  onPasswordChanged,
  onLogout,
  embedded = false,
}) {
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showOld, setShowOld] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [loading, setLoading] = useState(false)

  const mustChange = Boolean(currentUser?.must_change_password)

  function validateNewPasswordField(value, currentOld = oldPassword) {
    if (!value) {
      return ''
    }
    return (
      validatePassword(value, {
        username: currentUser?.username || '',
        currentPassword: currentOld || null,
      }) || ''
    )
  }

  function validateConfirmField(value, currentNew = newPassword) {
    if (!value) {
      return ''
    }
    return value !== currentNew ? 'Passwords do not match.' : ''
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setSuccessMessage('')

    const nextErrors = {}
    if (!oldPassword) {
      nextErrors.oldPassword = 'Old password is required.'
    }
    const newErr = validatePassword(newPassword, {
      username: currentUser?.username || '',
      currentPassword: oldPassword || null,
    })
    if (newErr) {
      nextErrors.newPassword = newErr
    }
    if (!confirmPassword) {
      nextErrors.confirmPassword = 'Please confirm your new password.'
    } else if (newPassword !== confirmPassword) {
      nextErrors.confirmPassword = 'Passwords do not match.'
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      setSubmitError('')
      return
    }

    setFieldErrors({})
    setSubmitError('')
    setLoading(true)

    try {
      await apiPost('/auth/change-password', {
        current_password: oldPassword,
        new_password: newPassword,
      })

      setOldPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setSuccessMessage('Password updated successfully.')
      onPasswordChanged?.()
    } catch (err) {
      const msg =
        err?.message || 'Unable to update password. Please verify your old password.'
      if (/current password|old password|incorrect/i.test(msg)) {
        setFieldErrors({ oldPassword: 'Old password is incorrect.' })
        setSubmitError('')
      } else {
        setSubmitError(msg)
      }
    } finally {
      setLoading(false)
    }
  }

  const card = (
    <section
      className={`login-card${embedded ? ' login-card--embedded' : ''}`}
      aria-labelledby="change-password-title"
    >
      {!embedded && (
        <div className="login-brand">
          <div className="login-logo">
            <BarChart3 size={22} />
          </div>
          <div className="login-brand-copy">
            <strong>Tally Finance</strong>
            <span>Financial Intelligence</span>
          </div>
        </div>
      )}

      <div className="login-heading">
        <h1 id="change-password-title">
          {mustChange ? 'Update your password' : 'Password & Security'}
        </h1>
        <p>
          {mustChange
            ? `Welcome${currentUser?.username ? `, ${currentUser.username}` : ''}. Please update your password to continue.`
            : 'Update your account password to keep your workspace secure.'}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="login-form" noValidate>
        <div className="login-field">
          <label htmlFor="old-password">Old Password</label>
          <div className="login-input-wrapper">
            <Lock size={16} className="login-input-icon" aria-hidden="true" />
            <input
              id="old-password"
              type={showOld ? 'text' : 'password'}
              value={oldPassword}
              onChange={(e) => {
                setOldPassword(e.target.value)
                setFieldErrors((prev) => ({ ...prev, oldPassword: '' }))
                if (submitError) setSubmitError('')
                if (successMessage) setSuccessMessage('')
              }}
              placeholder="Enter old password"
              autoComplete="current-password"
              autoFocus={mustChange}
              disabled={loading}
              aria-invalid={Boolean(fieldErrors.oldPassword)}
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowOld((v) => !v)}
              aria-label={showOld ? 'Hide old password' : 'Show old password'}
              disabled={loading}
            >
              {showOld ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {fieldErrors.oldPassword && (
            <p className="auth-field-error" role="alert">
              {fieldErrors.oldPassword}
            </p>
          )}
        </div>

        <div className="login-field">
          <label htmlFor="new-password">New Password</label>
          <div className="login-input-wrapper">
            <Lock size={16} className="login-input-icon" aria-hidden="true" />
            <input
              id="new-password"
              type={showNew ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => {
                const next = e.target.value
                setNewPassword(next)
                setFieldErrors((prev) => ({
                  ...prev,
                  newPassword: '',
                  confirmPassword:
                    confirmPassword && next === confirmPassword ? '' : prev.confirmPassword,
                }))
                if (submitError) setSubmitError('')
                if (successMessage) setSuccessMessage('')
              }}
              onBlur={() => {
                const err = validateNewPasswordField(newPassword)
                if (err) {
                  setFieldErrors((prev) => ({ ...prev, newPassword: err }))
                }
              }}
              placeholder="Enter new password"
              autoComplete="new-password"
              maxLength={PASSWORD_MAX_LENGTH}
              disabled={loading}
              aria-invalid={Boolean(fieldErrors.newPassword)}
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowNew((v) => !v)}
              aria-label={showNew ? 'Hide new password' : 'Show new password'}
              disabled={loading}
            >
              {showNew ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {fieldErrors.newPassword && (
            <p className="auth-field-error" role="alert">
              {fieldErrors.newPassword}
            </p>
          )}
        </div>

        <div className="login-field">
          <label htmlFor="confirm-password">Confirm Password</label>
          <div className="login-input-wrapper">
            <Lock size={16} className="login-input-icon" aria-hidden="true" />
            <input
              id="confirm-password"
              type={showConfirm ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value)
                setFieldErrors((prev) => ({ ...prev, confirmPassword: '' }))
                if (submitError) setSubmitError('')
                if (successMessage) setSuccessMessage('')
              }}
              onBlur={() => {
                const err = validateConfirmField(confirmPassword)
                if (err) {
                  setFieldErrors((prev) => ({ ...prev, confirmPassword: err }))
                }
              }}
              placeholder="Confirm new password"
              autoComplete="new-password"
              maxLength={PASSWORD_MAX_LENGTH}
              disabled={loading}
              aria-invalid={Boolean(fieldErrors.confirmPassword)}
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowConfirm((v) => !v)}
              aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
              disabled={loading}
            >
              {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {fieldErrors.confirmPassword && (
            <p className="auth-field-error" role="alert">
              {fieldErrors.confirmPassword}
            </p>
          )}
        </div>

        {submitError && (
          <div className="login-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{submitError}</span>
          </div>
        )}

        {successMessage && (
          <div className="auth-success" role="status">
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>{successMessage}</span>
          </div>
        )}

        <button type="submit" className="login-submit" disabled={loading}>
          {loading ? (
            <>
              <Loader2 size={17} className="spin" aria-hidden="true" />
              <span>Saving…</span>
            </>
          ) : (
            <>
              <span>{mustChange ? 'Update Password & Continue' : 'Save Password'}</span>
              <ArrowRight size={17} aria-hidden="true" />
            </>
          )}
        </button>

        {!embedded && onLogout && (
          <button
            type="button"
            className="login-secondary-action auth-signout-btn"
            onClick={onLogout}
            disabled={loading}
          >
            <LogOut size={15} aria-hidden="true" />
            <span>Sign out</span>
          </button>
        )}
      </form>

      {!embedded && (
        <div className="login-security">
          <ShieldCheck size={14} aria-hidden="true" />
          <span>Your session remains encrypted and protected</span>
        </div>
      )}
    </section>
  )

  if (embedded) {
    return card
  }

  return (
    <div className="login-page">
      <main className="login-main">{card}</main>
    </div>
  )
}

export default ChangePassword
