import { load } from 'cheerio/slim'
import { clean, dateParts, windowStatus } from '../accelerator-utils.mjs'
import { parseGispFunding } from '../gisp-details-parser.mjs'

const sectionLink =
  /меры поддержки|программы (?:займов|поддержки|финансирования)|финансовая поддержка|микрозаймы|льготные займы|субсидии|гранты|каталог (?:мер|программ)/iu
const documentLabel =
  /положени[ея]|перечень документ|список документ|пакет документ|форма заявк|шаблон|порядок .*(?:отбор|займ|субсиди)|стандарт|постановлени[ея]|приказ|(?:подать|оформить) заявку/iu
const fileExt = /\.(?:pdf|docx?|xlsx?|zip|rtf|odt|pptx?)(?:$|\?)/i
const institution = /^(?:оператор\s*[—–-]\s*)/iu

function key(text) {
  return clean(text)
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[^а-яa-z\d]+/gu, ' ')
    .trim()
}

function operatorKey(text) {
  return key((text || '').replace(institution, '')).replace(
    /^(?:(?:мкк|ано|нко|но|ао|ау|оао|фгау|гау|гбу|фонд микрокредитная компания) )+/u,
    '',
  )
}
function relatedTargets(operator, targets) {
  const aliases = new Set(
    [operator.name, operator.alias, ...(operator.aliases || [])]
      .map(operatorKey)
      .filter((x) => x.length > 3),
  )
  return targets.filter(
    (item) => item.regions.includes(operator.region) && aliases.has(operatorKey(item.description)),
  )
}

function pageLink(href, base) {
  try {
    const url = new URL(href, base)
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null
    url.hash = ''
    for (const k of url.searchParams.keys())
      if (/^(utm_|yclid|gclid)/i.test(k)) url.searchParams.delete(k)
    return url.href
  } catch {
    return null
  }
}

function usefulSection($, scope, heading) {
  const candidate = scope
    .find('h2,h3,h4,strong,b')
    .toArray()
    .find((node) => heading.test(clean($(node).text())))
  if (!candidate) return null
  const start = $(candidate)
  if (/^[bh]/.test(candidate.name) && start.parent().is('p')) {
    const inline = clean(start.parent().text()).slice(clean(start.text()).length).trim()
    if (inline.length > 15) return inline
  }
  const siblings = start.parent().is('p') ? start.parent().nextAll() : start.nextAll()
  const parts = []
  for (const el of siblings.toArray().slice(0, 5)) {
    const next = $(el)
    if (next.is('h1,h2,h3,h4') || next.find('h1,h2,h3,h4').length) break
    const text = clean(next.text())
    if (text) parts.push(text)
    if (parts.join(' ').length > 1200) break
  }
  return parts.join(' ').slice(0, 1200) || null
}

function intakeFrom(lines, now = Date.now()) {
  const windows = new Set()
  for (const text of lines) {
    const match =
      /^(?:сроки? (?:подачи|при[её]ма) заявок|период приема заявок|при[её]м заявок)\s*(?:[:—–-]\s*)?с\s+(\d{1,2}\.\d{2}\.20\d{2})\s+(?:до|по)\s+(\d{1,2}\.\d{2}\.20\d{2})\.?$/iu.exec(
        text,
      )
    if (match) windows.add(match[1] + '|' + match[2])
  }
  if (windows.size !== 1) return {}
  const [from, to] = [...windows][0].split('|').map(dateParts)
  if (!from?.date || !to?.date || from.date > to.date) return {}
  const status = windowStatus({ from, to, accepting: true }, now)
  if (status === 'closed') return {}
  return { start: from.date, deadline: to.date, status }
}

