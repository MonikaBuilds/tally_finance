import OutstandingReportView from '../components/common/OutstandingReportView'

/*
 * Payables - laid out like Tally's "Bills Payable" report with
 * ageing filters, credit-limit breach alerts, and party follow-up statements.
 */
function Payables() {
  return <OutstandingReportView kind="payable" />
}

export default Payables
