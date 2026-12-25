import welcome from '../src/home-content.json' with { type: 'json' }
import { snapshot } from './registry.mjs'

const pageSize = 18
const kinds = ['Грант', 'Субсидия', 'Займ', 'Акселератор', 'Поддержка']
const kindNames = ['Гранты', 'Субсидии', 'Займы и кредиты', 'Акселераторы', 'Другие меры']
const states = {
  open: 'Идёт приём',
  upcoming: 'Набор объявлен',
  unknown: 'Уточните приём',
  closed: 'Приём завершён',
  stale: 'Данные устарели',
  archived: 'В архиве',
}
const stateOrder = Object.keys(states)
const defaultStatuses = new Set(['open', 'upcoming', 'unknown'])
const tracking = /^(utm_[a-z_]+|yclid|gclid|gbraid|wbraid|fbclid|ysclid)$/
const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow',
})
const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', maximumFractionDigits: 0,
})
const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => escapes[char])
const plain = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()
const shorten = (value, size = 160) => {
  const str = plain(value)
  return str.length > size ? str.slice(0, size - 1).replace(/\s+\S*$/, '') + '…' : str
}
const validDate = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))
const time = (value) => validDate(value)
  ? `<time datetime="${escape(value)}">${escape(dateFormat.format(new Date(value)))}</time>` : ''
const programPath = (p) => '/program/' + encodeURIComponent(p.id)
const regionLabel = (p) => p.region || p.regions.join(', ') || 'Регион не указан'
const link = (url, label) => `<a href="${escape(url)}">${escape(label)}</a>`
const list = (items) => items.length ? `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>` : ''
const fact = (label, value) => value ? `<div><dt>${escape(label)}</dt><dd>${value}</dd></div>` : ''
const paragraph = (value) => value ? `<p>${escape(value)}</p>` : ''
const section = (label, value) => value ? `<section><h2>${escape(label)}</h2>${value}</section>` : ''

function httpUrl(value) {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}
export function configuredOrigin(value) {
  if (!value) return null
  const url = httpUrl(value)
  if (url?.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash)
    throw new Error('PUBLIC_ORIGIN must be an HTTPS origin without a path, query or fragment.')
  return url.origin
}
function sourceLink(url, label) {
  const safe = httpUrl(url)
  return safe ? link(safe.href, label) : ''
}

function catalogPath(params) {
  const query = params.toString()
  return query ? '/catalog?' + query : '/catalog'
}
function landingPath(key, value) {
  return catalogPath(new URLSearchParams({ [key]: value }))
}
function withPage(query, page) {
  const params = new URLSearchParams(query)
  params.delete('page')
  if (page > 1) params.set('page', page)
  return catalogPath(params)
}
function indexableProgram(p) {
  if (!defaultStatuses.has(p.status)) return false
  const details = p.details
  if (details && httpUrl(details.url) &&
    (details.overview || details.eligibility || details.terms || details.uses || details.documents ||
      details.stages?.length || details.links?.some((entry) => httpUrl(entry.url) && entry.url !== details.url))) return true
  return !p.feed.secondary && httpUrl(p.url) &&
    (Boolean(p.max || p.start || p.deadline) || plain(p.description).length >= 90)
}

function buildCatalog(db) {
  const { items, feeds, regions } = snapshot(db)
  const feedById = new Map(feeds.map((feed) => [feed.id, feed]))
  const programs = items.map((p) => ({ ...p, feed: feedById.get(p.source) }))
  programs.sort(
    (a, b) => stateOrder.indexOf(a.status) - stateOrder.indexOf(b.status) ||
      a.feed.secondary - b.feed.secondary ||
      (a.deadline || 'z').localeCompare(b.deadline || 'z') ||
      Number(Boolean(b.max)) - Number(Boolean(a.max)) || a.title.length - b.title.length,
  )
  const active = programs.filter((p) => defaultStatuses.has(p.status))
  const byRegion = new Map()
  const byKind = new Map()
  for (const p of active) {
    for (const region of new Set(p.regions)) {
      if (!byRegion.has(region)) byRegion.set(region, [])
      byRegion.get(region).push(p)
    }
    const kind = String(kinds.indexOf(p.type))
    if (!byKind.has(kind)) byKind.set(kind, [])
    byKind.get(kind).push(p)
  }
  const regionalNames = [...new Set(['Вся Россия', ...regions.map((r) => r.name), ...byRegion.keys()])]
    .sort((a, b) => a.localeCompare(b, 'ru'))
  return { programs, byId: new Map(programs.map((p) => [p.id, p])), active, byRegion, byKind, regions, regionalNames }
}

