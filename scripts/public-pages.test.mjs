import assert from 'node:assert/strict'
import { test } from 'node:test'
import { load } from 'cheerio'
import { fixture } from './fixture.mjs'

test('Public SEO pages serve actual HTML, crawl controls and a canonical sitemap', async (t) => {
  const canonical = 'https://grantbrain.ru'
  const app = await fixture({ publicOrigin: canonical })
  t.after(() => app.close())
  const get = (path, options) => fetch(app.origin + path, options)
  const crawl = async (path, status = 200, options) => {
    const response = await get(path, options)
    assert.equal(response.status, status, path)
    assert.match(response.headers.get('content-type'), /^text\/html/, path)
    const document = load(await response.text())
    return { response, document }
  }
  const { document: home } = await crawl('/')
  assert.equal(home('main h1').text(), 'Финансирование для бизнеса')
  assert.equal(home('link[rel=canonical]').attr('href'), canonical + '/')
  assert(home('meta[name=description]').attr('content'))
  assert.equal(JSON.parse(home('script[type="application/ld+json"]').text())['@graph'][0]['@type'], 'WebSite')
  const { document: botHome } = await crawl('/', 200, { headers: { 'User-Agent': 'OAI-SearchBot' } })
  assert.equal(botHome('main').text(), home('main').text())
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

  const { document: catalog } = await crawl('/catalog')
  assert.equal(catalog('link[rel=canonical]').attr('href'), canonical + '/catalog')
  const cards = catalog('main article a[href^="/program/"]').toArray().map((element) => catalog(element).attr('href'))
  assert.equal(cards.length, 18)
  const { document: second } = await crawl('/catalog?page=2')
  assert.equal(second('link[rel=canonical]').attr('href'), canonical + '/catalog?page=2')
  assert(!cards.includes(second('main article a[href^="/program/"]').first().attr('href')))
  const { document: tracked } = await crawl('/catalog?kind=0&utm_source=test')
  assert.equal(tracked('link[rel=canonical]').attr('href'), canonical + '/catalog?kind=0')
  const { response: search } = await crawl('/catalog?q=грант')
  assert.equal(search.headers.get('x-robots-tag'), 'noindex,follow')
  for (const path of ['/catalog?page=99999', '/program/program-does-not-exist', '/account']) {
    const { response } = await crawl(path, 404)
    assert.match(response.headers.get('x-robots-tag'), /noindex/)
  }
  const redirect = await get('/catalog/?kind=0', { redirect: 'manual' })
  assert.equal(redirect.status, 308)
  assert.equal(redirect.headers.get('location'), '/catalog?kind=0')

  const api = await get('/api/catalog')
  assert.match(api.headers.get('x-robots-tag'), /noindex/)
  const { items, feeds } = await api.json()
  const secondaryFeeds = new Set(feeds.filter((feed) => feed.secondary).map((feed) => feed.id))
  const indexed = items.find((p) => p.details && urls.some((url) => url.pathname === '/program/' + p.id))
  const fromIndex = items.find((p) => secondaryFeeds.has(p.source) && !p.details)
  assert(indexed && fromIndex, 'The real registry must contain official details and index-only records')
  const { document: official } = await crawl('/program/' + indexed.id)
  assert.equal(official('main h1').text(), indexed.title)
  assert(official('main a').toArray().some((element) => official(element).attr('href') === indexed.details.url ||
    official(element).attr('href') === indexed.official?.url))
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
  assert.doesNotMatch(await home.text(), /rel="canonical"/)
  const robots = await fetch(app.origin + '/robots.txt')
  assert.doesNotMatch(await robots.text(), /Sitemap:/)
})
