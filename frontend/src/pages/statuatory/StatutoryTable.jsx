import { useEffect, useState } from 'react'

export default function StatutoryTable({ head, rows, pageSize = 0 }) {
  const [page, setPage] = useState(1)

  const totalRows = rows.filter((r) => r.total)
  const dataRows = rows.filter((r) => !r.total)
  const paginated = pageSize > 0 && dataRows.length > pageSize
  const totalPages = paginated ? Math.ceil(dataRows.length / pageSize) : 1
  const safePage = Math.min(page, totalPages)

  useEffect(() => {
    setPage(1)
  }, [rows.length, pageSize])

  const visibleDataRows = paginated
    ? dataRows.slice((safePage - 1) * pageSize, safePage * pageSize)
    : dataRows
  const visibleRows = [...visibleDataRows, ...totalRows]
  const startIdx = (safePage - 1) * pageSize + 1
  const endIdx = Math.min(safePage * pageSize, dataRows.length)

  return (
    <>
      <div className="data-table-scroll st-table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} className={i === 0 ? undefined : 'is-numeric'}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={head.length} className="empty-state">
                  No transactions found for this period.
                </td>
              </tr>
            ) : (
              visibleRows.map((r, i) => (
                <tr
                  key={r.key || i}
                  className={`${r.open ? 'data-table-row--clickable' : ''}${r.section ? ' st-section' : ''}${r.total ? ' st-total' : ''}`.trim()}
                  onClick={r.open}
                  onKeyDown={
                    r.open
                      ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            r.open()
                          }
                        }
                      : undefined
                  }
                  tabIndex={r.open ? 0 : undefined}
                >
                  {r.cells.map((c, j) => (
                    <td key={j} className={j === 0 ? undefined : 'is-numeric'}>
                      {j === 0 && r.open ? (
                        <button
                          type="button"
                          className="st-row-link"
                          onClick={(event) => {
                            event.stopPropagation()
                            r.open()
                          }}
                        >
                          {c}
                        </button>
                      ) : r.section || r.total ? (
                        <strong>{c}</strong>
                      ) : (
                        c
                      )}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {paginated && (
        <div className="st-pagination" aria-label="Table pagination">
          <span className="st-pagination-info">
            Showing {startIdx}–{endIdx} of {dataRows.length}
          </span>
          <div className="st-pagination-controls">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span className="st-pagination-page">
              Page {safePage} of {totalPages}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </>
  )
}
