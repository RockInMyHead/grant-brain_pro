import { publicCatalog } from './admin.mjs'
import { snapshot } from './registry.mjs'
import { feedIndex } from './indexing.mjs'
import {
  categoryNames, indexableProgram, journalEntries, listedStatuses, prepareCatalog, programTypes, renderPage,
} from '../dist/server/server-render.js'

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, char => escapes[char])

export function configuredOrigin(value) {
  if (!value) return null
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('PUBLIC_ORIGIN must be an HTTPS origin without a path, query or fragment.')
  return url.origin
}

function sitemap({ programs }, origin) {
  const entries = [{ path: '/' }, { path: '/podbor' }, { path: '/journal' }, ...journalEntries]
  const counts = new Map()
  function add(path) {
    counts.set(path, (counts.get(path) ?? 0) + 1)
  }
  for (const p of programs) {
    if (!listedStatuses.includes(p.status)) continue
    add('/catalog')
    const kind = programTypes.indexOf(p.type)
    if (categoryNames[kind]) add('/catalog?kind=' + kind)
    for (const region of new Set(p.regions)) add('/catalog?' + new URLSearchParams({ region }))
  }
  for (const [path, total] of counts) {
    if (path === '/catalog' || total >= 3) entries.push({ path })
  }
  for (const p of programs) {
    if (indexableProgram(p)) entries.push({ path: '/program/' + p.id, modified: p.updated })
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    entries.map(({ path, modified }) => `  <url><loc>${escape(origin + path)}</loc>${
      modified && Number.isFinite(Date.parse(modified)) ? '<lastmod>' + new Date(modified).toISOString() + '</lastmod>' : ''
    }</url>`).join('\n') + '\n</urlset>\n'
}

export function publicPages({ db, template, origin, catalogSnapshot }) {
  let data = catalogSnapshot ? prepareCatalog(catalogSnapshot) : null
  let readAt = 0
  let sitemapBody
  let feedBody
  const cache = new Map()
  const journal = new Set(['/journal', ...journalEntries.map(entry => entry.path)])
  const empty = { programs: [], regions: [], runs: [], feeds: [] }
  const root = `<div id="root" data-origin="${escape(origin)}"></div>`
  // Vite emits the module in the head. Keep CSS and metadata there and run the app after the HTML.
  const module = template.match(/<script type="module"[^>]*><\/script>/)?.[0] ?? ''
  const shell = template.replace(module, '')
  return function respond(path, query, localOrigin) {
    if (path === '/robots.txt') {
      const rule = 'User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\n'
      return {
        code: 200, type: 'text/plain; charset=utf-8',
        body: rule + (origin ? '\nSitemap: ' + origin + '/sitemap.xml\n' : ''),
      }
    }
    if (!journal.has(path) && (!data || (!catalogSnapshot && Date.now() - readAt > 60_000))) {
      data = prepareCatalog(publicCatalog(snapshot(db)))
      readAt = Date.now()
      sitemapBody = undefined
      feedBody = undefined
      cache.clear()
    }
    if (path === '/sitemap.xml') {
      sitemapBody ??= sitemap(data, origin ?? localOrigin)
      return { code: 200, type: 'application/xml; charset=utf-8', body: sitemapBody,
        ...(origin ? {} : { robots: 'noindex' }),
      }
    }
    if (path === '/feed.xml') {
      sitemapBody ??= sitemap(data, origin ?? localOrigin)
      feedBody ??= feedIndex(sitemapBody, origin ?? localOrigin)
      return { code: 200, type: 'application/rss+xml; charset=utf-8', body: feedBody,
        ...(origin ? {} : { robots: 'noindex' }),
      }
    }
    // Cache only public, unpersonalised HTML. Never store search terms or account parameters.
    const cacheable = !query.size && (journal.has(path) || ['/', '/catalog', '/podbor'].includes(path))
    if (cacheable && cache.has(path)) return cache.get(path)
    const { code, head, body, robots } = renderPage(path, query, data ?? empty, origin ?? '')
    const html = shell.replace(/<title>[^<]*<\/title>/, () => head)
      .replace('<div id="root"></div>', () => body + root + module)
    const result = { code, type: 'text/html; charset=utf-8', body: html, robots }
    if (cacheable) cache.set(path, result)
    return result
  }
}