function navigation(data) {
  const byKind = kindNames.flatMap((name, i) =>
    data.byKind.get(String(i))?.length ? [link(landingPath('kind', i), name)] : [],
  )
  const byRegion = data.regionalNames.flatMap((name) =>
    data.byRegion.get(name)?.length ? [link(landingPath('region', name), name)] : [],
  )
  return section('Виды поддержки', list(byKind)) +
    (byRegion.length ? `<details><summary>Программы по регионам</summary>${list(byRegion)}</details>` : '')
}

function programList(programs) {
  if (!programs.length) return '<p>Программы с такими параметрами не найдены.</p>'
  return programs.map((p) => `<article><h3>${link(programPath(p), p.title)}</h3>
    <p>${escape([p.type, regionLabel(p), states[p.status], p.max ? 'до ' + rubles.format(p.max) : ''].filter(Boolean).join(' · '))}
    ${p.deadline && validDate(p.deadline) ? ' · до ' + time(p.deadline) : ''}</p>
    ${paragraph(shorten(p.description, 250))}<p>Источник — ${escape(p.feed.name)}</p></article>`).join('')
}

function home(data) {
  const examplePrograms = welcome.exampleUrls.map(url =>
    data.programs.find(p => [p.url, p.details?.url, p.official?.url].includes(url)),
  ).filter(Boolean)
  const mobile = (heading, content) => `<section class="fallback-mobile"><h2>${escape(heading)}</h2>${content}</section>`
  const explain = (rows) => list(rows.map(([title, description]) => `<strong>${escape(title)}</strong> ${escape(description)}`))
  return {
    title: 'Гранты, субсидии и займы для бизнеса в России | Grantbrain',
    description: 'Найдите гранты, субсидии, льготные займы и акселераторы для бизнеса в России. Фильтры по регионам и ссылки на условия и документы организаторов.',
    canonical: '/',
    schema: 'WebSite',
    body: `<h1>Поддержка для бизнеса</h1>
      ${paragraph(welcome.intro)}
      <form role="search" action="/catalog"><label>На что нужна поддержка? <input type="search" name="q"></label>
      <label>Регион <select name="region"><option value="">Все регионы</option>
      ${data.regionalNames.map(name => `<option>${escape(name)}</option>`).join('')}</select></label>
      <button>Найти программы</button></form>
      ${section('Поддержка по задачам', list(welcome.topics.map(([name, description, , query]) =>
        link(landingPath('q', query), name) + paragraph(description))))}
      ${section('Виды поддержки', list(welcome.kinds.map(([name, description], index) =>
        link(landingPath('kind', index), name) + paragraph(description))))}
      ${section('Поддержка в вашем регионе', list(welcome.regions.filter(name => data.regionalNames.includes(name)).map(name =>
        link(landingPath('region', name), name))) + link('/catalog', 'Посмотреть все регионы'))}
      ${examplePrograms.length ? mobile('Примеры программ', programList(examplePrograms)) : ''}
      ${section('От поиска до заявки', explain(welcome.steps) + section('Перед подачей', explain(welcome.checks)))}
      ${mobile('Откуда сведения', explain(welcome.sources) + link('/about', 'Как проверяются данные'))}
      ${mobile('Личный кабинет', link('/#/account', 'Войти в кабинет'))}
      ${section('Частые вопросы', `<dl>${welcome.questions.map(([q,a]) => fact(q,escape(a))).join('')}</dl>`)}
      ${section('Найдите поддержку для своего бизнеса', link('/catalog', 'Открыть каталог'))}`,
  }
}

function words(value) {
  return value.toLowerCase().replaceAll('ё', 'е').match(/[а-яa-z0-9]+/g) ?? []
}
function search(programs, query) {
  const terms = words(query).filter((word) =>
    !/^(я|на|и|или|для|в|из|с|по|у|мне|мой|нужны|нужен|нужна|хочу|деньги|проект|бизнес|финансирование)$/.test(word),
  )
  if (!terms.length) return programs
  return programs.map((p) => {
    const title = words([p.title, p.type, kindNames[kinds.indexOf(p.type)], p.feed.name].join(' '))
    const rest = words([p.description, regionLabel(p), p.max, p.evidence].join(' '))
    const score = terms.reduce((sum, term) => {
      const match = (word) => term.length <= 2 ? word === term : word.startsWith(term.slice(0, 5))
      return sum + (title.some(match) ? 2 : rest.some(match) ? 1 : 0)
    }, 0)
    return { p, score }
  }).filter(({ score }) => score).sort((a, b) => b.score - a.score).map(({ p }) => p)
}

