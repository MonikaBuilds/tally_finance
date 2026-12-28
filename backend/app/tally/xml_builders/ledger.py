"""
Tally XML builders for ledger and voucher-related requests.
"""

from datetime import date
from xml.sax.saxutils import escape

from app.tally.xml_builders.common import (
    format_tally_date,
    build_company_variable,
    tdl_string,
    _date_variable,
)


# ============================================================
# LEDGER LIST
# ============================================================

def build_ledger_list_request(
    company_name: str | None = None,
) -> str:

    company_xml = build_company_variable(company_name)

    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>Ledger List</ID>
    </HEADER>

    <BODY>
        <DESC>

            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>

                {company_xml}
            </STATICVARIABLES>

            <TDL>
                <TDLMESSAGE>

                    <COLLECTION NAME="Ledger List">
                        <TYPE>Ledger</TYPE>

                        <FETCH>
                            NAME,
                            PARENT,
                            OPENINGBALANCE,
                            CLOSINGBALANCE,
                            CREDITLIMIT,
                            GUID
                        </FETCH>

                    </COLLECTION>

                </TDLMESSAGE>
            </TDL>

        </DESC>
    </BODY>
</ENVELOPE>
"""


# ============================================================
# SINGLE LEDGER
# ============================================================

def build_single_ledger_request(
    ledger_name: str,
    company_name: str | None = None,
) -> str:

    safe_ledger_name = tdl_string(ledger_name)
    company_xml = build_company_variable(company_name)

    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>Single Ledger</ID>
    </HEADER>

    <BODY>
        <DESC>
            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
                {company_xml}
            </STATICVARIABLES>

            <TDL>
                <TDLMESSAGE>

                    <COLLECTION NAME="Single Ledger">
                        <TYPE>Ledger</TYPE>
                        <FILTER>SingleLedgerFilter</FILTER>

                        <FETCH>
                            NAME,
                            OPENINGBALANCE,
                            CLOSINGBALANCE,
                            GUID
                        </FETCH>
                    </COLLECTION>

                    <SYSTEM TYPE="Formulae"
                            NAME="SingleLedgerFilter">
                        $Name = "{safe_ledger_name}"
                    </SYSTEM>

                </TDLMESSAGE>
            </TDL>
        </DESC>
    </BODY>
</ENVELOPE>
"""


# ============================================================
# LEDGER REPORT - NATIVE TALLY REPORT
# ============================================================

def build_ledger_report_request(
    ledger_name: str,
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = None,
) -> str:

    safe_ledger_name = escape(ledger_name)

    company_xml = build_company_variable(company_name)
    from_date_xml = _date_variable("SVFROMDATE", from_date)
    to_date_xml = _date_variable("SVTODATE", to_date)

    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Data</TYPE>
        <ID>Ledger Vouchers</ID>
    </HEADER>

    <BODY>
        <DESC>

            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>

                {company_xml}

                {from_date_xml}
                {to_date_xml}

                <LEDGERNAME>{safe_ledger_name}</LEDGERNAME>

                <SHOWRUNBALANCE>Yes</SHOWRUNBALANCE>
                <ExplodeNarrFlag>Yes</ExplodeNarrFlag>

            </STATICVARIABLES>

        </DESC>
    </BODY>
</ENVELOPE>
"""


# ============================================================
# LEDGER VOUCHER COLLECTION
# ============================================================

def build_ledger_voucher_collection_request(
    ledger_name: str,
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = None,
) -> str:
    """
    ledger_name is intentionally NOT sent to Tally as a server-side
    <FILTER> here - matching happens entirely in Python instead,
    against every voucher this fetches.

    A TDL formula against ALLLEDGERENTRIES may resolve only against
    the first ledger entry instead of walking every ledger entry.

    Therefore this request fetches vouchers and the existing parser
    performs the ledger-name matching.

    Do not put an XML/HTML-style comment inside the returned request
    because TallyPrime may reject the request.
    """

    company_xml = build_company_variable(company_name)
    from_date_xml = _date_variable("SVFROMDATE", from_date)
    to_date_xml = _date_variable("SVTODATE", to_date)

    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>Ledger Voucher Collection</ID>
    </HEADER>

    <BODY>
        <DESC>

            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>

                {company_xml}
                {from_date_xml}
                {to_date_xml}

            </STATICVARIABLES>

            <TDL>
                <TDLMESSAGE>

                    <COLLECTION NAME="Ledger Voucher Collection">
                        <TYPE>Voucher</TYPE>

                        <FETCH>
                            DATE,
                            GUID,
                            VOUCHERTYPENAME,
                            VOUCHERNUMBER,
                            REFERENCE,
                            PARTYLEDGERNAME,
                            PARTYNAME,
                            NARRATION,
                            ISDELETED,
                            ALLLEDGERENTRIES.*,
                            ALLLEDGERENTRIES.CATEGORYALLOCATIONS.*,
                            ALLLEDGERENTRIES.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.*,
                            ALLINVENTORYENTRIES.*
                        </FETCH>

                    </COLLECTION>

                </TDLMESSAGE>
            </TDL>

        </DESC>
    </BODY>
</ENVELOPE>
"""


