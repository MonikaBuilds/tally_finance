import { useEffect, useMemo, useState } from 'react'
import { useFetch } from '../../hooks/useFetch'
import { financialYearEnd } from '../../hooks/useDefaultAsOnDate'
import { computeLiveCompanyPeriod } from '../../utils/companyDateState'
import {
  getStoredSelectedCompany,
  normalizeCompanyName,
} from '../../utils/companySelection'

// Default Trial Balance period = the company's own financial year,
// derived from the books-from date Tally reports for the company (the
// same source useDefaultAsOnDate uses). Nothing here is hardcoded: if
// Tally gives no usable books-from date, `from`/`to` stay empty and the
// Trial Balance is requested without dates (Tally's own default period).
//
// `ready` is false only while the company list is still loading.
export function useCompanyFinancialYear({ forceRefresh = false } = {}) {
  const { data, loading, error } = useFetch(
    forceRefresh ? '/tally/companies?force_refresh=true' : '/tally/companies'
  )
  const [selectedName, setSelectedName] = useState(() => getStoredSelectedCompany())

  useEffect(() => {
    function handleCompanyChange(event) {
      setSelectedName(
        normalizeCompanyName(event?.detail?.company) ?? getStoredSelectedCompany()
      )
    }
    window.addEventListener('tfi:company-changed', handleCompanyChange)
    return () => window.removeEventListener('tfi:company-changed', handleCompanyChange)
  }, [])

  return useMemo(() => {
    if (loading) {
      return {
        ready: false,
        from: '',
        to: '',
        liveFrom: '',
        liveTo: '',
        gstin: '',
        gst_registration_type: '',
        state: '',
        tan: '',
        tan_deductor_type: '',
      }
    }

    const companies = data?.companies

    if (error || !Array.isArray(companies) || companies.length === 0) {
      return {
        ready: true,
        from: '',
        to: '',
        liveFrom: '',
        liveTo: '',
        gstin: '',
        gst_registration_type: '',
        state: '',
        tan: '',
        tan_deductor_type: '',
        reason: error
          ? `The company list could not be loaded (${error}).`
          : 'Tally returned no company.',
      }
    }

    const company =
      (selectedName &&
        companies.find(
          (c) => c.name?.toLowerCase() === selectedName.toLowerCase()
        )) ||
      companies[0]

    // starting_from is where the company's current period begins in
    // Tally; books_from is only the fallback.
    const to = financialYearEnd(company?.starting_from || company?.books_from)
    const { liveFrom, liveTo } = computeLiveCompanyPeriod(company)

    const gstin = company?.gstin || ''
    const gstRegistrationType = company?.gst_registration_type || ''
    const state = company?.state || ''
    const tan = company?.tan || ''
    const tanDeductorType = company?.tan_deductor_type || ''

    if (!to) {
      return {
        ready: true,
        from: '',
        to: '',
        liveFrom,
        liveTo,
        gstin,
        gst_registration_type: gstRegistrationType,
        state,
        tan,
        tan_deductor_type: tanDeductorType,
        reason: `Tally did not return a books-from / starting date for "${company?.name}".`,
      }
    }

    // Financial year ends 31-Mar, so it started 1-Apr the year before.
    const from = `${Number(to.slice(0, 4)) - 1}-04-01`

    return {
      ready: true,
      from,
      to,
      liveFrom: liveFrom || from,
      liveTo: liveTo || to,
      gstin,
      gst_registration_type: gstRegistrationType,
      state,
      tan,
      tan_deductor_type: tanDeductorType,
    }
  }, [data, loading, error, selectedName])
}
