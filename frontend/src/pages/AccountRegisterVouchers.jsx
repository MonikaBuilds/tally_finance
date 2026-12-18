import { useNavigate, useParams, useSearchParams } from 'react-router'

import { useFetch } from '../hooks/useFetch'
import PageHeader from '../components/layout/PageHeader'
import Loader from '../components/common/Loader'
import ErrorMessage from '../components/common/ErrorMessage'
import Card from '../components/common/Card'
import DataTable from '../components/common/DataTable'
import ExportButtons from '../components/common/ExportButtons'
import { formatAmount } from '../utils/stockFormat'

function toQuery(params) {
  const query = new URLSearchParams(
    Object.entries(params).filter(
      ([, value]) => value !== undefined && value !== null && value !== ''
    )
  ).toString()
  return query ? `?${query}` : ''
}

function AccountRegisterVouchers() {
  const { key } = useParams()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const fromDate = searchParams.get('from') || ''
  const toDate = searchParams.get('to') || ''

  const params = {
    from_date: fromDate || undefined,
    to_date: toDate || undefined,
  }

  const { data: response, loading, error } = useFetch(
    fromDate && toDate
      ? `/reports/account-books/registers/${key}/vouchers${toQuery(params)}`
      : null
  )

  const columns = [
    { key: 'date', label: 'Date' },
    { key: 'particulars', label: 'Particulars' },
    { key: 'voucher_type', label: 'Voucher Type' },
    { key: 'voucher_number', label: 'Voucher No.' },
    {
      key: 'debit',
      label: 'Debit',
      align: 'right',
      render: (row) => (row.debit ? formatAmount(row.debit) : ''),
    },
    {
      key: 'credit',
      label: 'Credit',
      align: 'right',
      render: (row) => (row.credit ? formatAmount(row.credit) : ''),
    },
  ]

  return (
    <div>
      <PageHeader
        title={response?.report_name ? `${response.report_name} — Vouchers` : 'Register Vouchers'}
        subtitle={fromDate && toDate ? `${fromDate} to ${toDate}` : ''}
        backFallback={`/reports/account-books?tab=registers&reg=${key}`}
        actions={
          fromDate && toDate ? (
            <ExportButtons
              basePath={`/reports/account-books/registers/${key}/vouchers/export`}
              params={params}
              filenameBase={`${key}_vouchers`}
            />
          ) : null
        }
      />

      <Card>
        {loading && <Loader />}
        {error && <ErrorMessage message={error} />}
        {!loading && !error && !response?.success && (
          <ErrorMessage message={response?.error || response?.message} />
        )}
        {!loading && !error && response?.success && (() => {
          const rows = response.rows || []
          const totalDebit = rows.reduce((sum, r) => sum + (Number(r.debit) || 0), 0)
          const totalCredit = rows.reduce((sum, r) => sum + (Number(r.credit) || 0), 0)
          return (
            <>
              <DataTable
                columns={columns}
                rows={rows}
                emptyMessage="No vouchers found for this month."
                onRowClick={(row) => {
                  if (!row.voucher_number && !row.guid && !row.master_id) return
                  navigate(
                    `/reports/voucher${toQuery({
                      guid: row.guid || undefined,
                      master_id: row.master_id || undefined,
                      ledger: row.ledger_name || undefined,
                      voucher_number: row.voucher_number || undefined,
                      voucher_type: row.voucher_type || undefined,
                      date: row.date || undefined,
                    })}`
                  )
                }}
              />
              {rows.length > 0 && (
                <div className="table-footer">
                  {totalDebit > 0 && <span>Total Debit: {formatAmount(totalDebit)}</span>}
                  {totalCredit > 0 && <span>Total Credit: {formatAmount(totalCredit)}</span>}
                </div>
              )}
            </>
          )
        })()}
      </Card>
    </div>
  )
}

export default AccountRegisterVouchers
