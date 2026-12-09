import { useEffect, useState } from 'react'
import { Activity, ArrowRight, RefreshCw } from 'lucide-react'
import { apiGet } from '../../api/client'
import {
  formatAuditTimestamp,
  getActionMeta,
  getResultBadgeClass,
  summarizeAuditDetails,
} from './auditVisuals'

function RecentActivity({ limit = 5, onViewAll }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  async function handleRefresh() {
    setLoading(true)
    setError(null)
    try {
      const data = await apiGet(`/admin/audit?page=1&page_size=${limit}`)
      setItems(Array.isArray(data?.items) ? data.items : [])
    } catch (err) {
      setError(err?.message || 'Unable to load recent activity.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    apiGet(`/admin/audit?page=1&page_size=${limit}`)
      .then((data) => {
        if (!cancelled) {
          setItems(Array.isArray(data?.items) ? data.items : [])
          setError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.message || 'Unable to load recent activity.')
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [limit])

  return (
    <section className="um-recent-card" aria-labelledby="recent-activity-title">
      <div className="um-recent-header">
        <div className="um-recent-title">
          <span className="um-recent-icon" aria-hidden="true">
            <Activity size={16} />
          </span>
          <div>
            <h2 id="recent-activity-title">Recent Activity</h2>
            <p>Latest security and user-management events</p>
          </div>
        </div>

        <div className="um-recent-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleRefresh}
            disabled={loading}
            aria-label="Refresh recent activity"
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onViewAll}
          >
            <span>View All</span>
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="um-recent-skeleton" aria-busy="true">
          {[1, 2, 3].map((n) => (
            <div key={n} className="audit-skeleton-row" />
          ))}
        </div>
      ) : error ? (
        <p className="um-recent-empty">{error}</p>
      ) : items.length === 0 ? (
        <p className="um-recent-empty">No recent activity recorded yet.</p>
      ) : (
        <ul className="um-recent-list">
          {items.map((item) => {
            const meta = getActionMeta(item.action)
            return (
              <li key={item.id} className="um-recent-item">
                <div className="um-recent-item-main">
                  <span className={`um-badge um-badge--${meta.tone}`}>
                    {meta.label}
                  </span>
                  <span className="um-recent-actor">
                    {item.username ? `@${item.username}` : 'System'}
                  </span>
                  {item.company && (
                    <span className="um-recent-company">{item.company}</span>
                  )}
                  <span className="um-recent-detail">
                    {summarizeAuditDetails(
                      item.details_json,
                      item.action,
                      item.resource
                    )}
                  </span>
                </div>
                <div className="um-recent-item-meta">
                  <span className={getResultBadgeClass(item.result)}>
                    {item.result}
                  </span>
                  <time className="um-recent-time" dateTime={item.time_utc}>
                    {formatAuditTimestamp(item.time_utc)}
                  </time>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

export default RecentActivity
