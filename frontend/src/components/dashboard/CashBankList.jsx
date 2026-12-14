import { Landmark, Wallet } from 'lucide-react'

import { formatBalance } from './format'
import { SensitiveFigure } from './SensitiveValue'

// Every ledger under Cash-in-Hand or Bank Accounts, largest balance first.
//
// The closing balances are hidden by the dashboard's Hide details switch.
// The account names stay visible - the figures are what leak.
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
      <div className="db-cash-total-row">
        <strong className="db-cash-total-amount">
          <SensitiveFigure
            value={formatBalance(totalBalance)}
            masked={hidden}
            revealed={revealed}
          />
        </strong>
        <span className="db-cash-total-pill">
          {bankCount} {bankCount === 1 ? 'Bank' : 'Banks'} · {cashCount} Cash
        </span>
      </div>

      <div className="db-cash-split">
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

        <div className="db-cash-art-stage" aria-hidden="true">
          <svg viewBox="0 0 112 96" width="112" height="96" fill="none" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="walletBody2" x1="16" y1="28" x2="88" y2="82" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#60a5fa" />
                <stop offset="55%" stopColor="#3b82f6" />
                <stop offset="100%" stopColor="#1d4ed8" />
              </linearGradient>
              <linearGradient id="walletFlap2" x1="56" y1="44" x2="96" y2="66" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#93c5fd" />
                <stop offset="100%" stopColor="#2563eb" />
              </linearGradient>
              <linearGradient id="coinGold2" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#fde047" />
                <stop offset="100%" stopColor="#f59e0b" />
              </linearGradient>
            </defs>
            {/* Soft lavender-blue backdrop orb */}
            <circle cx="62" cy="54" r="38" fill="#e0e7ff" fillOpacity="0.65" />
            <ellipse cx="56" cy="84" rx="34" ry="5.5" fill="#1e3a8a" fillOpacity="0.14" />
            {/* Back card / cash note */}
            <rect x="26" y="21" width="52" height="28" rx="6" transform="rotate(-7 26 21)" fill="#cbd5e1" />
            <rect x="28" y="23" width="48" height="24" rx="5" transform="rotate(-4 28 23)" fill="#93c5fd" />
            {/* Top floating gold coin */}
            <circle cx="77" cy="20" r="11" fill="url(#coinGold2)" stroke="#fef08a" strokeWidth="1.6" />
            <text x="77" y="24" textAnchor="middle" fontSize="11" fontWeight="800" fill="#92400e">₹</text>
            {/* Wallet body */}
            <rect x="14" y="30" width="72" height="50" rx="13" fill="url(#walletBody2)" />
            <rect x="19" y="35" width="62" height="40" rx="9" stroke="#bfdbfe" strokeOpacity="0.4" strokeDasharray="3 3" />
            {/* Wallet clasp */}
            <rect x="60" y="47" width="32" height="18" rx="9" fill="url(#walletFlap2)" />
            <circle cx="70" cy="56" r="4" fill="#fde047" />
            {/* Bottom-right gold coin */}
            <circle cx="88" cy="76" r="9.5" fill="url(#coinGold2)" stroke="#fef08a" strokeWidth="1.6" />
            <text x="88" y="79.5" textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#92400e">₹</text>
          </svg>
        </div>
      </div>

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
