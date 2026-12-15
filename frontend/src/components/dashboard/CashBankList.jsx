import { Landmark, Wallet } from 'lucide-react'

import { formatBalance } from './format'
import { SensitiveFigure } from './SensitiveValue'

// Every ledger under Cash-in-Hand or Bank Accounts, largest balance first.
function CashBankList({ accounts, hidden = false, revealed = false }) {
  const sorted = [...accounts].sort(
    (a, b) => Math.abs(Number(b.balance) || 0) - Math.abs(Number(a.balance) || 0)
  )

  const totalBalance = sorted.reduce((sum, acc) => sum + (Number(acc.balance) || 0), 0)
  const bankAccounts = sorted.filter((a) => String(a.category || '').toLowerCase().includes('bank'))
  const bankCount = bankAccounts.length
  const cashCount = sorted.length - bankCount
  const bankSum = bankAccounts.reduce((sum, a) => sum + Math.abs(Number(a.balance) || 0), 0)
  const cashSum = sorted
    .filter((a) => !String(a.category || '').toLowerCase().includes('bank'))
    .reduce((sum, a) => sum + Math.abs(Number(a.balance) || 0), 0)
  const absTotal = bankSum + cashSum
  const bankPct = absTotal > 0 ? Math.round((bankSum / absTotal) * 100) : 0
  const cashPct = absTotal > 0 ? 100 - bankPct : 0
  const masked = Boolean(hidden) && !revealed

  return (
    <div className="db-cash-modern">
      <div className="db-cash-top-flex">
        <div className="db-cash-top-left">
          <span className="db-cash-total-pill">
            {bankCount} {bankCount === 1 ? 'Bank' : 'Banks'} · {cashCount} Cash
          </span>
          <strong className="db-cash-total-amount">
            <SensitiveFigure
              value={formatBalance(totalBalance)}
              masked={hidden}
              revealed={revealed}
            />
          </strong>
        </div>

        <div className="db-cash-art-stage" aria-hidden="true">
          <svg viewBox="0 0 88 64" width="78" height="56" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="54" cy="34" r="28" fill="#cfe0d9" fillOpacity="0.55" />
            <rect x="20" y="10" width="40" height="20" rx="4" transform="rotate(-6 20 10)" fill="#a7c4ba" stroke="#0b4646" strokeWidth="1.5" />
            <rect x="14" y="18" width="54" height="36" rx="8" fill="#d9eae3" stroke="#0b4646" strokeWidth="1.6" />
            <rect x="46" y="29" width="24" height="14" rx="7" fill="#b7d3c8" stroke="#0b4646" strokeWidth="1.5" />
            <circle cx="54" cy="36" r="2.5" fill="#0b4646" />
          </svg>
        </div>
      </div>

      <ul className="db-cash-pills" aria-label="Cash and bank accounts">
        {sorted.map((account) => {
          const isBank = String(account.category || '').toLowerCase().includes('bank')
          return (
            <li key={account.name} className="db-cash-pill-row">
              <span className="db-cash-account">
                <span className={`db-cash-badge ${isBank ? 'is-bank' : 'is-cash'}`} aria-hidden="true">
                  {isBank ? <Landmark size={14} /> : <Wallet size={14} />}
                </span>
                <span className="db-party" title={account.name}>{account.name}</span>
              </span>
              <strong className="db-cash-pill-val">
                <SensitiveFigure
                  value={formatBalance(account.balance)}
                  masked={hidden}
                  revealed={revealed}
                />
              </strong>
            </li>
          )
        })}
      </ul>

      {absTotal > 0 && (
        <div className="db-cash-mix" aria-hidden="true">
          <div className="db-cash-mix-bar">
            <span className="is-bank" style={{ width: `${bankPct}%` }} />
            <span className="is-cash" style={{ width: `${cashPct}%` }} />
          </div>
          {!masked && (
            <div className="db-cash-mix-labels">
              <span>Bank {bankPct}%</span>
              <span>Cash {cashPct}%</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default CashBankList