function catalog(data, query) {
  const region = query.get('region') || ''
  const selections = query.getAll('kind')
  const status = query.getAll('state')
  const name = selections.length === 1 ? kindNames[Number(selections[0])] : ''
  const source = query.get('source')
  const saved = query.get('saved') === '1'
  const min = query.get('min')
  const max = query.get('max')
  const rawPage = query.get('page')
  const page = rawPage == null ? 1 : Number(rawPage)
  if ((region && !data.regionalNames.includes(region)) || !Number.isSafeInteger(page) || page < 1 ||
    (rawPage != null && String(page) !== rawPage)) return notFound()
  const params = new URLSearchParams()
  if (region) params.set('region', region)
  if (name && selections[0] === String(Number(selections[0]))) params.set('kind', selections[0])
  const results = saved ? [] : search(data.programs.filter((p) =>
    (!region || p.regions.includes(region)) &&
    (!selections.length || selections.includes(String(kinds.indexOf(p.type)))) &&
    (!source || [p.source, p.details?.source, p.official?.source].includes(source)) &&
    (status.length ? status.includes(String(stateOrder.indexOf(p.status))) : source || defaultStatuses.has(p.status)) &&
    (!min || (p.max !== null && p.max >= Number(min))) &&
    (!max || (p.max !== null && p.max <= Number(max))),
  ), (query.get('q') || '').slice(0, 300))
  const sort = query.get('sort')
  if (sort === '1') results.sort((a, b) => (a.deadline || 'z').localeCompare(b.deadline || 'z'))
  if (sort === '2') results.sort((a, b) => (b.max ?? -1) - (a.max ?? -1))
  if (sort === '3') results.sort((a, b) => (a.max ?? Infinity) - (b.max ?? Infinity))
  const pages = Math.max(1, Math.ceil(results.length / pageSize))
  if (!saved && page > pages) return notFound()
  const simple = [...query.keys()].every((key) => ['region', 'kind', 'page'].includes(key) || tracking.test(key)) &&
    ['page', 'region', 'kind'].every((key) => query.getAll(key).length <= 1) &&
    (!query.has('kind') || params.has('kind')) && (!query.has('region') || params.has('region'))
  const landing = simple && !(region && name)
  const indexable = landing && ((!region && !name) || results.length >= 3)
  const heading = saved ? 'Избранное' : (name ? name + ' для бизнеса' : 'Каталог программ поддержки') +
    (region ? ' — ' + region : '')
  const current = results.slice((page - 1) * pageSize, page * pageSize)
  const previous = page > 1 ? link(withPage(query, page - 1), 'Предыдущая страница') : ''
  const next = page < pages ? link(withPage(query, page + 1), 'Следующая страница') : ''
  return {
    title: heading + (page > 1 ? ' · страница ' + page : '') + ' | Grantbrain',
    description: shorten(heading + '. Сроки приёма, суммы финансирования и ссылки на условия и документы на сайтах организаторов.' +
      (page > 1 ? ' Страница ' + page + '.' : '')),
    canonical: landing ? withPage(params, page) : undefined,
    indexable, schema: 'CollectionPage',
    breadcrumbs: [heading],
    body: `<h1>${escape(heading)}</h1>${saved
      ? `<p>${link('/#/login', 'Войдите, чтобы открыть избранное')}</p>`
      : `<p>Для записей из индекса ГИСП уточняйте приём у организатора. ${link('/about', 'Как проверяются данные')}</p>
      <form role="search" action="/catalog"><label>Поиск программ <input type="search" name="q" value="${escape((query.get('q') || '').slice(0, 300))}"></label> <button>Найти</button></form>
      <section><h2>Программы</h2><p>Найдено ${results.length.toLocaleString('ru-RU')}</p>${programList(current)}</section>
      ${previous || next ? `<nav aria-label="Страницы каталога">${[previous, next].filter(Boolean).join(' · ')}</nav>` : ''}
      ${navigation(data)}`}`,
  }
}

