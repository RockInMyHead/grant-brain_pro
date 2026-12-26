import { normalizeInn } from '../shared/inn'
import { navigate } from './routes'

// An INN pasted into ordinary search should never become a public ?q= URL.
// Hand it to the form in the current tab only, without automatically querying FNS.
let pending = ''
export function offerInnSearch(query: string) {
  const digits = normalizeInn(query.replace(/^\s*инн\s*:?\s*/i, ''))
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
