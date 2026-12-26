import { load } from 'cheerio'
import robotsParser from 'robots-parser'
import {
  categoryNames, indexableProgram, journalEntries, listedStatuses, pageSize, prepareCatalog, programTypes,
} from '../dist/server/server-render.js'
import { publicPages } from './public-pages.mjs'

const definitions = [
  ['http', 'seo', 'Ответ сервера', 'Проверьте маршрут, запись в реестре и формирование HTML. Страница должна возвращать код 200.'],
  ['headings', 'seo', 'Заголовки H1, H2 и H3', 'Оставьте в основном тексте по одному непустому заголовку каждого уровня в порядке H1, H2, H3.'],
  ['title', 'seo', 'Заголовок страницы', 'Укажите один непустой title в head.'],
  ['description', 'seo', 'Описание страницы', 'Укажите одно непустое метаописание description в head.'],
  ['duplicateTitle', 'seo', 'Уникальность заголовков', 'Различайте страницы по названию программы, региону или номеру страницы. Проверьте обрезку длинных названий.'],
  ['duplicateDescription', 'seo', 'Уникальность описаний', 'Добавьте в описание отличительные условия программы или данные конкретной подборки.'],
  ['canonical', 'seo', 'Канонический адрес', 'Укажите единственный абсолютный canonical с доменом сайта и адресом текущей страницы.'],
  ['robots', 'seo', 'Правила индексации', 'Сверьте robots.txt, заголовок X-Robots-Tag и метатег robots с правилами публикации каталога.'],
  ['sitemap', 'seo', 'Состав карты сайта', 'Сверьте карту с правилами публикации. В неё входят открытые карточки, основные страницы и первые страницы разделов.'],
  ['jsonld', 'geo', 'Разметка JSON-LD', 'Проверьте JSON-LD в body, тип страницы, название, описание и адрес в графе Schema.org.'],
  ['itemList', 'geo', 'Списки программ', 'Сверьте число программ, порядок, названия и ссылки ItemList с опубликованными карточками подборки.'],
  ['citation', 'geo', 'Ссылки на первоисточники', 'Сверьте citation с видимыми ссылками в карточке. Укажите официальный источник программы.'],
  ['editorial', 'geo', 'Статьи журнала', 'Проверьте объём статьи, обложку и соответствие ссылок на документы в тексте и JSON-LD.'],
  ['freshness', 'geo', 'Проверка за последние 7 дней', 'Проверьте страницу организатора и дату последней проверки первоисточника в карточке.', 'warning'],
]

const agents = ['Googlebot', 'YandexBot', 'OAI-SearchBot']
const week = 7 * 86400000
const plain = value => String(value ?? '').replace(/\s+/gu, ' ').trim()

// Enumerate independently of the sitemap. This includes noindex records, empty
// regions and all paginated views, even when a navigation link is missing.
function inventory({ programs, regions }) {
  const targets = [
    { path: '/', kind: 'info', publish: true },
    { path: '/podbor', kind: 'info', publish: true },
    { path: '/journal', kind: 'info', publish: true },
    ...journalEntries.map(({ path }) => ({ path, kind: 'article', publish: true })),
  ]
  const totals = new Map([['/catalog', 0]])
  const regionPath = region => '/catalog?' + new URLSearchParams({ region })
  categoryNames.forEach((_, i) => totals.set('/catalog?kind=' + i, 0))
  totals.set(regionPath('Вся Россия'), 0)
  regions.forEach(region => totals.set(regionPath(region.name), 0))
  for (const p of programs) {
    for (const region of p.regions) {
      const path = regionPath(region)
      if (!totals.has(path)) totals.set(path, 0)
    }
    if (!listedStatuses.includes(p.status)) continue
    const kind = programTypes.indexOf(p.type)
    const paths = new Set(['/catalog', ...p.regions.map(regionPath)])
    if (categoryNames[kind]) paths.add('/catalog?kind=' + kind)
    for (const path of paths) totals.set(path, (totals.get(path) ?? 0) + 1)
  }
  for (const [base, total] of totals) {
    const publish = total >= (base === '/catalog' ? 1 : 3)
    const count = Math.ceil(total / pageSize) || 1
    for (let page = 1; page <= count; page++) {
      const path = page === 1 ? base : base + (base.includes('?') ? '&' : '?') + 'page=' + page
      targets.push({ path, kind: 'catalog', publish, total, offset: (page - 1) * pageSize })
    }
  }
  for (const program of programs) {
    targets.push({ path: '/program/' + program.id, kind: 'program', publish: indexableProgram(program), program })
  }
  return targets
}

