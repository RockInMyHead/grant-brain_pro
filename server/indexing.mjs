import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// A small, read-only feed for crawlers. It links public pages discovered from sitemap.xml.
export function feedIndex(sitemap, origin, limit = 60) {
  const urls = [...String(sitemap).matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1])
    .filter(url => url.startsWith(origin + '/'))
    .filter(url => url !== origin + '/sitemap.xml')
    .slice(0, limit)
  const items = urls.map(url => `    <item><link>${url}</link></item>`).join('\n')
  return '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0">\n  <channel>\n' +
    '    <title>Grantbrain</title>\n    <link>' + origin + '/</link>\n    <description>Меры поддержки бизнеса: гранты, субсидии, займы и подбор по ИНН</description>\n' +
    items + '\n  </channel>\n</rss>\n'
}

export function feedStatus(origin, extra = {}) {
  return {
    origin,
    robots: origin + '/robots.txt',
    sitemap: origin + '/sitemap.xml',
    feed: origin + '/feed.xml',
    ...extra,
  }
}

export function writeLastDeploy(filename, value = new Date()) {
  try {
    mkdirSync(new URL('.', 'file://' + filename).pathname, { recursive: true })
    writeFileSync(filename, JSON.stringify({ at: new Date(value).toISOString() }))
  } catch { /* optional deploy stamp */ }
}

export function deployInfo(filename) {
  try {
    const data = JSON.parse(readFileSync(filename, 'utf8'))
    return Number.isFinite(Date.parse(data.at)) ? data.at : null
  } catch {
    return null
  }
}
