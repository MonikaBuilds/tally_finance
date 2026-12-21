import OutstandingReportView from '../components/common/OutstandingReportView'

/*
 * Receivables - laid out like Tally's "Bills Receivable" report with
 * ageing filters, credit-limit breach alerts, and party follow-up statements.
 */
function Receivables() {
  return <OutstandingReportView kind="receivable" />
}

export default Receivables