function program(p) {
  const details = p.details
  const official = Boolean(details && httpUrl(details.url))
  const verified = !p.feed.secondary || Boolean(p.official)
  const primary = sourceLink(p.official?.url || (official ? details.url : p.url), verified || official
    ? 'Открыть официальный источник' : 'Открыть карточку в индексе ГИСП')
  const links = []
  const seen = new Set([p.url, details?.url, p.official?.url])
  const index = p.feed.secondary ? sourceLink(p.sourceUrl || p.feed.url, p.feed.name) : ''
  for (const entry of details?.links ?? []) {
    if (seen.has(entry.url)) continue
    seen.add(entry.url)
    const item = sourceLink(entry.url, entry.label || 'Документ программы')
    if (item) links.push(item)
  }
  const stageFunding = details?.stages?.length ? `<dl>${details.stages.map((stage) =>
    fact(stage.name, [stage.amount != null ? 'До ' + escape(rubles.format(stage.amount)) : '',
      escape(stage.description)].filter(Boolean).join(' · ')),
  ).join('')}</dl>` : ''
  const indexSummary = !details?.stages?.length && p.indexSummary
  const indexCaveat = p.feed.secondary && !official
    ? 'Сведения из справочного индекса. Суммы, сроки и условия приёма уточняйте у организатора.'
    : ''
  const quote = [p.title, p.description, p.period, p.indexSummary, details?.overview]
    .some((field) => field && p.evidence && field.includes(p.evidence)) ? '' : p.evidence
  const amount = p.max != null ? 'До ' + rubles.format(p.max)
    : details?.stages?.some((stage) => stage.amount != null) ? 'Суммы различаются по этапам' : 'Сумма не указана'
  const description = shorten([p.title, p.type, regionLabel(p),
    details?.overview || details?.eligibility || p.indexSummary || p.description || states[p.status],
  ].filter(Boolean).join(' · '))
  return {
    title: shorten(p.title, 85) +
      (p.region && !p.title.includes(p.region) ? ' · ' + shorten(p.region, 42) : '') + ' | Grantbrain',
    description,
    canonical: programPath(p),
    schema: 'WebPage',
    indexable: indexableProgram(p),
    modified: validDate(p.updated) ? p.updated : undefined,
    breadcrumbs: ['Каталог программ', p.title],
    body: `<h1>${escape(p.title)}</h1>
      <dl>${fact('Вид поддержки', escape(p.type))}${fact('Регион', escape(regionLabel(p)))}
      ${fact('Финансирование', escape(amount))}${fact('Приём заявок', escape(states[p.status]))}
      ${fact('Начало приёма', time(p.start))}
      ${fact('Срок подачи', time(p.deadlineAt || p.deadline) || escape(p.period || 'Срок не указан'))}
      ${fact('Источник', escape(p.feed.name))}${fact('Дата данных источника', time(p.asOf))}
      ${fact('Последняя проверка источника', time(p.checked))}</dl>
      ${section('О программе', paragraph(details?.overview) +
        (details?.operator ? paragraph('Оператор — ' + details.operator)
          : p.description !== p.title && p.description !== details?.overview ? paragraph(p.description) : ''))}
      ${section('Финансирование по этапам', stageFunding && (validDate(details.asOf)
        ? `<p>Лимиты из публикации от ${time(details.asOf)}. Условия следующего набора уточняйте у фонда.</p>` : '') + stageFunding)}
      ${section('Кто может подать заявку', paragraph(details?.eligibility))}
      ${section('Условия финансирования', paragraph(details?.terms))}
      ${section('На что можно получить поддержку', paragraph(details?.uses))}
      ${section('Какие документы нужны', paragraph(details?.documents))}
      ${section('Что указано в индексе', paragraph(indexSummary || ''))}
      ${quote ? `<blockquote>${escape(quote)}</blockquote>` : ''}
      ${paragraph(indexCaveat)}
      ${section('Подача и условия', list([primary, ...links,
        official && details.url !== p.url ? sourceLink(p.url, p.feed.secondary ? 'Карточка в ГИСП' : 'Карточка программы') : '',
        index,
      ].filter(Boolean)) + (official && validDate(details.checked)
        ? `<p>Официальная страница проверена ${time(details.checked)}.</p>` : ''))}
      <p>Заявку подают организатору программы. ${link('/about', 'Как проверяются данные')}</p>`,
  }
}

