import { useState } from 'react'
import { FileDown, FileSpreadsheet, Loader2, ShieldAlert } from 'lucide-react'
import { downloadFile } from '../../api/client'
import { hasPermission, readCurrentUser } from '../../utils/permissions'

function ExportButtons({
  basePath,
  params = {},
  filenameBase = 'report',
  disabled = false,
  confirmMessage,
  showLoggedNotice = true,
}) {
  const [pending, setPending] = useState(null) // 'pdf' | 'xlsx' | null
  const [error, setError] = useState(null)

  // S8: downloads need the separate 'export' permission. When it is not
  // assigned the buttons are hidden entirely, so a user cannot even try.
  const canExport = hasPermission(readCurrentUser(), 'export')

  async function handleDownload(format) {
    // An export always contains the real figures, masked on screen or not,
    // so ask before handing someone a file they did not expect.
    if (confirmMessage && !window.confirm(confirmMessage)) return

    setPending(format)
    setError(null)

    try {
      const query = new URLSearchParams(
        Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== '')
      ).toString()

      const path = `${basePath}/${format}${query ? `?${query}` : ''}`
      await downloadFile(path, `${filenameBase}.${format}`)
    } catch (err) {
      setError(err.message)
    } finally {
      setPending(null)
    }
  }

  if (!canExport) {
    return null
  }

  const isDisabled = disabled || pending !== null

  return (
    <div className="export-buttons">
      <button
        type="button"
        className="btn btn--outline"
        onClick={() => handleDownload('pdf')}
        disabled={isDisabled}
      >
        {pending === 'pdf' ? <Loader2 size={16} className="spin" /> : <FileDown size={16} />}
        {pending === 'pdf' ? 'Preparing…' : 'PDF'}
      </button>
      <button
        type="button"
        className="btn btn--outline"
        onClick={() => handleDownload('xlsx')}
        disabled={isDisabled}
      >
        {pending === 'xlsx' ? <Loader2 size={16} className="spin" /> : <FileSpreadsheet size={16} />}
        {pending === 'xlsx' ? 'Preparing…' : 'Excel'}
      </button>
      {showLoggedNotice && (
        <span className="export-logged-notice" title="Every download is recorded in the audit log">
          <ShieldAlert size={13} />
          Exports are logged
        </span>
      )}
      {error && <span className="export-error">{error}</span>}
    </div>
  )
}

export default ExportButtons
