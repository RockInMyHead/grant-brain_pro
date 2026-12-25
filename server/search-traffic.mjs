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

function referral({ method, headers }) {
  const from = headers.referer
  if (method !== 'GET' || typeof from !== 'string' || !/^https?:\/\/[^/\s]/i.test(from)) return
  if (headers['sec-fetch-dest'] && headers['sec-fetch-dest'] !== 'document') return
  if (headers['sec-fetch-mode'] && headers['sec-fetch-mode'] !== 'navigate') return
  if (automated.test(headers['user-agent'])) return
  for (const key of ['purpose', 'sec-purpose', 'x-purpose', 'x-moz']) {
    if (/prefetch|prerender/i.test(headers[key])) return
  }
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
  `)
  const started = Date.now()
  db.prepare('INSERT OR IGNORE INTO search_tracking(id, started_at) VALUES (1, ?)').run(started)
  const since = new Date(db.prepare('SELECT started_at FROM search_tracking WHERE id=1').get().started_at).toISOString()
  const increment = db.prepare(`
    INSERT INTO search_traffic(date, source, count) VALUES (?, ?, 1)
    ON CONFLICT(date, source) DO UPDATE SET count=count+1
  `)
  const prune = db.prepare('DELETE FROM search_traffic WHERE date < ?')
  const totals = db.prepare(`
    SELECT source AS name, sum(count) AS count FROM search_traffic
    WHERE date BETWEEN ? AND ? GROUP BY source ORDER BY count DESC, source
  `)
  prune.run(firstDay(started))
  let lastPruned = moscowDate(started)
  return {
    record(req) {
      const name = referral(req)
      if (!name) return
      const now = Date.now()
      const today = moscowDate(now)
      try {
        increment.run(today, name)
        if (today !== lastPruned) {
          prune.run(firstDay(now))
          lastPruned = today
        }
      } catch (error) {
        // A failed metric must not interrupt a public response or expose request details.
        console.error('Search traffic write failed', error.code ?? error.name)
      }
    },
    report() {
      const now = Date.now()
      const sources = totals.all(firstDay(now), moscowDate(now))
        .map(({ name, count }) => ({ name, group: groups.get(name), count }))
      return { since, days, sources }
    },
  }
}
