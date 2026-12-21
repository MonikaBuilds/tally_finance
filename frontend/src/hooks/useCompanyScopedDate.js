import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import {
  getStoredSelectedCompany,
  normalizeCompanyName,
} from '../utils/companySelection'
import { shouldResetDateOnCompanySwitch } from '../utils/companyDateState'

/**
 * Manage a URL-backed "As on" date parameter alongside a draft input value
 * scoped to the active company so switching companies automatically clears stale
 * drafts without calling setState synchronously inside useEffect.
 */
export function useCompanyScopedDate({ storageKey, paramName, fallbackDate = '' }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [selectedCompany, setSelectedCompany] = useState(() => getStoredSelectedCompany())
  const [draft, setDraft] = useState(null)

  useEffect(() => {
    function handleCompanyChanged(event) {
      setDraft(null)
      setSelectedCompany(
        normalizeCompanyName(event?.detail?.company) ?? getStoredSelectedCompany()
      )
    }
    window.addEventListener('tfi:company-changed', handleCompanyChanged)
    return () => window.removeEventListener('tfi:company-changed', handleCompanyChanged)
  }, [])

  useEffect(() => {
    if (!shouldResetDateOnCompanySwitch(storageKey, selectedCompany)) {
      return
    }
    if (searchParams.has(paramName)) {
      const next = new URLSearchParams(searchParams)
      next.delete(paramName)
      setSearchParams(next, { replace: true })
    }
  }, [storageKey, paramName, selectedCompany, searchParams, setSearchParams])

  const urlValue = searchParams.get(paramName) || ''
  const value = urlValue || fallbackDate || ''
  const draftValue = draft && draft.company === selectedCompany ? draft.value : null

  const setDraftValue = (nextValue) => {
    if (nextValue === null || nextValue === undefined) {
      setDraft(null)
      return
    }
    setDraft({ company: selectedCompany, value: nextValue })
  }

  const updateParams = (updates) => {
    const next = new URLSearchParams(searchParams)
    Object.entries(updates).forEach(([k, v]) => {
      if (v) next.set(k, v)
      else next.delete(k)
    })
    setSearchParams(next)
  }

  return {
    searchParams,
    setSearchParams,
    selectedCompany,
    urlValue,
    value,
    draftValue,
    setDraftValue,
    updateParams,
  }
}
