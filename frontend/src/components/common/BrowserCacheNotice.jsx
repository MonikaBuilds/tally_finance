import { useEffect, useState } from 'react'
import {
  getStaleBrowserCacheEntries,
  subscribeToBrowserCacheStatus,
} from '../../utils/browserCache'
import { getBrowserCacheNoticeState } from '../../utils/browserCacheNotice'

function BrowserCacheNotice() {
  const [entries, setEntries] = useState(getStaleBrowserCacheEntries)

  useEffect(() => {
    const refreshEntries = () => setEntries(getStaleBrowserCacheEntries())
    return subscribeToBrowserCacheStatus(refreshEntries)
  }, [])

  const notice = getBrowserCacheNoticeState(entries)
  if (!notice) return null

  return (
    <div
      className={`browser-cache-notice${notice.variant === 'refreshing' ? ' browser-cache-notice--refreshing' : ''}`}
      role="status"
      aria-live="polite"
    >
      {notice.message}
    </div>
  )
}

export default BrowserCacheNotice
