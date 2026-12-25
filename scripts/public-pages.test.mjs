import assert from 'node:assert/strict'
import { test } from 'node:test'
import { load } from 'cheerio'
import { fixture } from './fixture.mjs'

const canonical = 'https://grantbrain.ru'

// Inspect the initial HTTP document, before React or any API requests run.
function inspect(html, robots, path) {
  const $ = load(html)
  assert.equal($('main').length, 1, path)
  const headings = $('h1,h2,h3').toArray()
  assert.deepEqual(headings.map((node) => node.name), ['h1', 'h2', 'h3'], path)
  for (const node of headings) {
    assert($(node).closest('body main').length, path)
    assert($(node).text().trim(), path)
    assert.equal($(node).closest('[hidden],[aria-hidden="true"],template,noscript').length, 0, path)
    for (const ancestor of [node, ...$(node).parents().toArray()]) {
      assert.doesNotMatch($(ancestor).attr('style') ?? '', /display:\s*none|visibility:\s*hidden/i, path)
    }
  }
  assert.equal($('head title').length, 1, path)
  assert.equal($('body script[type="module"]').length, 1, path)
  assert.equal($('head script').length, 0, path)
  assert($('head title').text().trim(), path)
  assert.equal($('head meta[name=robots]').attr('content'), robots, path)
  assert.equal($('body meta,body title,body link[rel=canonical]').length, 0, path)
  const scripts = $('script[type="application/ld+json"]')
  if (robots === 'noindex,follow') {
    assert.equal(scripts.length, 0, path)
    return { document: $ }
  }
  assert.equal(robots, 'index,follow', path)
  assert.equal($('head link[rel=canonical]').length, 1, path)
  assert($('head meta[name=description]').attr('content')?.trim(), path)
  assert.equal(scripts.length, 1, path)
  assert(scripts.closest('body').length, path)
  const schema = JSON.parse(scripts.text())
  assert.equal(schema['@context'], 'https://schema.org', path)
  const entity = schema['@graph'][0]
  assert.equal(entity.url, $('head link[rel=canonical]').attr('href'), path)
  return { document: $, entity }
}

function checkListing({ document: $, entity }, programs, path) {
  const links = $('main article a[href^="/program/"]').toArray().map((node) => $(node).attr('href'))
  assert.equal(entity.mainEntity['@type'], 'ItemList', path)
  const listed = entity.mainEntity.itemListElement
  assert.equal(listed.length, links.length, path)
  assert(links.length > 0, path)
  links.forEach((href, i) => {
    const entry = listed[i]
    assert.equal(entry['@type'], 'ListItem', path)
    assert.equal(entry.url, canonical + href, path)
    assert.equal(entry.name, programs.get(href).title, path)
    assert.equal($('main article a[href^="/program/"]').eq(i).text(), entry.name, path)
    assert(Number.isSafeInteger(entry.position) && entry.position > 0, path)
    assert.equal(entry.position, listed[0].position + i, path)
  })
}