const aboutTitle = 'Как работает Grantbrain'
function about(data) {
  const checked = data.regions.filter((r) => r.operatorsChecked > 0).length
  const reachable = data.regions.filter((r) => r.operatorsReachable > 0).length
  const withDetails = data.programs.filter((p) => p.details && p.status !== 'archived').length
  const statusDetails = [
    'Официальный источник подтверждает, что заявки принимаются.',
    'Организатор объявил будущий набор. Проверьте дату начала.',
    'В доступных источниках нет подтверждения, что сейчас можно подать заявку.',
    'Срок подачи истёк или организатор сообщил об окончании приёма.',
    'Запись пропала из источника или давно не обновлялась. Уточните условия у организатора.',
    'Запись отсутствовала в двух полных проверках источника подряд.',
  ]
  return {
    title: aboutTitle + ' — источники и проверка мер поддержки',
    description: 'Как Grantbrain проверяет официальные источники, что значат статусы приёма заявок и где найти актуальные условия грантов и субсидий для бизнеса.',
    canonical: '/about',
    schema: 'AboutPage',
    breadcrumbs: [aboutTitle],
    body: `<h1>${aboutTitle}</h1>
      <p>Grantbrain — каталог мер поддержки бизнеса в России. Здесь можно искать гранты, субсидии, льготные займы и акселераторы по региону и виду поддержки.</p>
      <section><h2>Откуда берутся сведения</h2>
      <h3>Официальные публикации</h3><p>Grantbrain проверяет сайты фондов, ведомств и региональных операторов. Если в публикации найдены сумма, условия, сроки или документы, они появляются в карточке со ссылкой на источник.</p>
      <p>${sourceLink('https://corpmsp.ru/support/organisations/reestroip/', 'Реестр Корпорации МСП')}</p>
      <h3>Справочный индекс</h3><p>«Стыковка» публикует справочный индекс мер из Государственной информационной системы промышленности. Для подтверждения сроков и условий нужна опубликованная карточка ГИСП или информация организатора.</p>
      <p>${sourceLink('https://gisp.gov.ru/nmp/', 'Навигатор мер поддержки ГИСП')}</p>
      <p>Дата проверки в карточке показывает, когда Grantbrain обращался к источнику. Срок подачи и дата публикации указываются отдельно, если известны.</p></section>
      <section><h2>Как читать статус приёма</h2><dl>${stateOrder.map((key, index) => fact(states[key], statusDetails[index])).join('')}</dl></section>
      <section><h2>Какие регионы проверяются</h2><p>В каталоге есть федеральные и региональные программы. Сбор идёт по всем регионам России.</p>
      ${data.regions.length ? `<dl>${fact('Регионов, где проверялись сайты операторов', checked + ' из ' + data.regions.length)}
        ${fact('Регионов, где ответил хотя бы один сайт оператора', String(reachable))}
        ${fact('Карточек с расширенными сведениями из официальных источников', withDetails.toLocaleString('ru-RU'))}</dl>` : ''}</section>
      <section><h2>Как подать заявку на поддержку</h2><ol><li>Выберите меру по региону и виду поддержки и проверьте требования к заявителям.</li>
      <li>Сверьте суммы, сроки, допустимые расходы и список документов в положении об отборе.</li>
      <li>Сохраните черновик в личном кабинете и подайте заявку способом, указанным организатором.</li></ol></section>
      <p>${link('/catalog', 'Открыть каталог')}</p>`,
  }
}

