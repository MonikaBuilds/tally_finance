/**
 * Pure presentation state for BrowserCacheNotice.
 * Surfaces both live background revalidation ("updating live from Tally...")
 * and stale/fallback failures ("Tally could not refresh this report...").
 */
export function getBrowserCacheNoticeState(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return null
  }

  const timestamps = entries
    .map((entry) => entry?.cachedAt)
    .filter(Number.isFinite)
  const timestamp = timestamps.length
    ? new Date(Math.min(...timestamps)).toLocaleString()
    : null

  const hasFailure = entries.some((entry) => entry && !entry.refreshing)
  if (hasFailure) {
    return {
      variant: 'warning',
      message: `Tally could not refresh this report. Showing saved data${timestamp ? ` from ${timestamp}` : ''}.`,
    }
  }

  const isRefreshing = entries.some((entry) => Boolean(entry?.refreshing))
  if (isRefreshing) {
    return {
      variant: 'refreshing',
      message: `Showing saved data${timestamp ? ` from ${timestamp}` : ''} while updating live from Tally…`,
    }
  }

  return null
}