test('Public SEO pages serve actual HTML, crawl controls and a canonical sitemap', async (t) => {
  const app = await fixture({ publicOrigin: canonical })
  t.after(() => app.close())
  const get = (path, options) => fetch(app.origin + path, { redirect: 'error', ...options })
  const crawl = async (path, status = 200, options) => {
    const response = await get(path, options)
    assert.equal(response.status, status, path)
    assert.match(response.headers.get('content-type'), /^text\/html/, path)
    const html = await response.text()
    return { response, html, ...inspect(html, response.headers.get('x-robots-tag'), path) }
  }
  const { document: home, entity: website, html: homeHTML } = await crawl('/')
  assert.equal(home('main h1').text(), 'Поддержка для бизнеса')
  assert.equal(home('link[rel=canonical]').attr('href'), canonical + '/')
  assert(home('meta[name=description]').attr('content'))
  assert.equal(website['@type'], 'WebSite')
  for (const agent of ['Googlebot', 'YandexBot', 'OAI-SearchBot', 'GPTBot']) {
    const bot = await crawl('/', 200, { headers: { 'User-Agent': agent } })
    assert(bot.html === homeHTML, 'Different HTML for ' + agent)
  }
  const { document: about } = await crawl('/about')
  assert.match(about('main').text(), /ГИСП/)
  assert.match(about('main').text(), /Как подать заявку/)

  const robots = await get('/robots.txt')
  assert.equal(robots.status, 200)
  assert.match(await robots.text(), /^User-agent: \*\nDisallow: \/api\/\n\nSitemap: https:\/\/grantbrain.ru\/sitemap.xml\n$/)
  const sitemap = await get('/sitemap.xml')
  assert.equal(sitemap.status, 200)
  assert.match(sitemap.headers.get('content-type'), /application\/xml/)
  const xml = load(await sitemap.text(), { xml: true })
  const urls = xml('loc').toArray().map((element) => new URL(xml(element).text()))
  assert(urls.every((url) => url.origin === canonical && !url.hash))
  assert.equal(new Set(urls.map((url) => url.href)).size, urls.length)
  assert(urls.some((url) => url.pathname === '/about'))
  assert(urls.some((url) => url.pathname === '/catalog' && url.searchParams.has('region')))
  assert(urls.some((url) => url.pathname === '/catalog' && url.searchParams.has('kind')))

  const api = await get('/api/catalog')
  assert.match(api.headers.get('x-robots-tag'), /noindex/)
  const { items, feeds } = await api.json()
  const programs = new Map(items.map((p) => ['/program/' + p.id, p]))
  // Fetch local paths only, even when the declared canonical host is the production domain.
  for (const url of urls) {
    const path = url.pathname + url.search
    const page = await crawl(path)
    assert.equal(page.response.headers.get('x-robots-tag'), 'index,follow', path)
    assert.equal(page.entity.url, url.href, path)
    if (url.pathname === '/catalog') {
      checkListing(page, programs, path)
      const region = url.searchParams.get('region')
      if (region) {
        assert(page.document('h1').text().includes(region), path)
        for (const item of page.entity.mainEntity.itemListElement) {
          assert(programs.get(new URL(item.url).pathname).regions.includes(region), path)
        }
      }
    }
  }
  const { document: catalog } = await crawl('/catalog')
  assert.equal(catalog('link[rel=canonical]').attr('href'), canonical + '/catalog')
  const cards = catalog('main article a[href^="/program/"]').toArray().map((element) => catalog(element).attr('href'))
  assert.equal(cards.length, 18)
  const pageTwo = await crawl('/catalog?page=2')
  checkListing(pageTwo, programs, '/catalog?page=2')
  const { document: second } = pageTwo
  assert.equal(second('link[rel=canonical]').attr('href'), canonical + '/catalog?page=2')
  assert(!cards.includes(second('main article a[href^="/program/"]').first().attr('href')))
  const { document: tracked } = await crawl('/catalog?kind=0&utm_source=test')
  assert.equal(tracked('link[rel=canonical]').attr('href'), canonical + '/catalog?kind=0')
  const { response: search } = await crawl('/catalog?q=грант')
  assert.equal(search.headers.get('x-robots-tag'), 'noindex,follow')
  for (const path of ['/catalog?saved=1', '/catalog?q=zzzzznoresultszzzzz']) {
    const { document, response } = await crawl(path)
    assert.equal(response.headers.get('x-robots-tag'), 'noindex,follow', path)
    assert.equal(document('main article a[href^="/program/"]').length, 0, path)
  }
  const query = '"><h2 data-query-marker>Проверка</h2>'
  const { document: escaped } = await crawl('/catalog?' + new URLSearchParams({ q: query }))
  assert.equal(escaped('[data-query-marker]').length, 0)
  assert.equal(escaped('main input[type=search]').attr('value'), query)
  for (const path of ['/catalog?page=99999', '/program/program-does-not-exist', '/account']) {
    const { response } = await crawl(path, 404)
    assert.match(response.headers.get('x-robots-tag'), /noindex/)
  }
  const redirect = await get('/catalog/?kind=0', { redirect: 'manual' })
  assert.equal(redirect.status, 308)
  assert.equal(redirect.headers.get('location'), '/catalog?kind=0')

  const secondaryFeeds = new Set(feeds.filter((feed) => feed.secondary).map((feed) => feed.id))
  const indexed = items.find((p) => p.details && urls.some((url) => url.pathname === '/program/' + p.id))
  const fromIndex = items.find((p) => secondaryFeeds.has(p.source) && !p.details)
  assert(indexed && fromIndex, 'The real registry must contain official details and index-only records')
  const { document: official, entity: record } = await crawl('/program/' + indexed.id)
  assert.equal(official('main h1').text(), indexed.title)
  const sources = official('main a').toArray().map((element) => official(element).attr('href'))
  assert(Array.isArray(record.citation))
  assert(record.citation.includes(indexed.details.url) || record.citation.includes(indexed.official?.url))
  for (const citation of record.citation) {
    assert.match(citation, /^https?:\/\//)
    assert(sources.includes(citation), 'Every citation should have a visible source link')
  }
  assert.equal(official('link[rel=canonical]').attr('href'), canonical + '/program/' + indexed.id)
  const { response: indexOnly, document: thin } = await crawl('/program/' + fromIndex.id)
  assert.equal(indexOnly.headers.get('x-robots-tag'), 'noindex,follow')
  assert.equal(thin('main h1').text(), fromIndex.title)
  assert(!urls.some((url) => url.pathname === '/program/' + fromIndex.id))
})

test('Preview has no public canonicals or sitemap declaration', async (t) => {
  const app = await fixture({ publicOrigin: '' })
  t.after(() => app.close())
  const home = await fetch(app.origin)
  assert.equal(home.headers.get('x-robots-tag'), 'noindex,follow')
  const { document } = inspect(await home.text(), home.headers.get('x-robots-tag'), '/')
  assert.equal(document('link[rel=canonical]').length, 0)
  const robots = await fetch(app.origin + '/robots.txt')
  assert.doesNotMatch(await robots.text(), /Sitemap:/)
})