function readCard($, url, operator, match) {
  $('header,footer,nav,script,style,svg,noscript,aside,template').remove()
  let scope = $('main').first()
  if (!scope.length) scope = $('article').first()
  if (!scope.length) scope = $('body')
  const title = clean(scope.find('h1').first().text())
  if (key(title) !== key(match.title)) return null
  const lines = scope
    .find('p,li,tr,dd')
    .toArray()
    .map((node) => clean($(node).text()))
    .filter((line) => line && line.length <= 750)
  const { max, stages, evidence } = parseGispFunding(lines)
  const eligible = usefulSection(
    $,
    scope,
    /^(?:требования к (?:за[её]мщикам|заявителям|участникам)|кто может подать заявку|кто может получить поддержку)(?:$|[\s:])/iu,
  )
  const terms = usefulSection(
    $,
    scope,
    /^(?:условия (?:финансирования|поддержки|предоставления|займа)|основные условия)(?:$|[\s:])/iu,
  )
  const uses = usefulSection(
    $,
    scope,
    /^(?:назначение|цели финансирования|на что можно потратить)(?:$|[\s:])/iu,
  )
  const documents = usefulSection(
    $,
    scope,
    /^(?:(?:перечень|список|пакет|необходимые) документов|документы для подачи)(?:$|[\s:])/iu,
  )
  const links = new Map()
  scope.find('a[href]').each((_, node) => {
    const label = clean($(node).text())
    const href = pageLink($(node).attr('href'), url)
    if (!label || !href || href === url || !documentLabel.test(label)) return
    if (fileExt.test(href) || new URL(href).origin === new URL(url).origin)
      links.set(href, { label, url: href })
  })
  const intake = intakeFrom(lines)
  if (
    !max &&
    !stages.length &&
    !eligible &&
    !terms &&
    !uses &&
    !documents &&
    !links.size &&
    !intake.deadline
  )
    return null
  return {
    key: 'regional-' + match.url.split('/').at(-1),
    title,
    url,
    detailsFor: match.url,
    authoritative: true,
    type: match.type,
    region: operator.region,
    status: 'unknown',
    ...intake,
    max,
    evidence: evidence || eligible || terms || documents || uses || title,
    details: {
      operator: operator.name,
      eligibility: eligible,
      terms,
      uses,
      documents,
      stages,
      links: [...links.values()].slice(0, 10),
    },
  }
}

async function inspect(operator, targets, getSite) {
  const { url, region } = operator
  const scope = new Map()
  for (const p of relatedTargets(operator, targets)) {
    const name = key(p.title)
    if (name.length >= 12) scope.set(name, scope.has(name) ? null : p)
  }
  const origin = new URL(url).hostname.replace(/^www\./, '')
  const get = getSite(operator)
  const seen = new Set()
  const queue = [{ url, rank: 0 }]
  const items = []
  const issues = []
  let pages = 0
  try {
    while (queue.length && seen.size < (scope.size ? 6 : 2)) {
      const entry = queue.shift()
      if (seen.has(entry.url)) continue
      seen.add(entry.url)
      let $
      try {
        $ = load(await get(entry.url))
        if (!$('body').length || !clean($('body').text())) throw Error('Пустая страница')
        pages++
      } catch (error) {
        issues.push(error.message)
        if (!pages || /HTTP (?:403|429)|robots\.txt/.test(error.message)) break
        continue
      }
      const h1 = key($('main h1,article h1,h1').first().text())
      const match = scope.get(h1)
      if (match && !items.some((item) => item.detailsFor === match.url)) {
        const item = readCard($, entry.url, operator, match)
        if (item) items.push(item)
      }
      const offered = new Map()
      $('a[href]').each((_, node) => {
        const href = pageLink($(node).attr('href'), entry.url)
        const label = clean($(node).text())
        if (!href || !label || fileExt.test(href) || seen.has(href)) return
        const target = new URL(href)
        if (
          target.hostname.replace(/^www\./, '') !== origin ||
          target.search ||
          /(?:login|register|account|cabinet|auth|out|admin|bitrix|wp-json)/i.test(target.pathname)
        )
          return
        const exact = scope.get(key(label))
        if (exact || sectionLink.test(label)) offered.set(href, { url: href, rank: exact ? 0 : 1 })
      })
      for (const [href, offer] of offered) {
        if (!queue.some((item) => item.url === href)) queue.push(offer)
      }
      queue.sort((a, b) => a.rank - b.rank)
    }
  } finally {
    await get.close()
  }
  return {
    items,
    site: {
      url,
      region,
      pages,
      matches: items.map((item) => item.detailsFor),
      result: !pages ? 'error' : issues.length ? 'partial' : 'ok',
      message: issues[0] || null,
    },
  }
}

export default {
  id: 'regional-web',
  name: 'Официальные сайты региональных операторов',
  url: 'https://corpmsp.ru/support/organisations/reestroip/',
  regionalScan: true,
  incremental: true,
  async collect({ operators, targets, getSite }) {
    const items = []
    const sites = []
    const issues = []
    // Different hosts can be checked concurrently. Within each host the
    // transport enforces robots.txt and the request interval.
    const pending = new Map()
    for (const operator of operators) {
      const host = new URL(operator.url).hostname.replace(/^www\./, '')
      const group = pending.get(host) || []
      group.push(operator)
      pending.set(host, group)
    }
    const groups = [...pending.values()]
    async function worker() {
      for (let group; (group = groups.shift());) {
        for (const operator of group) {
          const result = await inspect(operator, targets, getSite).catch((error) => ({
            items: [],
            site: {
              url: operator.url,
              region: operator.region,
              pages: 0,
              matches: [],
              result: 'error',
              message: error.message,
            },
          }))
          items.push(...result.items)
          sites.push(result.site)
          if (result.site.message)
            issues.push(
              operator.region + ' · ' + new URL(operator.url).hostname + ' · ' + result.site.message,
            )
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, groups.length) }, () => worker()))
    return { items, sites, issues }
  },
}
