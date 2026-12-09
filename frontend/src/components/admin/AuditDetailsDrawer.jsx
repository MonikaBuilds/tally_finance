import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Globe,
  Hash,
  Monitor,
  ShieldCheck,
  User,
  X,
} from 'lucide-react'
import {
  extractBeforeAfterChanges,
  formatActivityHeadline,
  formatAuditTimestamp,
  formatReadableResource,
  getActionMeta,
  getEventColorTone,
  getResultBadgeClass,
  parseAuditDetails,
} from './auditVisuals'

function AuditDetailsDrawer({ event, integrity, onClose }) {
  const [showTechnical, setShowTechnical] = useState(false)

  useEffect(() => {
    if (!event) {
      return undefined
    }
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [event, onClose])

  if (!event) {
    return null
  }

  const actionMeta = getActionMeta(event.action)
  const tone = getEventColorTone(event.action, event.result)
  const headline = formatActivityHeadline(event)
  const readableResource = formatReadableResource(event.resource, event.details_json)
  const parsedDetails = parseAuditDetails(event.details_json)
  const changes = extractBeforeAfterChanges(event)
  const chainValid = integrity?.valid !== false

  return (
    <div
      className="um-drawer-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
    >
      <aside
        className="um-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-drawer-title"
      >
        <div className="um-drawer-header">
          <div className="um-drawer-heading">
            <span
              className={`um-drawer-heading-icon audit-tone-icon audit-tone-icon--${tone}`}
              aria-hidden="true"
            >
              <ShieldCheck size={18} />
            </span>
            <div>
              <h2 id="audit-drawer-title">{actionMeta.label}</h2>
              <p>{formatAuditTimestamp(event.time_utc)}</p>
            </div>
          </div>

          <button
            type="button"
            className="um-icon-close"
            onClick={onClose}
            aria-label="Close activity details"
          >
            <X size={18} />
          </button>
        </div>

        <div className="um-drawer-body">
          <div className={`audit-drawer-hero audit-drawer-hero--${tone}`}>
            <div className="audit-drawer-badges">
              <span className={`um-badge um-badge--${tone}`}>
                {actionMeta.label}
              </span>
              <span className={getResultBadgeClass(event.result)}>
                {event.result}
              </span>
              <span
                className={`um-badge ${
                  chainValid ? 'um-badge--emerald' : 'um-badge--rose'
                }`}
              >
                {chainValid ? (
                  <>
                    <ShieldCheck size={12} aria-hidden="true" />
                    Verified
                  </>
                ) : (
                  <>
                    <AlertTriangle size={12} aria-hidden="true" />
                    Integrity Alert
                  </>
                )}
              </span>
            </div>
            <h3>{headline}</h3>
            <p>
              Performed by{' '}
              <strong>{event.username ? `@${event.username}` : 'System'}</strong>
              {event.company ? ` in ${event.company}` : ''}.
            </p>
          </div>

          <div className="audit-detail-grid">
            <div className="audit-detail-item audit-detail-item--blue">
              <span className="audit-detail-label">
                <User size={13} aria-hidden="true" />
                Who Performed It
              </span>
              <strong className="audit-detail-value">
                {event.username ? `@${event.username}` : 'System'}
              </strong>
              <span className="audit-detail-sub">
                {event.user_id ? `ID: ${event.user_id}` : 'Unauthenticated / System'}
              </span>
            </div>

            <div className="audit-detail-item audit-detail-item--purple">
              <span className="audit-detail-label">
                <Building2 size={13} aria-hidden="true" />
                Company
              </span>
              <strong className="audit-detail-value">
                {event.company || 'Global / Organization'}
              </strong>
              <span className="audit-detail-sub">
                Workspace scope
              </span>
            </div>

            <div className="audit-detail-item audit-detail-item--emerald">
              <span className="audit-detail-label">
                <FileText size={13} aria-hidden="true" />
                Affected Record / Report
              </span>
              <strong className="audit-detail-value">{readableResource}</strong>
              {parsedDetails?.target_username && (
                <span className="audit-detail-sub">
                  Target user: @{parsedDetails.target_username}
                </span>
              )}
              {parsedDetails?.question_preview && (
                <span className="audit-detail-sub">
                  “{parsedDetails.question_preview}”
                </span>
              )}
            </div>

            <div className="audit-detail-item audit-detail-item--amber">
              <span className="audit-detail-label">
                <Clock size={13} aria-hidden="true" />
                When It Happened
              </span>
              <strong className="audit-detail-value">
                {formatAuditTimestamp(event.time_utc)}
              </strong>
              <span className="audit-detail-sub">Record #{event.id}</span>
            </div>
          </div>

          {changes.length > 0 && (
            <section className="audit-changes-card" aria-label="Changes recorded">
              <h4>What Changed</h4>
              <div className="audit-changes-list">
                {changes.map((ch) => (
                  <div key={ch.field} className="audit-change-row">
                    <span className="audit-change-field">{ch.field}</span>
                    <div className="audit-change-diff">
                      <span className="audit-change-before">{ch.before}</span>
                      <ArrowRight size={13} aria-hidden="true" />
                      <span className="audit-change-after">{ch.after}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="audit-tech-section">
            <button
              type="button"
              className="audit-tech-toggle"
              onClick={() => setShowTechnical((v) => !v)}
              aria-expanded={showTechnical}
            >
              <span>Technical &amp; Security Details</span>
              {showTechnical ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {showTechnical && (
              <div className="audit-tech-body">
                <div className="audit-detail-grid">
                  <div className="audit-detail-item">
                    <span className="audit-detail-label">
                      <Globe size={13} aria-hidden="true" />
                      IP Address
                    </span>
                    <strong className="audit-detail-value">{event.ip || '—'}</strong>
                    <span className="audit-detail-sub">
                      Request ID: {event.request_id || '—'}
                    </span>
                  </div>

                  <div className="audit-detail-item">
                    <span className="audit-detail-label">Raw Endpoint</span>
                    <code className="audit-code-block">{event.resource || '—'}</code>
                  </div>

                  <div className="audit-detail-item audit-detail-item--full">
                    <span className="audit-detail-label">
                      <Monitor size={13} aria-hidden="true" />
                      Browser / User-Agent
                    </span>
                    <span className="audit-detail-sub audit-wrap-text">
                      {event.user_agent || '—'}
                    </span>
                  </div>

                  {parsedDetails && (
                    <div className="audit-detail-item audit-detail-item--full">
                      <span className="audit-detail-label">Event Metadata</span>
                      <pre className="audit-json-block">
                        {JSON.stringify(parsedDetails, null, 2)}
                      </pre>
                    </div>
                  )}

                  <div className="audit-detail-item audit-detail-item--full">
                    <span className="audit-detail-label">
                      <Hash size={13} aria-hidden="true" />
                      SHA-256 Chain Hashes
                    </span>
                    <div className="audit-hash-box">
                      <div>
                        <span>Previous:</span>
                        <code>{event.previous_hash || '—'}</code>
                      </div>
                      <div>
                        <span>Current:</span>
                        <code>{event.current_hash || '—'}</code>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="um-drawer-footer">
          <span className="um-drawer-footer-hint">Read-only tamper-evident record</span>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </aside>
    </div>
  )
}

export default AuditDetailsDrawer