function siteControls(serve, targets, origin, base) {
  const robots = serve('/robots.txt', new URLSearchParams(), base)
  const rules = robotsParser(base + '/robots.txt', robots.body)
  const allowed = path => agents.every(agent => rules.isAllowed(base + path, agent))
  const robotsOk = robots.code === 200 && allowed('/') && allowed('/catalog') &&
    agents.every(agent => rules.isDisallowed(base + '/api/session', agent)) &&
    (origin ? rules.getSitemaps().includes(base + '/sitemap.xml') : !rules.getSitemaps().length)
  const sitemap = serve('/sitemap.xml', new URLSearchParams(), base)
  const xml = load(sitemap.body, { xml: true })
  const urls = xml('urlset > url > loc').toArray().map(node => xml(node).text())
  const locations = new Set(urls)
  const expected = new Set(targets.filter(t => t.publish && !t.offset).map(t => base + t.path))
  const sitemapOk = sitemap.code === 200 && locations.size === urls.length &&
    locations.size === expected.size && urls.every(url => expected.has(url))
  const site = [
    { label: 'Публичный домен', ok: Boolean(origin), detail: origin
      ? 'Приложение формирует страницы для публичного домена.'
      : 'Включён предпросмотр. Задайте PUBLIC_ORIGIN на публичном сервере, чтобы разрешить индексацию.' },
    { label: 'robots.txt', ok: robotsOk, detail: robotsOk
      ? 'Правила разрешают Googlebot, YandexBot и OAI-SearchBot обходить главную и каталог. Обход API запрещён.'
      : 'Проверьте доступ роботов к главной, каталогу и API, а также объявление карты сайта.' },
    { label: 'sitemap.xml', ok: sitemapOk, detail: !sitemapOk
      ? 'Сверьте адреса в карте с открытыми разделами и карточками, исключите дубли.'
      : origin ? 'Состав карты соответствует правилам публикации.'
        : 'Карта формируется локально и не объявлена в robots.txt.' },
  ]
  return { site, locations, allowed }
}

// Only static HTML is examined. CSS and client interactions are not evaluated.
function visible($, node) {
  return !!plain($(node).text()) && !$(node).closest('[hidden],[aria-hidden=true],template,noscript,dialog:not([open])').length &&
    ![node, ...$(node).parents().toArray()].some(n => /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test($(n).attr('style') ?? ''))
}

function headingOrder($, nodes) {
  return $('body main').length === 1 && nodes.length === 3 && nodes.every((node, i) =>
    node.name === 'h' + (i + 1) && $(node).closest('body main').length && visible($, node))
}

function entityFor($, target, url, description) {
  const scripts = $('script[type="application/ld+json"]')
  if (scripts.length !== 1 || !scripts.closest('body').length) return null
  let data
  try {
    data = JSON.parse(scripts.text())
  } catch {
    return null
  }
  const type = target.kind === 'program' || target.path === '/podbor' ? 'WebPage' : target.kind === 'catalog' ? 'CollectionPage'
    : target.path === '/' ? 'WebSite' : target.kind === 'article' ? 'BlogPosting' : 'CollectionPage'
  const entity = Array.isArray(data?.['@graph']) && data['@graph'].find(item => item?.['@type'] === type)
  const expectedName = type === 'WebSite' ? 'Grantbrain'
    : ['program', 'article'].includes(target.kind) ? $('main h1').text() : $('head title').first().text()
  return data?.['@context'] === 'https://schema.org' && entity && entity.url === url &&
    plain(entity.name) && plain(entity.name) === plain(expectedName) &&
    description && plain(entity.description) === description ? entity : null
}

