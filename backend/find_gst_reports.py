"""Ask your Tally which GST report names it accepts. Read-only: it only exports reports.

Put this file in the backend folder, open the company in Tally, then run:
    python find_gst_reports.py "ABC Pvt Ltd"
"""
import asyncio
import sys
from datetime import date

from app.tally.gst_reports import fetch_native_gst_report

BASES = [
    "e-Way Bill", "eWay Bill", "EWay Bill", "EWayBill",
    "GSTR-1 Reconciliation", "GSTR1 Reconciliation", "GSTR1Reconciliation", "GSTR1 Recon",
    "GSTR-2A Reconciliation", "GSTR2A Reconciliation", "GSTR2AReconciliation", "GSTR2A",
    "GSTR-2B Reconciliation", "GSTR2B Reconciliation", "GSTR2BReconciliation", "GSTR2B",
    "Challan Reconciliation", "GST Challan Reconciliation", "GSTChallanReconciliation",
]
CANDIDATES = [name + suffix for name in BASES for suffix in ("", " Report")]


async def main(company):
    for name in CANDIDATES:
        try:
            table = await fetch_native_gst_report(name, company, date(2026, 2, 1), date(2026, 2, 28))
            print(f"FOUND   {name!r}: {len(table.get('rows', []))} rows -> {table.get('rows', [])[:4]}")
        except Exception as exc:
            print(f"no      {name!r}: {str(exc)[:120]}")


asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else None))