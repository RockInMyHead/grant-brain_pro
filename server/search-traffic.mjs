import { randomBytes } from 'node:crypto'

const days = 30
const dayMs = 86_400_000
const moscowDate = time => new Date(time + 3 * 3_600_000).toISOString().slice(0, 10)
const firstDay = time => moscowDate(time - (days - 1) * dayMs)

// Only names from this list are written to SQLite. Do not match arbitrary subdomains
// (e.g. Google Docs is not Google Search and Gemini has its own attribution).
const services = [
  ['Яндекс', 'search', ['ya.ru', 'yandex.ru', 'yandex.com', 'yandex.by', 'yandex.kz', 'yandex.uz', 'yandex.com.tr']],
  ['Google', 'search', ['google.com', 'google.ru', 'google.by', 'google.kz', 'google.uz', 'google.co.uk',
    'google.com.tr', 'google.de', 'google.fr', 'google.com.ua', 'google.am', 'google.ge']],
  ['Bing', 'search', ['bing.com']],
  ['DuckDuckGo', 'search', ['duckduckgo.com', 'html.duckduckgo.com', 'lite.duckduckgo.com']],
  ['Yahoo', 'search', ['search.yahoo.com']],
  ['Mail.ru', 'search', ['go.mail.ru']],
  ['Рамблер', 'search', ['nova.rambler.ru']],
  ['ChatGPT', 'ai', ['chatgpt.com', 'chat.openai.com']],
  ['Perplexity', 'ai', ['perplexity.ai']],
  ['Claude', 'ai', ['claude.ai']],
  ['Gemini', 'ai', ['gemini.google.com']],
  ['Copilot', 'ai', ['copilot.microsoft.com']],
  ['DeepSeek', 'ai', ['chat.deepseek.com']],
  ['Grok', 'ai', ['grok.com']],
  ['Алиса', 'ai', ['alice.yandex.ru']],
]
const groups = new Map(services.map(([name, group]) => [name, group]))
const hosts = new Map(services.flatMap(([name, , list]) => list.map(host => [host, name])))
const automated = /bot\b|crawler|spider|slurp|headlesschrome|lighthouse|googleother|google-inspectiontool|(?:chatgpt|perplexity|claude)-user|curl\/|wget\/|python-requests|go-http-client|node-fetch/i
const visitorMaxAge = 30 * 86_400
const pageTimeout = 60_000

function visitorTimestamp(token) {
  return token ? Number.parseInt(token.slice(0, 8), 16) : 0
}

export function validVisitorToken(headers, now = Date.now()) {
  const token = visitorToken(headers)
  if (!token) return undefined
  const created = visitorTimestamp(token)
  const current = Math.floor(now / 1000)
  return created <= current + 60 && current - created <= visitorMaxAge ? token : undefined
}

export function isVisitorRequest(headers) {
  if (automated.test(headers['user-agent'])) return false
  if (headers['sec-fetch-dest'] && headers['sec-fetch-dest'] !== 'document') return false
  if (headers['sec-fetch-mode'] && headers['sec-fetch-mode'] !== 'navigate') return false
  for (const key of ['purpose', 'sec-purpose', 'x-purpose', 'x-moz']) {
    if (/prefetch|prerender/i.test(headers[key])) return false
  }
  return true
}

export function newVisitorToken(now = Date.now()) {
  const seconds = Math.floor(now / 1000).toString(16)
  return seconds + randomBytes(15).toString('hex').slice(0, 32 - seconds.length)
}

export function visitorCookie(value) {
  return 'gb_visitor=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + visitorMaxAge
}

export function visitorToken(headers) {
  const match = /(?:^|;\s*)gb_visitor=([a-f0-9]{32})(?:\s*(?:;|$))/.exec(headers.cookie || '')
  return match?.[1]
}

function isVisit({ method, headers }) {
  if (method !== 'GET') return false
  if (headers['sec-fetch-dest'] && headers['sec-fetch-dest'] !== 'document') return false
  if (headers['sec-fetch-mode'] && headers['sec-fetch-mode'] !== 'navigate') return false
  if (automated.test(headers['user-agent'])) return false
  for (const key of ['purpose', 'sec-purpose', 'x-purpose', 'x-moz']) {
    if (/prefetch|prerender/i.test(headers[key])) return false
  }
  return true
}


function referral(headers) {
  const from = headers.referer
  if (typeof from !== 'string' || !/^https?:\/\/[^/\s]/i.test(from)) return
  if (/[\\\s]/.test(from) || !URL.canParse(from)) return
  const url = new URL(from)
  if (url.username || url.password || url.port) return
  return hosts.get(url.hostname.replace(/^www\./, '').replace(/\.$/, ''))
}

