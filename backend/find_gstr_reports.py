"""Second search for the reconciliation report name. Read-only.

Run from the backend folder with the company open in Tally:
    python find_gstr_reports.py "ABC Pvt Ltd"
"""
import asyncio
import sys
from datetime import date
from xml.sax.saxutils import escape

from app.tally.client import TallyClient

FORMS = ["GSTR1", "GSTR-1", "GSTR 1", "GSTR", "GST", "GST GSTR1", "GSTR One"]
KINDS = ["Reconciliation", "Recon", "Reco", "Reconcile", "Return View", "ReturnView",
         "Return Reconciliation", "Portal Reconciliation", "Report", "Return", ""]
NAMES = list(dict.fromkeys(
    f"{form}{gap}{kind}".strip() for form in FORMS for kind in KINDS for gap in (" ", "")))


async def main(company):
    client = TallyClient()
    failures = 0
    for number, name in enumerate(NAMES, 1):
        print(f"[{number}/{len(NAMES)}] trying {name!r}", flush=True)
        xml = (
            "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST>"
            f"<TYPE>Data</TYPE><ID>{escape(name)}</ID></HEADER><BODY><DESC><STATICVARIABLES>"
            "<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>"
            f"<SVCURRENTCOMPANY>{escape(company)}</SVCURRENTCOMPANY>"
            f'<SVFROMDATE TYPE="Date">{date(2026, 2, 1):%Y%m%d}</SVFROMDATE>'
            f'<SVTODATE TYPE="Date">{date(2026, 2, 28):%Y%m%d}</SVTODATE>'
            "</STATICVARIABLES></DESC></BODY></ENVELOPE>"
        )
        try:
            reply = await asyncio.wait_for(client.send_xml(xml, timeout=15.0), 20)
            failures = 0
        except Exception as exc:
            reply = str(exc) or type(exc).__name__
            failures = 0 if "Could not find Report" in reply else failures + 1
        if "GSTRRETVIEWPARTICULARS" in reply:
            print(f"MATCH  {name!r}")
        elif "Could not find Report" not in reply:
            print(f"OTHER  {name!r}: {reply[:150]!r}")
        if failures >= 3:
            print("Stopped: Tally failed 3 times in a row. Check for an open message box in Tally.")
            return
    print(f"Finished. Tried {len(NAMES)} names.")


asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else "ABC Pvt Ltd"))