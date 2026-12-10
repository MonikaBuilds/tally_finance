import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import {
  Activity,
  AlertTriangle,
  Building2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Pencil,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { apiGet, downloadFile } from '../../api/client'
import AuditDetailsDrawer from './AuditDetailsDrawer'
import {
  buildAuditQueryString,
  formatActivityHeadline,
  formatAuditTimestamp,
  formatReadableResource,
  getActionMeta,
  getEventColorTone,
  getResultBadgeClass,
} from './auditVisuals'
import { getAvatarTone } from './permissionVisuals'

const PAGE_SIZE = 15

const ACTIVITY_TYPE_OPTIONS = [
  { value: '', label: 'All Activity' },
  { value: 'cat:login', label: 'Logins & Security' },
  { value: 'cat:downloads', label: 'Report Downloads' },
  { value: 'cat:user_management', label: 'User & Permission Changes' },
  { value: 'cat:chatbot', label: 'AI Assistant' },
  { value: 'res:FAILURE', label: 'Failed Logins & Errors' },
  { value: 'res:DENIED', label: 'Access Denied' },
]

function parseActivityTypeFilter(value) {
  if (!value) return { category: '', result: '' }
  if (value.startsWith('cat:')) return { category: value.slice(4), result: '' }
  if (value.startsWith('res:')) return { category: '', result: value.slice(4) }
  return { category: '', result: '' }
}

function getInitial(name) {
  const clean = String(name || '').trim()
  return clean ? clean.charAt(0).toUpperCase() : 'U'
}

function formatDisplayName(username) {
  const clean = String(username || '').trim()
  if (!clean) return 'System'
  return clean.charAt(0).toUpperCase() + clean.slice(1)
}

function getActionIcon(action, result) {
  const act = String(action || '').trim().toUpperCase()
  const res = String(result || 'SUCCESS').trim().toUpperCase()
  if (res !== 'SUCCESS' && (act === 'LOGIN_FAILED' || act === 'LOGIN_BLOCKED')) {
    return ShieldAlert
  }
  if (act === 'LOGIN_SUCCESS' || act === 'LOGIN_FAILED' || act === 'LOGIN_BLOCKED') {
    return LogIn
  }
  if (act === 'LOGOUT') return LogOut
  if (act === 'REPORT_EXPORT') return Download
  if (act === 'USER_CREATE' || act === 'COMPANY_SYNC') return PlusCircle
  if (
    act === 'USER_STATUS_CHANGE' ||
    act === 'USER_ROLE_CHANGE' ||
    act === 'USER_COMPANIES_UPDATE'
  ) {
    return Pencil
  }
  if (act === 'USER_DELETE' || act === 'PERMISSION_REMOVE') return Trash2
  if (act === 'PERMISSION_ASSIGN') return ShieldCheck
  if (act === 'PASSWORD_CHANGE' || act === 'PASSWORD_RESET') return KeyRound
  if (act === 'CHATBOT_QUERY') return Sparkles
  if (act === 'COMPANY_SWITCH') return Building2
  return FileText
}

function ActivityLogTab() {
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedUsername = searchParams.get('user') || ''

  const [search, setSearch] = useState('')
  const [debouncedQ, setDebouncedQ] = useState('')
  const [activityType, setActivityType] = useState('')
  const [company, setCompany] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [page, setPage] = useState(1)

  const [items, setItems] = useState([])
  const [total, setTotal] = useState(0)
  const [summary, setSummary] = useState({
    total_activities: 0,
    downloads_count: 0,
    changes_count: 0,
    active_users: 0,
  })
  const [companyOptions, setCompanyOptions] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshTick, setRefreshTick] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState(null)
  const [selectedEvent, setSelectedEvent] = useState(null)

  useEffect(() => {
    if (search === debouncedQ) {
      return undefined
    }
    const timer = setTimeout(() => {
      setDebouncedQ(search)
      setPage(1)
      setLoading(true)
    }, 250)
    return () => clearTimeout(timer)
  }, [search, debouncedQ])

  const { category, result } = useMemo(
    () => parseActivityTypeFilter(activityType),
    [activityType]
  )

  const queryString = useMemo(
    () =>
      buildAuditQueryString({
        page,
        pageSize: PAGE_SIZE,
        username: selectedUsername,
        q: debouncedQ,
        category,
        company,
        result,
        fromDate,
        toDate,
        sortBy: 'id',
        sortDir: 'desc',
      }),
    [page, selectedUsername, debouncedQ, category, company, result, fromDate, toDate]
  )

  useEffect(() => {
    let cancelled = false

    apiGet(`/admin/audit?${queryString}`)
      .then((res) => {
        if (cancelled) return
        setError(null)
        setItems(Array.isArray(res?.items) ? res.items : [])
        setTotal(Number(res?.total || 0))
        if (res?.summary) {
          setSummary({
            total_activities: Number(res.summary.total_activities || 0),
            downloads_count: Number(res.summary.downloads_count || 0),
            changes_count: Number(res.summary.changes_count || 0),
            active_users: Number(res.summary.active_users || 0),
          })
        }
        if (res?.filter_options) {
          const comps = Array.isArray(res.filter_options.companies)
            ? [...res.filter_options.companies].sort((a, b) =>
                String(a).localeCompare(String(b), undefined, { sensitivity: 'base' })
              )
            : []
          setCompanyOptions(comps)
        }
      })
      .catch((err) => {
        if (cancelled) return
        setError(err?.message || 'Unable to load activity logs.')
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [queryString, refreshTick])

  const handleFilterChange = useCallback((setter) => (value) => {
    setter(value)
    setPage(1)
    setLoading(true)
    setError(null)
  }, [])

  function selectUserFilter(uname) {
    const next = new URLSearchParams(searchParams)
    if (!uname || uname === selectedUsername) {
      next.delete('user')
    } else {
      next.set('user', uname)
    }
    setPage(1)
    setLoading(true)
    setError(null)
    setSearchParams(next)
  }

  function handleFromDateChange(value) {
    setFromDate(value)
    if (value && toDate && value > toDate) {
      setToDate(value)
    }
    setPage(1)
    setLoading(true)
    setError(null)
  }

  function handleToDateChange(value) {
    setToDate(value)
    if (value && fromDate && value < fromDate) {
      setFromDate(value)
    }
    setPage(1)
    setLoading(true)
    setError(null)
  }

  function clearFilters() {
    setSearch('')
    setDebouncedQ('')
    setActivityType('')
    setCompany('')
    setFromDate('')
    setToDate('')
    setPage(1)
    setLoading(true)
    setError(null)
    if (selectedUsername) {
      const next = new URLSearchParams(searchParams)
      next.delete('user')
      setSearchParams(next)
    }
  }

  async function handleExport() {
    setExporting(true)
    setError(null)
    try {
      const qs = buildAuditQueryString({
        username: selectedUsername,
        q: debouncedQ,
        category,
        company,
        result,
        fromDate,
        toDate,
      })
      const filename = selectedUsername
        ? `${selectedUsername}_activity_logs.csv`
        : 'activity_logs.csv'
      await downloadFile(`/admin/audit/export?${qs}`, filename)
    } catch (err) {
      setError(err?.message || 'Unable to export activity logs.')
    } finally {
      setExporting(false)
    }
  }

  const hasFilters = Boolean(
    selectedUsername || search || activityType || company || fromDate || toDate
  )
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const startIdx = total === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1
  const endIdx = Math.min(safePage * PAGE_SIZE, total)

  return (
    <div className="ua-dashboard audit-log-shell">
      <div className="um-header-row um-header-row--compact">
        <div>
          <h1>Activity Logs</h1>
          <p>
            {selectedUsername
              ? `Showing recorded logins, downloads, and changes for @${selectedUsername}.`
              : 'Monitor logins, report downloads, and permission changes across your organization.'}
          </p>
        </div>

        <div className="audit-header-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setLoading(true)
              setError(null)
              setRefreshTick((t) => t + 1)
            }}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleExport}
            disabled={exporting || total === 0}
          >
            {exporting ? (
              <Loader2 size={14} className="spin" aria-hidden="true" />
            ) : (
              <Download size={14} aria-hidden="true" />
            )}
            <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
          </button>
        </div>
      </div>

      {selectedUsername && (
        <div className="audit-user-focus-bar" role="status">
          <div className="audit-user-focus-left">
            <span
              className={`um-avatar um-avatar--xs um-avatar--${getAvatarTone(
                selectedUsername
              )}`}
              aria-hidden="true"
            >
              {getInitial(selectedUsername)}
            </span>
            <span>
              Filtered by <strong>{formatDisplayName(selectedUsername)}</strong>{' '}
              <small>@{selectedUsername}</small>
            </span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => selectUserFilter('')}
          >
            <X size={13} aria-hidden="true" />
            <span>Show All Users</span>
          </button>
        </div>
      )}

      <section
        className={selectedUsername ? 'ua-summary-grid' : 'audit-kpi-grid'}
        aria-label="Activity summary"
      >
        <div className="ua-summary-card ua-summary-card--blue">
          <div className="ua-summary-copy">
            <span>Total Activities</span>
            <strong>{summary.total_activities}</strong>
          </div>
          <span className="ua-summary-icon" aria-hidden="true">
            <Activity size={20} />
          </span>
        </div>

        <div className="ua-summary-card ua-summary-card--emerald">
          <div className="ua-summary-copy">
            <span>Downloads</span>
            <strong>{summary.downloads_count}</strong>
          </div>
          <span className="ua-summary-icon" aria-hidden="true">
            <Download size={20} />
          </span>
        </div>

        <div className="ua-summary-card ua-summary-card--amber">
          <div className="ua-summary-copy">
            <span>Changes</span>
            <strong>{summary.changes_count}</strong>
          </div>
          <span className="ua-summary-icon" aria-hidden="true">
            <Pencil size={20} />
          </span>
        </div>

        {!selectedUsername && (
          <div className="ua-summary-card ua-summary-card--violet">
            <div className="ua-summary-copy">
              <span>Active Users</span>
              <strong>{summary.active_users}</strong>
            </div>
            <span className="ua-summary-icon" aria-hidden="true">
              <Users size={20} />
            </span>
          </div>
        )}
      </section>

      <section className="audit-filter-card" aria-label="Activity log filters">
        <div className="audit-filter-row">
          <div className="um-search-wrap audit-filter-search">
            <Search size={15} className="um-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="um-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user, report, action, or details..."
              aria-label="Search activity logs"
            />
          </div>

          <select
            className="um-select audit-filter-select"
            value={activityType}
            onChange={(e) => handleFilterChange(setActivityType)(e.target.value)}
            aria-label="Filter by activity type"
          >
            {ACTIVITY_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value || 'all'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {companyOptions.length > 1 && (
            <select
              className="um-select audit-filter-select"
              value={company}
              onChange={(e) => handleFilterChange(setCompany)(e.target.value)}
              aria-label="Filter by company"
            >
              <option value="">All Companies</option>
              {companyOptions.map((comp) => (
                <option key={comp} value={comp}>
                  {comp}
                </option>
              ))}
            </select>
          )}

          <div className="audit-date-pair">
            <input
              type="date"
              className="audit-date-input"
              value={fromDate}
              max={toDate || undefined}
              onChange={(e) => handleFromDateChange(e.target.value)}
              aria-label="From date"
            />
            <span className="audit-date-sep" aria-hidden="true">
              to
            </span>
            <input
              type="date"
              className="audit-date-input"
              value={toDate}
              min={fromDate || undefined}
              onChange={(e) => handleToDateChange(e.target.value)}
              aria-label="To date"
            />
          </div>

          {hasFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={clearFilters}
            >
              <X size={14} aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </section>

      {error && (
        <div className="um-inline-alert um-inline-alert--error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="ua-skeleton-list" aria-busy="true">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="ua-skeleton-card" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="audit-empty-state ua-empty-card">
          <ShieldCheck size={30} aria-hidden="true" />
          <h3>
            {hasFilters
              ? 'No activities recorded for these filters'
              : 'No activity recorded yet'}
          </h3>
          <p>
            {hasFilters
              ? 'Try clearing or adjusting your search, category, action, or date filters.'
              : 'User logins, downloads, and permission changes will appear here.'}
          </p>
          {hasFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={clearFilters}
            >
              Show All Activity
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="audit-table-card">
            <div className="audit-table-wrap">
              <table className="audit-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    {!selectedUsername && <th>User</th>}
                    <th>Activity</th>
                    <th>Company</th>
                    <th>Result</th>
                    <th className="audit-th-action" aria-label="Details" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => {
                    const tone = getEventColorTone(item.action, item.result)
                    const Icon = getActionIcon(item.action, item.result)
                    const meta = getActionMeta(item.action)
                    const headline = formatActivityHeadline(item)
                    const readableResource = formatReadableResource(
                      item.resource,
                      item.details_json
                    )
                    const actorName = item.username || 'system'

                    return (
                      <tr
                        key={item.id}
                        className="audit-table-row"
                        onClick={() => setSelectedEvent(item)}
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            setSelectedEvent(item)
                          }
                        }}
                      >
                        <td className="audit-td-time">
                          {formatAuditTimestamp(item.time_utc)}
                        </td>
                        {!selectedUsername && (
                          <td>
                            <button
                              type="button"
                              className="audit-user-pill"
                              title={`Inspect activity for @${actorName}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                if (item.username) {
                                  selectUserFilter(item.username)
                                }
                              }}
                            >
                              <span
                                className={`um-avatar um-avatar--xs um-avatar--${getAvatarTone(
                                  actorName
                                )}`}
                                aria-hidden="true"
                              >
                                {getInitial(actorName)}
                              </span>
                              <span className="audit-user-text">
                                <strong>{formatDisplayName(actorName)}</strong>
                                <small>@{actorName}</small>
                              </span>
                            </button>
                          </td>
                        )}
                        <td>
                          <div className="audit-activity-cell">
                            <span
                              className={`ua-event-icon ua-event-icon--sm ua-event-icon--${tone}`}
                              aria-hidden="true"
                            >
                              <Icon size={15} />
                            </span>
                            <div className="audit-activity-copy">
                              <strong>{headline}</strong>
                              <span>
                                {readableResource !== '—' ? readableResource : meta.label}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td>
                          {item.company ? (
                            <span className="audit-company-tag">
                              <Building2 size={12} aria-hidden="true" />
                              {item.company}
                            </span>
                          ) : (
                            <span className="audit-muted">Workspace</span>
                          )}
                        </td>
                        <td>
                          <span className={getResultBadgeClass(item.result)}>
                            {String(item.result || 'SUCCESS').toUpperCase()}
                          </span>
                        </td>
                        <td className="audit-td-chevron">
                          <ChevronRight size={16} aria-hidden="true" />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Activity Cards */}
            <div className="audit-mobile-list">
              {items.map((item) => {
                const tone = getEventColorTone(item.action, item.result)
                const Icon = getActionIcon(item.action, item.result)
                const headline = formatActivityHeadline(item)
                const readableResource = formatReadableResource(
                  item.resource,
                  item.details_json
                )
                const actorName = item.username || 'system'

                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`ua-activity-card ua-activity-card--${tone}`}
                    onClick={() => setSelectedEvent(item)}
                  >
                    <span className={`ua-event-icon ua-event-icon--${tone}`} aria-hidden="true">
                      <Icon size={18} />
                    </span>

                    <div className="ua-activity-body">
                      <div className="ua-activity-headline">
                        <strong>{headline}</strong>
                      </div>
                      <div className="ua-activity-meta">
                        {!selectedUsername && (
                          <>
                            <span>@{actorName}</span>
                            <span>·</span>
                          </>
                        )}
                        {readableResource !== '—' && <span>{readableResource}</span>}
                        {readableResource !== '—' && item.company && <span>·</span>}
                        {item.company && <span>{item.company}</span>}
                      </div>
                      <div className="ua-activity-meta">
                        <span>{formatAuditTimestamp(item.time_utc)}</span>
                      </div>
                    </div>

                    <div className="ua-activity-right">
                      <span className={getResultBadgeClass(item.result)}>
                        {String(item.result || 'SUCCESS').toUpperCase()}
                      </span>
                      <ChevronRight size={16} className="ua-row-chevron" aria-hidden="true" />
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="audit-pagination-bar">
            <span className="um-page-info">
              Showing {startIdx}–{endIdx} of {total} events
            </span>
            <div className="um-pagination-btns">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={safePage <= 1 || loading}
                onClick={() => {
                  setLoading(true)
                  setPage((p) => Math.max(1, p - 1))
                }}
              >
                <ChevronLeft size={14} aria-hidden="true" />
                <span>Previous</span>
              </button>
              <span className="audit-page-label">
                Page {safePage} of {totalPages}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={safePage >= totalPages || loading}
                onClick={() => {
                  setLoading(true)
                  setPage((p) => Math.min(totalPages, p + 1))
                }}
              >
                <span>Next</span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
        </>
      )}

      <AuditDetailsDrawer
        event={selectedEvent}
        onClose={() => setSelectedEvent(null)}
      />
    </div>
  )
}

export default ActivityLogTab