export function createSearchTraffic(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS search_tracking (
      id INTEGER PRIMARY KEY CHECK(id=1), started_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS search_traffic (
      date TEXT NOT NULL, source TEXT NOT NULL, count INTEGER NOT NULL CHECK(count>0),
      PRIMARY KEY(date, source)
    ) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS site_visits (
      date TEXT NOT NULL, count INTEGER NOT NULL CHECK(count>0),
      PRIMARY KEY(date)
    ) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS site_visitors (
      date TEXT NOT NULL, visitor TEXT NOT NULL, day_count INTEGER NOT NULL CHECK(day_count>0),
      PRIMARY KEY(date, visitor)
    ) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS inn_lookups (
      date TEXT NOT NULL, count INTEGER NOT NULL CHECK(count>0),
      PRIMARY KEY(date)
    ) STRICT, WITHOUT ROWID;
  `)
  const started = Date.now()
  db.prepare('INSERT OR IGNORE INTO search_tracking(id, started_at) VALUES (1, ?)').run(started)
  const since = new Date(db.prepare('SELECT started_at FROM search_tracking WHERE id=1').get().started_at).toISOString()
  const increment = db.prepare(`
    INSERT INTO search_traffic(date, source, count) VALUES (?, ?, 1)
    ON CONFLICT(date, source) DO UPDATE SET count=count+1
  `)
  const incrementVisit = db.prepare(`
    INSERT INTO site_visits(date, count) VALUES (?, 1)
    ON CONFLICT(date) DO UPDATE SET count = count + 1
  `)
  const incrementVisitor = db.prepare(`
    INSERT INTO site_visitors(date, visitor, day_count) VALUES (?, ?, 1)
    ON CONFLICT(date, visitor) DO UPDATE SET day_count = day_count + 1
  `)
  const incrementInnLookup = db.prepare(`
    INSERT INTO inn_lookups(date, count) VALUES (?, 1)
    ON CONFLICT(date) DO UPDATE SET count = count + 1
  `)
  const visitTotal = db.prepare(`
    SELECT coalesce(sum(count), 0) AS count FROM site_visits WHERE date BETWEEN ? AND ?
  `)
  const visitorTotal = db.prepare(`
    SELECT count(DISTINCT visitor) AS count FROM site_visitors WHERE date BETWEEN ? AND ?
  `)
  const innLookupTotal = db.prepare(`
    SELECT coalesce(sum(count), 0) AS count FROM inn_lookups WHERE date BETWEEN ? AND ?
  `)
  const prune = db.prepare('DELETE FROM search_traffic WHERE date < ?')
  const pruneVisits = db.prepare('DELETE FROM site_visits WHERE date < ?')
  const pruneVisitors = db.prepare('DELETE FROM site_visitors WHERE date < ?')
  const pruneInnLookups = db.prepare('DELETE FROM inn_lookups WHERE date < ?')
  const totals = db.prepare(`
    SELECT source AS name, sum(count) AS count FROM search_traffic
    WHERE date BETWEEN ? AND ? GROUP BY source ORDER BY count DESC, source
  `)
  prune.run(firstDay(started))
  pruneVisits.run(firstDay(started))
  pruneVisitors.run(firstDay(started))
  pruneInnLookups.run(firstDay(started))
  let lastPruned = moscowDate(started)
  function pruneOld(now) {
    const today = moscowDate(now)
    if (today === lastPruned) return
    prune.run(firstDay(now))
    pruneVisits.run(firstDay(now))
    pruneVisitors.run(firstDay(now))
    pruneInnLookups.run(firstDay(now))
    lastPruned = today
  }
  return {
    record(req) {
      if (!isVisit(req)) return
      const name = referral(req.headers)
      const now = Date.now()
      const today = moscowDate(now)
      try {
        incrementVisit.run(today)
        const visitor = visitorToken(req.headers)
        if (visitor) incrementVisitor.run(today, visitor)
        if (name) increment.run(today, name)
        pruneOld(now)
      } catch (error) {
        // A failed metric must not interrupt a public response or expose request details.
        console.error('Traffic write failed', error.code ?? error.name)
      }
    },
    recordInnLookup(now = Date.now()) {
      const today = moscowDate(now)
      try {
        incrementInnLookup.run(today)
        pruneOld(now)
      } catch (error) {
        // A failed metric must not interrupt the search response or expose request details.
        console.error('INN lookup write failed', error.code ?? error.name)
      }
    },
    report() {
      const now = Date.now()
      const from = firstDay(now)
      const to = moscowDate(now)
      const sources = totals.all(from, to)
        .map(({ name, count }) => ({ name, group: groups.get(name), count }))
      return {
        since, days,
        total: visitTotal.get(from, to).count,
        visitors: visitorTotal.get(from, to).count,
        innLookups: innLookupTotal.get(from, to).count,
        sources,
      }
    },
  }
}