function matchingList($, entity, { total, offset }, origin) {
  const list = entity?.mainEntity
  const entries = list?.itemListElement
  const links = $('main .catalog-row a[href^="/program/"]').toArray()
  return list?.['@type'] === 'ItemList' && list.numberOfItems === total && Array.isArray(entries) &&
    entries.length === links.length && entries.length === Math.min(total - offset, pageSize) &&
    links.every((link, i) => entries[i]?.['@type'] === 'ListItem' && entries[i].position === offset + i + 1 &&
      entries[i].url === origin + $(link).attr('href') && plain(entries[i].name) === plain($(link).text()) &&
      visible($, link))
}

function programFacts($, p) {
  const links = new Set($('main a[href]').toArray().filter(node => visible($, node)).map(node => $(node).attr('href')))
  const official = [p.details?.url, p.official?.url, !p.secondary && p.url].filter(url => url && links.has(url))
  const facts = []
  if (official.length) facts.push('source')
  const times = $('main .program-facts time,main .program-source time').toArray()
    .filter(node => visible($, node)).map(node => $(node).attr('datetime'))
  const checked = [
    official.includes(p.details?.url) && p.details?.checked,
    !p.secondary && official.includes(p.url) && p.checked,
  ].filter(value => value && times.includes(value)).map(Date.parse).filter(Number.isFinite)
  if (checked.length) facts.push('date')
  const hasAmount = selector => $(selector).toArray().some(node =>
    $(node).text().includes('₽') && visible($, node))
  if ((p.max > 0 && hasAmount('.program-overview > p')) ||
    (p.details?.stages.some(stage => stage.amount > 0) && hasAmount('.program-facts dd'))) facts.push('amount')
  const deadline = p.deadlineAt || p.deadline
  if (deadline && Number.isFinite(Date.parse(deadline)) && $('.program-deadline time').toArray().some(node =>
    $(node).attr('datetime') === deadline && visible($, node))) facts.push('deadline')
  const text = plain($('.program-facts p').toArray().filter(node => visible($, node))
    .map(node => $(node).text()).join(' '))
  if (plain(p.details?.eligibility) && text.includes(plain(p.details.eligibility))) facts.push('eligibility')
  const documents = plain(p.details?.documents)
  if ((documents && text.includes(documents)) || p.details?.links.some(({ label, url }) => links.has(url) &&
    (/\.(pdf|docx?|xlsx?|rtf|odt|zip)(?:[?#]|$)/i.test(url) || /документ|шаблон заявки|регламент|положение о |порядок предоставления/iu.test(label)))) {
    facts.push('documents')
  }
  const citations = new Set([...official, ...(p.details?.links ?? []).map(link => link.url).filter(url => links.has(url))])
  return { facts, checked: Math.max(...checked), official, citations }
}

function noteDuplicate(groups, text, page) {
  if (!text) return
  const key = text.toLowerCase()
  if (!groups.has(key)) groups.set(key, [])
  groups.get(key).push(page)
}

function exclusion(target, page, origin) {
  if (page.issues.includes('http') || page.issues.includes('robots')) return 'technical'
  if (!origin) return 'preview'
  if (target.kind === 'catalog') return 'small'
  if (target.program && !listedStatuses.includes(target.program.status)) return 'inactive'
  return 'details'
}

// Worker entry point. The only input is a frozen-in-time public catalog snapshot.
// No outbound traffic, user-specific routes, or search parameter logs are involved.
export function auditSite({ snapshot, template, origin, onProgress = () => {} }) {
  const now = Date.now()
  const serve = publicPages({ template, origin, catalogSnapshot: snapshot })
  const targets = inventory(prepareCatalog(snapshot))
  const base = origin || 'http://127.0.0.1'
  const { site, locations, allowed } = siteControls(serve, targets, origin, base)
  const checks = definitions.map(([id, group, label, advice, severity = 'error']) =>
    ({ id, group, label, advice, severity, tested: 0, failed: 0 }))
  const byId = new Map(checks.map(check => [check.id, check]))
  const pages = []
  const titles = new Map()
  const descriptions = new Map()

  function test(page, id, pass) {
    const check = byId.get(id)
    check.tested++
    if (!pass) {
      check.failed++
      page.issues.push(id)
    }
  }

  function inspect(target, page, response) {
    const $ = load(response.body)
    const title = $('head title')
    const description = $('head meta[name=description]')
    const text = plain(description.first().attr('content'))
    const url = base + page.path
    const canonical = $('head link[rel=canonical]')
    const address = canonical.first().attr('href')
    const nodes = $('h1,h2,h3').toArray()
    page.headings = ['h1', 'h2', 'h3'].map(name => nodes.filter(node => node.name === name).length)
    page.description = text
    if (origin && address && URL.canParse(address)) {
      const parsed = new URL(address)
      if (parsed.origin === origin && !parsed.username && !parsed.password && !parsed.hash &&
        [...parsed.searchParams.keys()].every(key => ['kind', 'region', 'page'].includes(key))) page.canonical = address
    }
    const robots = $('head meta[name=robots]')
    const directive = robots.first().attr('content')
    const expected = origin && target.publish ? 'index,follow' : 'noindex,follow'
    const crawl = allowed(page.path)
    page.title = plain(title.first().text()) || plain($('main h1').first().text()) || page.path
    page.indexable = Boolean(origin && crawl && robots.length === 1 &&
      directive === 'index,follow' && response.robots === directive)
    test(page, 'robots', robots.length === 1 && directive === expected && response.robots === expected &&
      (expected === 'noindex,follow' || crawl))
    test(page, 'sitemap', page.inSitemap === (target.publish && !target.offset))
    test(page, 'headings', headingOrder($, nodes))
    test(page, 'title', title.length === 1 && plain(title.text()))
    test(page, 'description', description.length === 1 && text)

    let entity
    if (page.indexable) {
      noteDuplicate(titles, plain(title.first().text()), page)
      noteDuplicate(descriptions, text, page)
      test(page, 'canonical', canonical.length === 1 && address === url)
      entity = entityFor($, target, url, text)
      test(page, 'jsonld', entity)
      if (target.kind === 'catalog') test(page, 'itemList', matchingList($, entity, target, origin))
      if (target.kind === 'article') {
        const links = $('.story-links a').toArray().map(link => $(link).attr('href'))
        const size = $('.story-copy section p').text().replace(/\s/gu, '').length
        test(page, 'editorial', size >= 2000 && entity?.headline === $('main h1').text() &&
          entity.image === origin + $('.story-hero img.journal-cover').attr('src') &&
          links.length >= 2 && Array.isArray(entity.citation) && entity.citation.length === links.length &&
          links.every(href => entity.citation.includes(href)))
      }
    }

    if (target.program) {
      const { facts, official, citations, checked } = programFacts($, target.program)
      page.facts = facts
      if (page.indexable) {
        const cited = entity?.citation
        test(page, 'citation', Array.isArray(cited) && cited.some(url => official.includes(url)) &&
          cited.every(url => citations.has(url)))
        test(page, 'freshness', checked <= now && checked >= now - week)
      }
    }
  }

  onProgress(0, targets.length)
  for (const target of targets) {
    const { path, kind } = target
    const page = {
      path, kind, title: path, description: '', headings: [0, 0, 0],
      indexable: false, inSitemap: locations.has(base + path), issues: [],
    }
    if (target.program) page.facts = []
    const url = new URL(path, base)
    let response
    try {
      response = serve(url.pathname, url.searchParams, base)
    } catch {
      // A single failing route must not discard the rest of the report.
      response = null
    }
    const ok = response?.code === 200 && response.type.startsWith('text/html')
    test(page, 'http', ok)
    if (ok) inspect(target, page, response)
    if (!page.indexable) page.excluded = exclusion(target, page, origin)
    pages.push(page)
    if (pages.length % 20 === 0 || pages.length === targets.length) onProgress(pages.length, targets.length)
  }
  for (const [id, groups] of [['duplicateTitle', titles], ['duplicateDescription', descriptions]]) {
    for (const group of groups.values()) {
      for (const page of group) test(page, id, group.length === 1)
    }
  }
  return { pages, checks, site }
}
