export const clean = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()

const months = new Map()
for (let m = 0; m < 12; ++m) {
  const date = new Date(Date.UTC(2000, m, 1))
  const number = String(m + 1).padStart(2, '0')
  // Both stand-alone months ("январь") and day + month ("11 января").
  for (const day of [undefined, 'numeric']) {
    const fmt = new Intl.DateTimeFormat('ru-RU', { month: 'long', day, timeZone: 'UTC' })
    const name = fmt.formatToParts(date).find((part) => part.type === 'month').value
    months.set(name.toLowerCase(), number)
  }
}

// Parse only an isolated date. Preserve month-only precision as YYYY-MM for
// comparisons, never substitute the first or last day as the actual deadline.
export function dateParts(text) {
  const value = clean(text)
    .toLowerCase()
    .replace(/\s*г(?:ода|\.)?$/, '')
  const match =
    /^(?:(\d{1,2})\s+)?([а-яё]+)\s+(20\d{2})$/.exec(value) ||
    /^(\d{1,2})\.(\d{2})\.(20\d{2})$/.exec(value)
  if (!match) return null
  const [, d, m, y] = match
  const number = months.get(m) ?? m
  if (!/^(?:0[1-9]|1[0-2])$/.test(number)) return null
  const month = y + '-' + number
  if (!d) return { month, date: null }
  const date = month + '-' + d.padStart(2, '0')
  const stamp = Date.parse(date + 'T00:00:00Z')
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== date) return null
  return { month, date }
}

export function windowStatus({ from, to, deadlineAt, accepting = false }, now = Date.now()) {
  if (!to || (from && (from.month > to.month || (from.date && to.date && from.date > to.date)))) {
    return 'unknown'
  }
  const today = new Date(now + 3 * 3600000).toISOString().slice(0, 10)
  const month = today.slice(0, 7)
  if (deadlineAt && now >= Date.parse(deadlineAt)) return 'closed'
  if (to.date ? today > to.date : month > to.month) return 'closed'
  if (from && (from.date ? today < from.date : month < from.month)) return 'upcoming'
  if (!to.date || (from && !from.date && from.month === month)) return 'unknown'
  return accepting || from?.date ? 'open' : 'unknown'
}
