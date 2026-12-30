import assert from 'node:assert/strict'
import { test } from 'node:test'
import { load } from 'cheerio'
import { fixture } from './fixture.mjs'
import application from '../src/journal/application.json' with { type: 'json' }
import industry from '../src/journal/industry.json' with { type: 'json' }
import startup from '../src/journal/startup.json' with { type: 'json' }

const canonical = 'https://grantbrain.ru'
const published = new Map([...application, ...industry, ...startup].map(post => ['/journal/' + post.slug, post.published]))

// Inspect the initial HTTP document, before React or any API requests run.
function inspect(html, robots, path) {
  const $ = load(html)
  assert.equal($('main').length, 1, path)
  assert.equal($('a[href]').toArray().filter(node =>
    /^\/?(?:#\/|\/)(?:about|sources|applications|apply)(?:[/?#]|$)/.test($(node).attr('href'))).length, 0, path)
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

function checkJournalIndex({ document: $, entity }) {
  const expected = [...published.keys()]
  assert(expected.length >= 18)
  assert.equal(entity['@type'], 'CollectionPage')
  assert.equal(entity.url, canonical + '/journal')
  const list = entity.mainEntity
  assert.equal(list['@type'], 'ItemList')
  assert.equal(list.numberOfItems, expected.length)
  assert.equal(list.itemListElement.length, expected.length)
  assert.equal($('.journal-front a[data-story]').length, 3)
  assert.equal($('.journal-grid a[data-story]').length, expected.length - 3)
  const stories = new Map()
  $('main a[data-story]').each((i, node) => {
    const link = $(node)
    const path = link.attr('href')
    assert.match(path, /^\/journal\/[a-z0-9-]+$/)
    const title = link.find('h2,.journal-title').text().trim()
    const image = link.find('.journal-art img')
    assert(image.attr('alt')?.trim(), path)
    const cover = image.attr('src')
    assert.match(cover, /^\/assets\/[\w.-]+\.webp$/, path)
    const entry = list.itemListElement[i]
    assert.equal(entry['@type'], 'ListItem', path)
    assert.equal(entry.position, i + 1, path)
    assert.equal(entry.name, title, path)
    assert.equal(entry.url, canonical + path, path)
    stories.set(path, { title, cover })
  })
  assert.deepEqual([...stories.keys()].sort(), expected.sort())
  for (const field of ['title', 'cover']) {
    assert.equal(new Set([...stories.values()].map(row => row[field])).size, stories.size, field)
  }
  return stories
}

async function checkStory({ document: $, entity }, path, story, get, seen) {
  assert.equal(entity['@type'], 'BlogPosting', path)
  assert.equal(entity.headline, story.title, path)
  assert.equal(entity.isPartOf.url, canonical + '/journal', path)
  assert.equal(entity.image, canonical + story.cover, path)
  assert.equal($('main h1').text().trim(), story.title, path)
  assert.equal(entity.datePublished, $('.story-hero time').attr('datetime'), path)
  assert.equal(entity.datePublished, published.get(path), path)
  assert.equal(entity.datePublished, $('head meta[property="article:published_time"]').attr('content'), path)
  assert.equal(entity.articleSection, $('.story-hero .journal-byline span').first().text(), path)
  assert(Number.isFinite(Date.parse(entity.datePublished)), path)
  const title = $('head title').text()
  const description = $('head meta[name=description]').attr('content')
  assert(title.includes(story.title), path)
  assert.equal(entity.description, description, path)
  assert(!seen.descriptions.has(description), 'Repeated description at ' + path)
  seen.descriptions.add(description)
  const og = key => $('head meta[property="og:' + key + '"]').attr('content')
  assert.equal(og('title'), title, path)
  assert.equal(og('description'), description, path)
  assert.equal(og('url'), canonical + path, path)
  assert.equal(og('type'), 'article', path)
  assert.equal(og('image'), canonical + story.cover, path)
  assert.equal(og('image:alt'), $('.story-hero .journal-art img').attr('alt'), path)
  assert.equal($('.story-hero .journal-art img').attr('src'), story.cover, path)
  const cover = await get(story.cover)
  assert.equal(cover.status, 200, path)
  assert.equal(cover.headers.get('content-type'), 'image/webp', path)
  const bytes = Buffer.from(await cover.arrayBuffer())
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF', path)
  assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', path)

  // Count prose only, excluding the title, summary, checklists, sources and navigation.
  const paragraphs = $('.story-copy section[id^="part-"] > p').toArray()
    .map(node => $(node).text().replace(/\s+/gu, ' ').trim())
  assert(paragraphs.join('').replace(/\s/gu, '').length >= 2000, 'Short article at ' + path)
  for (const paragraph of paragraphs) {
    assert(!seen.paragraphs.has(paragraph), 'Repeated paragraph at ' + path)
    seen.paragraphs.add(paragraph)
  }
  const sources = $('.story-links a').toArray().map(node => $(node).attr('href'))
  assert(sources.length >= 2 && sources.every(href => /^https:\/\//.test(href)), path)
  assert.deepEqual(entity.citation, sources, path)
  assert.equal($('.story-action[href^="/catalog"]').length, 1, path)
  assert.equal($('.story-copy figure figcaption').length, 1, path)
  assert.equal($('.story-checks input[type=checkbox]').length, 3, path)
  if (path === '/journal/podbor-po-inn') assert.equal($('.story-copy a[href="/podbor"]').length, 1)
  if (path === '/journal/pobediteli-studencheskogo-startapa') {
    const grants = $('.story-awards dd').toArray().map(node => Number($(node).text()))
    assert.equal(grants.length, 7)
    assert.equal(grants.reduce((sum, count) => sum + count, 0), 2250)
  }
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
  assert.doesNotMatch(homeHTML, /мои заявки|черновик/iu)
  assert.equal(home('main h1').text(), 'Поддержка для бизнеса')
  assert.equal(home('main h1 em').text(), 'для бизнеса')
  assert.equal(home('.welcome-lead > p').text(), 'Найдите гранты, субсидии, льготные займы и акселераторы под вашу задачу.')
  assert.equal(home('.welcome-hero form.inn-form').length, 1)
  assert.equal(home('.welcome-hero [name=q], .welcome-hero [name=region]').length, 0)
  assert(home('.welcome-hero a[href="/catalog"]').length)
  assert.equal(home('link[rel=canonical]').attr('href'), canonical + '/')
  assert(home('meta[name=description]').attr('content'))
  assert.equal(website['@type'], 'WebSite')
  for (const agent of ['Googlebot', 'YandexBot', 'OAI-SearchBot', 'GPTBot']) {
    const bot = await crawl('/', 200, { headers: { 'User-Agent': agent } })
    assert(bot.html === homeHTML, 'Different HTML for ' + agent)
  }
  assert.equal(home('.main-nav a[href="/journal"]').length, 1)
  assert.equal(home('.main-nav a[href="/podbor"]').length, 1)
  const picker = await crawl('/podbor')
  assert.equal(picker.entity['@type'], 'WebPage')
  for (const $ of [home, picker.document]) {
    assert.equal($('.inn-form input#business-inn[inputmode=numeric][disabled]').length, 1)
    assert.equal($('.inn-form button[type=submit][disabled]').length, 1)
    assert.equal($('.inn-form input[name]').length, 0)
    assert.equal($('.inn-form').attr('autocomplete'), 'off')
  }
  for (const oldPath of ['/about', '/sources', '/about/', '/sources/']) {
    for (const query of ['', '?utm_source=archive&ref=42']) {
      const moved = await get(oldPath + query, { redirect: 'manual' })
      assert.equal(moved.status, 301, oldPath)
      assert.equal(moved.headers.get('location'), '/journal' + query, oldPath)
    }
  }
  const stories = checkJournalIndex(await crawl('/journal?utm_source=archive'))
  const seen = { paragraphs: new Set(), descriptions: new Set() }

  const robots = await get('/robots.txt')
  assert.equal(robots.status, 200)
  assert.match(await robots.text(), /^User-agent: \*\nAllow: \/\nDisallow: \/api\/\nDisallow: \/admin\n\nSitemap: https:\/\/grantbrain.ru\/sitemap.xml\n$/)
  const feed = await get('/feed.xml')
  assert.equal(feed.status, 200)
  assert.match(feed.headers.get('content-type'), /application\/rss\+xml/)
  assert.match(await feed.text(), /<item><link>https:\/\/grantbrain.ru\/<\/link><\/item>/)
  const sitemap = await get('/sitemap.xml')
  assert.equal(sitemap.status, 200)
  assert.match(sitemap.headers.get('content-type'), /application\/xml/)
  const xml = load(await sitemap.text(), { xml: true })
  const urls = xml('loc').toArray().map((element) => new URL(xml(element).text()))
  assert(urls.every((url) => url.origin === canonical && !url.hash))
  assert.equal(new Set(urls.map((url) => url.href)).size, urls.length)
  assert(!urls.some(url => /^\/(about|sources)\/?$/.test(url.pathname)))
  assert.deepEqual(new Set(urls.filter(url => url.pathname.startsWith('/journal')).map(url => url.href)),
    new Set(['/journal', ...stories.keys()].map(path => canonical + path)))
  xml('url').each((_, node) => {
    const path = new URL(xml(node).find('loc').text()).pathname
    if (published.has(path)) assert.equal(xml(node).find('lastmod').text(), new Date(published.get(path)).toISOString(), path)
  })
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
    if (stories.has(path)) await checkStory(page, path, stories.get(path), get, seen)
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
  for (const path of ['/catalog?page=99999', '/program/program-does-not-exist', '/journal/missing-article', '/account']) {
    const { response } = await crawl(path, 404)
    assert.match(response.headers.get('x-robots-tag'), /noindex/)
  }
  const { document: admin } = await crawl('/admin')
  assert.equal(admin('main h1').text(), 'Вход в админку')
  assert.equal(admin('form[data-action="/login"] input[name=email]').length, 1)
  assert.equal(admin('form[data-action="/login"] input[name=password]').length, 1)
  const redirect = await get('/catalog/?kind=0', { redirect: 'manual' })
  assert.equal(redirect.status, 308)
  assert.equal(redirect.headers.get('location'), '/catalog?kind=0')
  const adminSlash = await get('/admin/', { redirect: 'manual' })
  assert.equal(adminSlash.status, 308)
  assert.equal(adminSlash.headers.get('location'), '/admin')

  const secondaryFeeds = new Set(feeds.filter((feed) => feed.secondary).map((feed) => feed.id))
  const indexed = items.find((p) => p.details && urls.some((url) => url.pathname === '/program/' + p.id))
  // The enriched index can have no remaining thin cards. An archived or
  // closed entry still needs a public page with noindex and no sitemap entry.
  const fromIndex = items.find((p) => secondaryFeeds.has(p.source) && !p.details)
    ?? items.find((p) => secondaryFeeds.has(p.source) && ['archived','closed'].includes(p.status))
  assert(indexed && fromIndex, 'Нужны доступная и исключённая из индекса программы')
  const { document: official, entity: record } = await crawl('/program/' + indexed.id)
  assert.equal(official('main h1').text(), indexed.title)
  assert.equal(official('.program-deadline a.primary').attr('href'), indexed.details.url)
  assert.doesNotMatch(official('.program-deadline').text(), /черновик|заявка хранится/iu)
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
  if (fromIndex.details?.overview)
    assert(thin('.program-conditions').text().includes(fromIndex.details.overview))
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
