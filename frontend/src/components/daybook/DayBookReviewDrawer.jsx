import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Circle,
  Loader2,
  MessageSquare,
  Trash2,
  X,
} from 'lucide-react'

import { formatDate } from '../../utils/format'

// "3-Sep-2025, 4:32 pm" for a comment timestamp.
function formatStamp(value) {
  if (!value) return ''

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''

  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function initials(name) {
  const clean = String(name || '?').trim()
  return clean ? clean.charAt(0).toUpperCase() : '?'
}

/*
 * The "review/comment" drawer for one Day Book voucher.
 *
 * Tally is read-only, so the Reviewed tick and the comment thread live
 * in TFI's own database, keyed on the voucher's stable identity. The
 * drawer is opened from the row's review icon; every write is reported
 * back through onReviewChange / onCommentAdded / onCommentDeleted so the
 * page can update the row without a full reload.
 */
function DayBookReviewDrawer({
  row,
  review,
  comments,
  savingReview,
  savingComment,
  error,
  onClose,
  onToggleReview,
  onAddComment,
  onDeleteComment,
}) {
  const [draft, setDraft] = useState('')
  const [validationError, setValidationError] = useState(null)

  const isReviewed = review?.status === 'reviewed'
  const thread = Array.isArray(comments) ? comments : []

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === 'Escape' && !savingComment) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [savingComment, onClose])

  if (!row) return null

  async function handleSubmit(event) {
    event.preventDefault()
    const text = draft.trim()

    if (!text) {
      setValidationError('Write a comment before posting.')
      return
    }

    setValidationError(null)
    const ok = await onAddComment(text)

    if (ok) setDraft('')
  }

  const displayError = validationError || error

  return (
    <div
      className="um-drawer-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !savingComment) {
          onClose()
        }
      }}
    >
      <aside
        className="um-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="daybook-review-title"
      >
        <div className="um-drawer-header">
          <div className="um-drawer-heading">
            <span className="um-drawer-heading-icon" aria-hidden="true">
              <MessageSquare size={18} />
            </span>
            <div>
              <h2 id="daybook-review-title">Voucher Review</h2>
              <p>
                {row.voucher_type} {row.voucher_number}
                {row.date ? ` · ${formatDate(row.date)}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="um-icon-close"
            onClick={onClose}
            aria-label="Close voucher review"
          >
            <X size={18} />
          </button>
        </div>

        <div className="um-drawer-body">
          <div className="um-drawer-user-card">
            <div className="daybook-review-meta">
              <strong>{row.particulars || '—'}</strong>
              <span className="um-drawer-user-sub">
                {row.voucher_type} {row.voucher_number}
                {row.date ? ` · ${formatDate(row.date)}` : ''}
              </span>
            </div>
          </div>

          {displayError && (
            <div className="um-inline-alert um-inline-alert--error" role="alert">
              {displayError}
            </div>
          )}

          <div className="daybook-review-status">
            <div>
              <strong>Review status</strong>
              <p className="um-drawer-user-sub">
                {isReviewed
                  ? `Marked reviewed${
                      review?.reviewed_by_name
                        ? ` by ${review.reviewed_by_name}`
                        : ''
                    }.`
                  : 'Not reviewed yet.'}
              </p>
            </div>

            <button
              type="button"
              className={
                isReviewed
                  ? 'btn btn-secondary daybook-review-toggle'
                  : 'btn daybook-review-toggle'
              }
              onClick={() => onToggleReview(isReviewed ? 'open' : 'reviewed')}
              disabled={savingReview}
            >
              {savingReview ? (
                <Loader2 size={15} className="spin" />
              ) : isReviewed ? (
                <Circle size={15} />
              ) : (
                <CheckCircle2 size={15} />
              )}
              {isReviewed ? 'Mark as open' : 'Mark reviewed'}
            </button>
          </div>

          <div className="um-drawer-section-head">
            <h3>Comments</h3>
            <p>Visible to everyone in your organization.</p>
          </div>

          {thread.length === 0 ? (
            <p className="um-muted-text">No comments yet.</p>
          ) : (
            <ul className="daybook-comment-list">
              {thread.map((item) => (
                <li key={item.comment_id} className="daybook-comment">
                  <span className="daybook-comment-avatar" aria-hidden="true">
                    {initials(item.created_by_name || item.created_by)}
                  </span>
                  <div className="daybook-comment-body">
                    <div className="daybook-comment-head">
                      <strong>{item.created_by_name || 'User'}</strong>
                      <span>{formatStamp(item.created_at)}</span>
                    </div>
                    <p>{item.comment}</p>
                  </div>
                  {item.can_delete && (
                    <button
                      type="button"
                      className="um-icon-close daybook-comment-delete"
                      onClick={() => onDeleteComment(item.comment_id)}
                      aria-label="Delete comment"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <form className="daybook-comment-form" onSubmit={handleSubmit}>
            <label htmlFor="daybook-comment-input" className="sr-only">
              Add a comment
            </label>
            <textarea
              id="daybook-comment-input"
              rows={3}
              maxLength={4000}
              placeholder="Add a note, e.g. “Checked with the vendor” or “Query raised”…"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              disabled={savingComment}
            />
            <div className="daybook-comment-form-actions">
              <button type="submit" className="btn" disabled={savingComment}>
                {savingComment ? (
                  <>
                    <Loader2 size={15} className="spin" />
                    Posting...
                  </>
                ) : (
                  'Post comment'
                )}
              </button>
            </div>
          </form>
        </div>
      </aside>
    </div>
  )
}

export default DayBookReviewDrawer
