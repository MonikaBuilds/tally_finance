import { formatBalance } from './format'
import { RevealButton, SensitiveFigure } from './SensitiveValue'

// Every ledger under Cash-in-Hand or Bank Accounts, largest balance first.
//
// The closing balances are protected as one column: a single eye in the
// column header reveals the whole column, which is what the header
// promises. The account names stay visible - the figures are what leak.
function CashBankList({ accounts, hidden = false, revealed = false, onReveal, onHide }) {
  const sorted = [...accounts].sort(
    (a, b) => Math.abs(Number(b.balance) || 0) - Math.abs(Number(a.balance) || 0)
  )

  return (
    <div className="db-table-scroll">
      <table className="db-table">
        <thead>
          <tr>
            <th scope="col">Account</th>
            <th scope="col" className="db-hide-sm">Type</th>
            <th scope="col" className="db-num">
              <span className="db-th-with-eye">
                Closing balance
                {hidden && (
                  <RevealButton
                    label="all closing balances"
                    revealed={revealed}
                    onReveal={onReveal}
                    onHide={onHide}
                    className="db-th-eye"
                  />
                )}
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((account) => (
            <tr key={account.name}>
              <td><span className="db-party" title={account.name}>{account.name}</span></td>
              <td className="db-hide-sm"><span className="db-chip">{account.category}</span></td>
              <td className="db-num">
                <SensitiveFigure
                  value={formatBalance(account.balance)}
                  masked={hidden}
                  revealed={revealed}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default CashBankList
