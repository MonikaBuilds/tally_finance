"""
Company parser for Tally XML responses.

This module is responsible only for parsing company-related
information returned by Tally.

It does not create, calculate, or modify company information.
The values are taken directly from the Tally XML response.
"""

from app.tally.parsers.common import (
    parse_xml,
    _first_text,
    _text,
    format_tally_date,
)


# ============================================================
# COMPANY PARSER
# ============================================================

def _first_nonempty(company, *paths: str) -> str:
    for path in paths:
        node = company.find(path)
        if node is not None and node.text and node.text.strip():
            return node.text.strip()
    return ""


def parse_companies(xml_text: str):
    """
    Parse the list of companies returned by Tally.

    For every company, we read the available company details
    directly from the XML response.

    Returned information includes:
    - company name
    - GUID
    - books starting date
    - company starting date
    - GST registration type
    - GSTIN
    - state / TAN
    """

    # Convert the raw Tally XML response into an XML tree.
    root = parse_xml(xml_text)

    companies = []

    # Tally returns each company inside a COMPANY element.
    for company in root.findall(".//COMPANY"):

        # In some Tally responses the company name is available
        # as a child element.
        name = _first_text(
            company,
            "NAME",
        )

        # In other responses NAME may be an XML attribute.
        # Use it only when the child element did not contain a name.
        if not name:
            name = company.attrib.get(
                "NAME",
                "",
            )

        # A company without a name is not useful to callers,
        # so ignore that incomplete entry.
        if not name:
            continue

        gst_registration_type = _first_nonempty(
            company,
            "GSTREGISTRATIONTYPE",
            "CMPGSTREGISTRATIONTYPE",
            ".//GSTREGISTRATIONDETAILS.LIST/GSTREGISTRATIONTYPE",
            ".//TAXREGISTRATIONDETAILS.LIST/GSTREGISTRATIONTYPE",
        )
        gstin = _first_nonempty(
            company,
            "GSTIN",
            "CMPGSTIN",
            ".//GSTREGISTRATIONDETAILS.LIST/GSTIN",
            ".//GSTREGISTRATIONDETAILS.LIST/GSTREGNUMBER",
            ".//TAXREGISTRATIONDETAILS.LIST/GSTIN",
            ".//TAXREGISTRATIONDETAILS.LIST/GSTREGNUMBER",
        )
        state = _first_nonempty(company, "STATENAME", "PRIORSTATENAME")
        tan = _first_nonempty(company, "TANNUMBER", "TAN")
        tan_deductor_type = _first_nonempty(company, "TANDEDUCTORTYPE")

        company_data = {
            "name": name,

            # Unique company identifier returned by Tally.
            "guid": _text(
                company,
                "GUID",
            ),

            # Keep the date value from Tally but normalize its
            # technical date format for the API response.
            "books_from": format_tally_date(
                _text(
                    company,
                    "BOOKSFROM",
                )
            ),

            "starting_from": format_tally_date(
                _text(
                    company,
                    "STARTINGFROM",
                )
            ),

            "ending_at": format_tally_date(
                _first_nonempty(
                    company,
                    "ENDINGAT",
                )
            ),

            "sv_from_date": format_tally_date(
                _first_nonempty(
                    company,
                    "SVFROMDATE",
                )
            ),

            "sv_to_date": format_tally_date(
                _first_nonempty(
                    company,
                    "SVTODATE",
                )
            ),

            "last_voucher_date": format_tally_date(
                _first_nonempty(
                    company,
                    "LASTVCHDATE",
                )
            ),

            "tally_current_date": format_tally_date(
                _first_nonempty(
                    company,
                    "TALLYCURRENTDATE",
                    "TALLYMACHINEDATE",
                )
            ),

            # GST & TDS registration information read directly from Tally.
            "gst_registration_type": gst_registration_type,

            "gstin": gstin,

            "state": state,
            "tan": tan,
            "tan_deductor_type": tan_deductor_type,
        }

        companies.append(
            company_data
        )

    return {
        "success": True,
        "companies": companies,
        "count": len(companies),
    }