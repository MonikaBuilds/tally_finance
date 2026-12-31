"""
Tally XML builders for company-related requests.
"""


# ============================================================
# COMPANIES
# ============================================================

def build_company_request() -> str:
    # Custom collection name ("TFI Company List"): Tally ignores <FETCH> and
    # <NATIVEMETHOD> on the reserved built-in "List of Companies" collection,
    # omitting STARTINGFROM, BOOKSFROM, GUID, and GSTIN.
    return """
<ENVELOPE>
    <HEADER>
        <VERSION>1</VERSION>
        <TALLYREQUEST>Export</TALLYREQUEST>
        <TYPE>Collection</TYPE>
        <ID>TFI Company List</ID>
    </HEADER>

    <BODY>
        <DESC>
            <STATICVARIABLES>
                <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
            </STATICVARIABLES>

            <TDL>
                <TDLMESSAGE>

                    <COLLECTION NAME="TFI Company List">
                        <TYPE>Company</TYPE>

                        <NATIVEMETHOD>
                            NAME,
                            GUID,
                            BOOKSFROM,
                            STARTINGFROM,
                            ENDINGAT,
                            GSTREGISTRATIONTYPE,
                            GSTIN,
                            CMPGSTIN,
                            STATENAME,
                            PRIORSTATENAME,
                            TANNUMBER,
                            TANDEDUCTORTYPE,
                            GSTREGISTRATIONDETAILS.LIST
                        </NATIVEMETHOD>
                        <COMPUTE>SVFROMDATE : ##SVFromDate</COMPUTE>
                        <COMPUTE>SVTODATE : ##SVToDate</COMPUTE>
                        <COMPUTE>LASTVCHDATE : $LastVoucherDate</COMPUTE>
                        <COMPUTE>TALLYCURRENTDATE : $$CurrentDate</COMPUTE>
                        <COMPUTE>TALLYMACHINEDATE : $$MachineDate</COMPUTE>
                    </COLLECTION>

                </TDLMESSAGE>
            </TDL>
        </DESC>
    </BODY>
</ENVELOPE>
"""