# ============================================================
# VOUCHER DETAIL
# ============================================================

def build_voucher_detail_request(
    voucher_type: str,
    voucher_number: str,
    voucher_date: date | None = None,
    company_name: str | None = None,
) -> str:

    safe_type = tdl_string(voucher_type)
    safe_number = tdl_string(voucher_number)

    company_xml = build_company_variable(company_name)

    date_xml = ""

    if voucher_date is not None:
        date_xml = (
            _date_variable("SVFROMDATE", voucher_date)
            + _date_variable("SVTODATE", voucher_date)
        )

    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>Voucher Detail Collection</ID>
    </HEADER>

    <BODY>
        <DESC>

            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>

                {company_xml}
                {date_xml}

            </STATICVARIABLES>

            <TDL>
                <TDLMESSAGE>

                    <COLLECTION NAME="Voucher Detail Collection">
                        <TYPE>Voucher</TYPE>

                        <FETCH>
                            DATE,
                            GUID,
                            VOUCHERTYPENAME,
                            VOUCHERNUMBER,
                            REFERENCE,
                            REFERENCEDATE,
                            PARTYLEDGERNAME,
                            PARTYNAME,
                            NARRATION,
                            ISDELETED,
                            ISCANCELLED,
                            ISINVOICE,
                            PERSISTEDVIEW,
                            BASICBUYERNAME,
                            ALLLEDGERENTRIES.*,
                            LEDGERENTRIES.*,
                            ALLINVENTORYENTRIES.*,
                            INVENTORYENTRIES.*
                        </FETCH>

                        <FILTER>VoucherDetailFilter</FILTER>

                    </COLLECTION>

                    <SYSTEM TYPE="Formulae"
                            NAME="VoucherDetailFilter">
                        $VoucherTypeName = "{safe_type}" AND
                        $VoucherNumber = "{safe_number}"
                    </SYSTEM>

                </TDLMESSAGE>
            </TDL>

        </DESC>
    </BODY>
</ENVELOPE>
"""


# ============================================================
# DAY BOOK
# ============================================================

def build_day_book_request(
    company_name: str | None = None,
    from_date: date | None = None,
    to_date: date | None = None,
) -> str:
    """
    Every voucher of the period, whatever its type - the data behind
    Tally's Day Book. Each voucher carries its ledger entries (for the
    Particulars / Debit / Credit columns) and its stock entries (for the
    Inwards / Outwards quantity of an inventory voucher).
    """

    company_xml = build_company_variable(company_name)
    from_date_xml = _date_variable("SVFROMDATE", from_date)
    to_date_xml = _date_variable("SVTODATE", to_date)

    date_clauses = []
    if from_date is not None:
        date_clauses.append("$Date &gt;= $$SystemPeriodFrom")
    if to_date is not None:
        date_clauses.append("$Date &lt;= $$SystemPeriodTo")

    filter_ref_xml = (
        "<FILTER>DayBookDateFilter</FILTER>"
        if date_clauses
        else ""
    )
    filter_def_xml = (
        f"""
                    <SYSTEM TYPE="Formulae" NAME="DayBookDateFilter">
                        {" AND ".join(date_clauses)}
                    </SYSTEM>"""
        if date_clauses
        else ""
    )

    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>Day Book Vouchers</ID>
    </HEADER>

    <BODY>
        <DESC>

            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>

                {company_xml}
                {from_date_xml}
                {to_date_xml}

            </STATICVARIABLES>

            <TDL>
                <TDLMESSAGE>

                    <COLLECTION NAME="Day Book Vouchers">
                        <TYPE>Voucher</TYPE>
                        {filter_ref_xml}

                        <FETCH>
                            DATE,
                            GUID,
                            VOUCHERTYPENAME,
                            VOUCHERNUMBER,
                            REFERENCE,
                            PARTYLEDGERNAME,
                            PARTYNAME,
                            NARRATION,
                            ISDELETED,
                            ISCANCELLED,
                            ISOPTIONAL,
                            ISPOSTDATED,
                            ALLLEDGERENTRIES.*,
                            LEDGERENTRIES.*,
                            ALLINVENTORYENTRIES.*,
                            INVENTORYENTRIES.*
                        </FETCH>

                    </COLLECTION>
                    {filter_def_xml}

                </TDLMESSAGE>
            </TDL>

        </DESC>
    </BODY>
</ENVELOPE>
"""