function notFound() {
  return {
    title: 'Страница не найдена | Grantbrain',
    indexable: false,
    status: 404,
    body: `<h1>Страница не найдена</h1><p>${link('/catalog', 'Открыть каталог программ')}</p>`,
  }
}
function render(template, page, origin, socialImage) {
  const { title, description, canonical, modified, schema, breadcrumbs, body } = page
  const url = origin && canonical ? origin + canonical : ''
  const robots = origin && page.indexable !== false && url ? 'index,follow' : 'noindex,follow'
  const tags = [`<title>${escape(title)}</title>`, `<meta name="robots" content="${robots}">`]
  if (description) tags.push(
    `<meta name="description" content="${escape(description)}">`,
    `<meta property="og:title" content="${escape(title)}">`,
    `<meta property="og:description" content="${escape(description)}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Grantbrain">',
    '<meta property="og:locale" content="ru_RU">',
  )
  if (url) tags.push(
    `<link rel="canonical" href="${escape(url)}">`,
    `<meta property="og:url" content="${escape(url)}">`,
  )
  if (url && socialImage) tags.push(`<meta property="og:image" content="${escape(origin + socialImage)}">`)
  if (url && schema && robots === 'index,follow') {
    const graph = [{ '@type': schema, url, name: schema === 'WebSite' ? 'Grantbrain' : title, description, inLanguage: 'ru',
      ...(modified ? { dateModified: modified } : {}),
      ...(schema === 'WebSite' ? {} : {
        isPartOf: { '@type': 'WebSite', name: 'Grantbrain', url: origin + '/' },
      }),
    }]
    if (breadcrumbs?.length) {
      graph.push({ '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Главная', item: origin + '/' },
        ...breadcrumbs.map((name, i) => ({
          '@type': 'ListItem', position: i + 2, name,
          item: i === breadcrumbs.length - 1 ? url : origin + '/catalog',
        })),
      ] })
    }
    const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replaceAll('<', '\\u003c')
    tags.push(`<script type="application/ld+json">${json}</script>`)
  }
  const layout = `<div class="public-fallback"><header><nav aria-label="Навигация">
    <a href="/">Grantbrain</a> · <a href="/catalog">Каталог</a> · <a href="/about">Как работает Grantbrain</a>
    </nav></header><main>${breadcrumbs?.length === 2 ? `<p>${link('/catalog', 'Каталог программ')}</p>` : ''}${body}</main></div>`
  const html = template.replace(/<title>[^<]*<\/title>/, () => tags.join('\n    '))
    .replace('</head>', '  <style>@media(min-width:761px){.fallback-mobile{display:none}}.public-fallback{max-width:68rem;margin:auto;padding:1.5rem;line-height:1.55}.public-fallback h1{line-height:1.2;margin-block:2rem 1rem}.public-fallback h2{margin-block:1.5rem .7rem}.public-fallback a{color:#146f62;text-decoration:underline}.public-fallback article,.public-fallback section{margin-block:1.25rem}.public-fallback dt{font-weight:700}.public-fallback dd{margin:0 0 .45rem}.public-fallback summary{cursor:pointer}.public-fallback input,.public-fallback button{padding:.4rem;border:1px solid #657984;border-radius:.25rem}.public-fallback form{margin-block:1rem}</style>\n  </head>')
    .replace('<div id="root"></div>', () => '<div id="root">' + layout + '</div>')
  return { code: page.status ?? 200, type: 'text/html; charset=utf-8', body: html, robots }
}

function sitemap(data, origin) {
  const entries = [{ path: '/' }, { path: '/about' }, { path: '/catalog' }]
  for (const [kind, rows] of data.byKind) {
    if (kindNames[Number(kind)] && rows.length >= 3) entries.push({ path: landingPath('kind', kind) })
  }
  for (const name of data.regionalNames) {
    if (data.byRegion.get(name)?.length >= 3) entries.push({ path: landingPath('region', name) })
  }
  for (const p of data.programs) {
    if (indexableProgram(p)) entries.push({ path: programPath(p), modified: p.updated })
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    entries.map(({ path, modified }) => `  <url><loc>${escape(origin + path)}</loc>${
      validDate(modified) ? '<lastmod>' + new Date(modified).toISOString() + '</lastmod>' : ''
    }</url>`).join('\n') + '\n</urlset>\n'
}

export function publicPages({ db, template, origin, socialImage }) {
  let data
  let readAt = 0
  let sitemapBody
  function current() {
    if (!data || Date.now() - readAt > 60_000) {
      data = buildCatalog(db)
      readAt = Date.now()
      sitemapBody = undefined
    }
    return data
  }
  return function respond(path, query, localOrigin) {
    if (path === '/robots.txt') {
      return {
        code: 200, type: 'text/plain; charset=utf-8',
        body: 'User-agent: *\nDisallow: /api/\n' + (origin ? '\nSitemap: ' + origin + '/sitemap.xml\n' : ''),
      }
    }
    if (path === '/sitemap.xml') {
      const data = current()
      sitemapBody ??= sitemap(data, origin ?? localOrigin)
      return { code: 200, type: 'application/xml; charset=utf-8', body: sitemapBody,
        ...(origin ? {} : { robots: 'noindex' }),
      }
    }
    let page
    if (path === '/') page = home(current())
    else if (path === '/catalog') page = catalog(current(), query)
    else if (path === '/about') page = about(current())
    else if (/^\/program\/[a-z0-9-]+$/.test(path)) {
      const item = current().byId.get(path.slice('/program/'.length))
      page = item ? program(item) : notFound()
    } else page = notFound()
    return render(template, page, origin, socialImage)
  }
}
