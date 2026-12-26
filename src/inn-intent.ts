import { normalizeInn } from '../shared/inn'
import { navigate } from './routes'

export function parseInnInput(value: string) {
  return normalizeInn(value.replace(/^\s*инн\s*:?\s*/i, ''))
}

// An INN pasted into ordinary search should never become a public ?q= URL.
// Hand it to the form in the current tab only, without automatically querying FNS.
let pending = ''
export function offerInnSearch(query: string) {
  const digits = parseInnInput(query)
  if (!/^\d{10,12}$/.test(digits)) return false
  pending = digits
  navigate('/podbor')
  return true
}

export function takeInn() {
  const digits = pending
  pending = ''
  return digits
}