# ============================================================
# CHATBOT LEDGER REQUEST
# ============================================================

def build_chatbot_ledger_request(
    ledger_name: str,
    company_name: str | None = None,
    from_date: date | None = None,
    to_date: date | None = None,
):
    """
    Build a ledger-scoped voucher request for the chatbot.

    Financial values are requested from Tally.
    This builder does not calculate balances or amounts.
    """
    safe_ledger_name = escape(ledger_name.strip())

    company_xml = build_company_variable(
        company_name
    )

    from_date_xml = ""
    to_date_xml = ""

    if from_date:
        from_date_xml = (
            f"<SVFROMDATE>"
            f"{format_tally_date(from_date)}"
            f"</SVFROMDATE>"
        )

    if to_date:
        to_date_xml = (
            f"<SVTODATE>"
            f"{format_tally_date(to_date)}"
            f"</SVTODATE>"
        )

    return f"""
    <ENVELOPE>
        <HEADER>
            <VERSION>1</VERSION>
            <TALLYREQUEST>Export</TALLYREQUEST>
            <TYPE>Collection</TYPE>
            <ID>Chatbot Ledger Voucher Collection</ID>
        </HEADER>

        <BODY>
            <DESC>

                <STATICVARIABLES>
                    <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
                    {company_xml}
                    {from_date_xml}
                    {to_date_xml}
                </STATICVARIABLES>

                <TDL>
                    <TDLMESSAGE>

                        <COLLECTION NAME="Chatbot Ledger Voucher Collection">

                            <TYPE>Vouchers : Ledger</TYPE>

                            <CHILDOF>
                                {safe_ledger_name}
                            </CHILDOF>

                            <FETCH>
                                DATE,
                                GUID,
                                VOUCHERTYPENAME,
                                VOUCHERNUMBER,
                                NARRATION,
                                PARTYLEDGERNAME,
                                ISDELETED,
                                ALLLEDGERENTRIES.*,
                                ALLINVENTORYENTRIES.*
                            </FETCH>

                        </COLLECTION>

                    </TDLMESSAGE>
                </TDL>

            </DESC>
        </BODY>
    </ENVELOPE>
    """


def build_voucher_type_order_request(company_name: str | None = None) -> str:
    """Tally's voucher types with their position (MASTERID): the order
    its Day Book lists a day's vouchers in."""

    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>Day Book Voucher Types</ID>
    </HEADER>
    <BODY>
        <DESC>
            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
                {build_company_variable(company_name)}
            </STATICVARIABLES>
            <TDL>
                <TDLMESSAGE>
                    <COLLECTION NAME="Day Book Voucher Types">
                        <TYPE>VoucherType</TYPE>
                        <FETCH>NAME, PARENT, MASTERID</FETCH>
                    </COLLECTION>
                </TDLMESSAGE>
            </TDL>
        </DESC>
    </BODY>
</ENVELOPE>
"""


def build_voucher_register_request(
    company_name: str | None = None,
    from_date: date | None = None,
    to_date: date | None = None,
) -> str:
    """
    Build Tally's built-in Voucher Register export request.

    Used as a fallback when custom TYPE=Voucher collections return empty
    (e.g., companies whose active Tally period differs from the queried FY).
    """
    company_xml = build_company_variable(company_name)
    from_date_xml = _date_variable("SVFROMDATE", from_date)
    to_date_xml = _date_variable("SVTODATE", to_date)

    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Data</TYPE>
        <ID>Voucher Register</ID>
    </HEADER>

    <BODY>
        <DESC>
            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
                {company_xml}
                {from_date_xml}
                {to_date_xml}
            </STATICVARIABLES>
        </DESC>
    </BODY>
</ENVELOPE>
"""


def build_ledger_monthly_summary_request(
    ledger_name: str,
    from_date: date | None = None,
    to_date: date | None = None,
    company_name: str | None = None,
) -> str:
    """
    Build Tally's built-in Ledger Monthly Summary export request for
    reading the exact period opening balance and monthly summary rows.
    """
    safe_ledger_name = escape(ledger_name.strip())
    company_xml = build_company_variable(company_name)
    from_date_xml = _date_variable("SVFROMDATE", from_date)
    to_date_xml = _date_variable("SVTODATE", to_date)

    return f"""
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Data</TYPE>
        <ID>Ledger Monthly Summary</ID>
    </HEADER>

    <BODY>
        <DESC>
            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
                {company_xml}
                {from_date_xml}
                {to_date_xml}
                <LEDGERNAME>{safe_ledger_name}</LEDGERNAME>
            </STATICVARIABLES>
        </DESC>
    </BODY>
</ENVELOPE>
"""
