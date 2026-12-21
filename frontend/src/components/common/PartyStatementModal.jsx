import { useEffect, useState } from 'react'
import { Check, Copy, Download, X } from 'lucide-react'
import { formatCurrencyExact, formatDate } from '../../utils/format'
import {
  buildPartyStatementCsv,
  formatBillAmount,
  formatPartyStatementText,
} from '../../utils/outstandingUtils'

function sanitizeFilename(name) {
  return String(name || 'party')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'party'
}

function PartyStatementModal({ statement, companyName = '', onClose }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!statement) return undefined
    function handleKeyDown(event) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [statement, onClose])

  if (!statement) return null

  async function handleCopy() {
    const text = formatPartyStatementText(statement, { companyName })
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const el = document.createElement('textarea')
        el.value = text
        el.setAttribute('readonly', '')
        el.style.position = 'absolute'
        el.style.left = '-9999px'
        document.body.appendChild(el)
        el.select()
        document.execCommand('copy')
        document.body.removeChild(el)
      }
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  function handleDownload() {
    const csv = buildPartyStatementCsv(statement, { companyName })
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${sanitizeFilename(statement.party)}_${statement.reportType}_statement.csv`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  return (
    <div
      className="statement-modal-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="statement-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="party-statement-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="statement-modal-header">
          <div>
            <h2 id="party-statement-title" className="statement-modal-title">
              Party Follow-up Statement — {statement.party}
            </h2>
            <p className="statement-modal-subtitle">
              {statement.reportType === 'payable' ? 'Bills Payable' : 'Bills Receivable'}
              {companyName ? ` · ${companyName}` : ''}
              {statement.asOn ? ` · As on ${formatDate(statement.asOn)}` : ''}
            </p>
          </div>
          <div className="statement-modal-actions">
            <button
              type="button"
              className="btn btn--outline btn-sm"
              onClick={handleCopy}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleDownload}
            >
              <Download size={14} />
              <span>Download CSV</span>
            </button>
            <button
              type="button"
              className="statement-modal-close"
              onClick={onClose}
              aria-label="Close statement"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="statement-summary-strip">
          <div className="statement-summary-item">
            <span>Total Pending</span>
            <strong>{formatCurrencyExact(statement.totalPending)}</strong>
          </div>
          <div className="statement-summary-item">
            <span>Total Overdue</span>
            <strong className={statement.overdueAmount > 0 ? 'is-danger-text' : ''}>
              {formatCurrencyExact(statement.overdueAmount)}
            </strong>
          </div>
          <div className="statement-summary-item">
            <span>Pending Bills</span>
            <strong>{statement.billCount}</strong>
          </div>
          {statement.creditLimit !== null && (
            <div className="statement-summary-item">
              <span>Credit Limit (Tally)</span>
              <strong>
                {formatCurrencyExact(statement.creditLimit)}
                {statement.creditLimitExceeded && (
                  <span className="outstanding-badge outstanding-badge--critical">
                    Exceeded +{formatCurrencyExact(statement.exceededAmount)}
                  </span>
                )}
              </strong>
            </div>
          )}
        </div>

        <div className="statement-modal-body">
          {statement.bills.length === 0 ? (
            <p className="statement-empty">No pending bills found for this party.</p>
          ) : (
            <div className="data-table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Ref No.</th>
                    <th>Voucher</th>
                    <th>Due Date</th>
                    <th className="is-numeric">Pending Amount</th>
                    <th className="is-numeric">Overdue Days</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {statement.bills.map((bill, idx) => (
                    <tr
                      key={`${bill.billReference}-${idx}`}
                      className={bill.isCritical90Plus ? 'bill-row--critical-90' : ''}
                    >
                      <td>{formatDate(bill.billDate)}</td>
                      <td>{bill.billReference}</td>
                      <td>{bill.voucherReference || '-'}</td>
                      <td>{formatDate(bill.dueDate)}</td>
                      <td className="is-numeric">
                        <strong>{formatBillAmount(bill.pendingAmount)}</strong>
                      </td>
                      <td className="is-numeric">
                        {bill.overdueDays > 0 ? bill.overdueDays : 0}
                      </td>
                      <td>
                        <span
                          className={`outstanding-badge ${
                            bill.isCritical90Plus
                              ? 'outstanding-badge--critical'
                              : bill.overdueDays > 0
                                ? 'outstanding-badge--overdue'
                                : 'outstanding-badge--due'
                          }`}
                        >
                          {bill.statusLabel}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default PartyStatementModal
