import { load } from 'cheerio/slim'
import { clean, dateParts, windowStatus } from '../accelerator-utils.mjs'

const url = 'https://813.ru/'
const region = 'Ленинградская область'
const operator = 'Фонд поддержки предпринимательства и промышленности Ленинградской области'
const targetOperator = /^Оператор\s*[—–-]\s*ЛЕНИНГРАДСКИЙ ФОНД ПОДДЕРЖКИ ПРЕДПРИНИМАТЕЛЬСТВА$/iu
const servicesUrl = new URL('podderzhka/proizvodstvo-innovatsii/', url).href
const loansUrl = new URL('about/regionalnyy-fond-razvitiya-promyshlennosti/', url).href
const guaranteesUrl = new URL('about/regionalnaya-garantiynaya-organizatsiya/', url).href
const financeUrl = new URL('podderzhka/finansovaya/subsidii-predprinimatelyam/', url).href
const documentHosts = new Set(['813.ru', 'navigator.813.ru', 'msp.lenobl.ru', 'ssmsp.lenreg.ru'])

function titleKey(value) {
  return clean(value)
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/\(или\)/giu, 'или')
    .replace(/\(и\)\s+(?=или(?:\s|$))/giu, '')
    .replace(/[^a-zа-я0-9]+/giu, ' ')
    .trim()
}

function officialUrl(href, page) {
  try {
    const target = new URL(href, page)
    return target.protocol === 'https:' &&
      !target.username &&
      !target.password &&
      !target.port &&
      documentHosts.has(target.hostname) &&
      !target.pathname.includes('://')
      ? target
      : null
  } catch {
    return null
  }
}

function documents($, nodes, page) {
  const links = new Map()
  for (const node of nodes.toArray()) {
    const destination = officialUrl($(node).attr('href'), page)
    if (!destination || destination.href === page) continue
    const path = destination.pathname
    const original = clean($(node).text())
    const isFile = /^\/download\/\d+\/?$/u.test(path) || /\.(?:pdf|docx?|xlsx?|rtf|zip)$/iu.test(path)
    const isAction =
      /^\/(?:measure|access-form)\//u.test(path) ||
      /порядок|документы|шаблон|к заявке|подача заявки|сайте комитета|банк.партнер/iu.test(original)
    if (!isFile && !isAction) continue
    const label =
      !original || /^по ссылке$|^ссылке$/iu.test(original) ? 'Порядок и документы' : original
    if (!links.has(destination.href)) links.set(destination.href, { label, url: destination.href })
  }
  return [...links.values()].slice(0, 10)
}

function readParagraphs($, body) {
  return body
    .find('p,li')
    .toArray()
    .map((node) => clean($(node).text()))
    .filter((line) => line.length >= 4 && line.length <= 1400)
}

function parseAmount(value) {
  const m =
    /(?:сумма займа\s*[:—–-]\s*|максимальная сумма поручительства\s*[—–:-]\s*)(?:от\s+[\d ,.]+\s*(?:млн|тыс)?\.?\s+до\s+|не более\s+|до\s+)?([\d ]+(?:[.,]\d+)?)\s*(млн|тыс)?\.?\s*(?:руб(?:лей)?\.?|₽)/iu.exec(
      value,
    )
  if (!m) return null
  const result =
    Number(m[1].replaceAll(' ', '').replace(',', '.')) *
    ({ млн: 1_000_000, тыс: 1000 }[m[2]?.toLowerCase()] ?? 1)
  return Number.isSafeInteger(result) && result > 0 ? result : null
}

function matchTarget(targets, key, kind) {
  const eligible = targets.filter(
    (p) => p.region === region && targetOperator.test(p.description ?? ''),
  )
  const candidates = eligible.filter((p) => {
    if (kind === 'Займ') return titleKey(p.title.match(/[«"]([^»"]+)[»"]/)?.[1] ?? '') === key
    if (kind === 'Гарантия')
      return /^предоставление поручительств \(гарантий\) по обязательствам субъектов МСП/iu.test(
        p.title,
      )
    return titleKey(p.title) === key
  })
  if (candidates.length > 1) throw Error('У программы несколько возможных карточек: ' + key)
  return candidates[0]?.url
}

function parseProgram(html, entry, targets) {
  const $ = load(html)
  const title = clean($('.caption-container h1').first().text())
  const body = $('.page-content').first()
  body.find('script,style,noscript').remove()
  const lines = readParagraphs($, body)
  if (!title || lines.length < 2) throw Error('Не найдены данные программы: ' + entry.url)
  const loans = entry.kind === 'Займ'
  const guarantee = entry.kind === 'Гарантия'
  const eligibility = lines.find((line) =>
    /^(?:получатели(?: услуги)?|кто может|категории получателей|участники программы)(?=\s|[:—–-]|$)|^(?:юридические лица|индивидуальные предприниматели)[, —]/iu.test(
      line,
    ),
  )
  const uses = lines.find((line) =>
    /^(?:цель[юи]|на что можно|предоставляются на|проект направлен|позволяет)/iu.test(line),
  )
  const terms = lines
    .filter((line) =>
      /(?:сумма займа|срок займа|годовых|софинансировани|условия предоставления|максимальная сумма поручительства)/iu.test(
        line,
      ),
    )
    .slice(0, 7)
    .join(' ')
  const amountLine = lines.find((line) => parseAmount(line))
  const found = matchTarget(targets, titleKey(title), entry.kind)
  const overview =
    (!loans && !guarantee ? uses || eligibility : null) ||
    lines.find((line) => line.length >= 45) ||
    title
  return {
    url: entry.url,
    title: loans
      ? 'Финансирование «' + title + '»'
      : guarantee
        ? 'Поручительства Ленинградского фонда по кредитам МСП'
        : title,
    region,
    type: loans ? 'Займ' : 'Поддержка',
    status: 'unknown',
    max: amountLine ? parseAmount(amountLine) : null,
    description: overview,
    evidence: amountLine || overview,
    ...(found && { detailsFor: found, authoritative: true }),
    details: {
      operator,
      overview,
      eligibility,
      uses,
      terms,
      stages: [],
      links: documents($, body.find('a[href]'), entry.url),
    },
  }
}

function parseWindow(value, year) {
  const re = /(\d{1,2})(?:\s+([а-яё]+))?\s*[—–-]\s*(\d{1,2})\s+([а-яё]+)/giu
  const candidates = []
  for (const [, first, firstMonth, last, lastMonth] of value.matchAll(re)) {
    const from = dateParts(first + ' ' + (firstMonth || lastMonth) + ' ' + year)
    const to = dateParts(last + ' ' + lastMonth + ' ' + year)
    if (from?.date && to?.date && from.date <= to.date) candidates.push({ from, to })
  }
  return candidates.sort((a, b) => a.to.date.localeCompare(b.to.date)).at(-1)
}

function parseCompetitions(html, page, type) {
  const $ = load(html)
  const items = []
  $('.page-content table').each((_, table) => {
    const rows = $(table).find('tr').toArray()
    const header = clean($(rows[0]).text())
    const year = /объем средств на (20\d{2}) год/iu.exec(header)?.[1]
    if (!year || !/при[её]м[а]? заявок/iu.test(header)) return
    for (const row of rows.slice(1)) {
      const cells = $(row).children('td')
      if (cells.length < 5 || !/^\d+$/u.test(clean(cells.eq(0).text()))) continue
      const title = clean(cells.eq(1).text())
        .split(/С порядком|Презентация|Запись вебинара/iu)[0]
        .trim()
      if (title.length < 8) continue
      const datesCell = cells.eq(3).clone()
      // Published lines sometimes put a break between the dash and the end date.
      datesCell.find('br').replaceWith(' ')
      datesCell.find('p,div').each((_, p) => $(p).append('; '))
      const evidence = clean(datesCell.text()).replace(/(?:;\s*)+$/u, '')
      const round = parseWindow(evidence, year)
      const distributed = /^распределено/iu.test(clean(cells.eq(5).text()))
      const status = distributed
        ? 'closed'
        : round
          ? windowStatus({ ...round, accepting: true })
          : 'unknown'
      items.push({
        url: page,
        key: titleKey(title),
        region,
        title,
        type,
        status,
        start: round?.from?.date ?? null,
        deadline: round?.to?.date ?? null,
        period: evidence ? 'Календарь фонда за ' + year + ' год: ' + evidence : null,
        // The table shows the whole competition budget, never the limit per applicant.
        max: null,
        evidence: evidence || title,
        details: { operator, stages: [], links: documents($, cells.eq(1).find('a[href]'), page) },
      })
    }
  })
  if (!items.length) throw Error('Нет строк официального календаря: ' + page)
  return items
}

export default {
  id: 'regional-leningrad',
  name: 'Фонд поддержки предпринимательства Ленинградской области',
  url: servicesUrl,
  targetOperator,
  async collect({ get, targets = [] }) {
    const entries = new Map([[guaranteesUrl, { url: guaranteesUrl, kind: 'Гарантия' }]])
    const items = [],
      issues = []
    for (const [landing, selector, kind] of [
      [servicesUrl, '.page-subpages a.sys-thumb-i[href]', 'Поддержка'],
      [loansUrl, '.page-content a[href]', 'Займ'],
      [financeUrl, '.page-subpages a.sys-thumb-i[href]', 'Календарь'],
    ]) {
      try {
        const $ = load(await get(landing))
        let count = 0
        $(selector).each((_, node) => {
          const href = officialUrl($(node).attr('href'), landing)
          if (!href || !href.href.startsWith(landing) || href.href === landing) return
          if (
            /grafik-komissiy|granty-na-ryeinzhiniring|federalnye-programmy-finansirovaniya|gosudarstvennaya-sistemy-markirovki|proizvodstvennaya-kooperatsiya-i-sbyt/iu.test(
              href.pathname,
            )
          )
            return
          entries.set(href.href, { url: href.href, kind })
          count++
        })
        if (!count) throw Error('Не найдены ссылки программ: ' + landing)
      } catch (error) {
        issues.push(error.message)
      }
    }
    for (const entry of entries.values()) {
      try {
        const page = await get(entry.url)
        if (entry.kind === 'Календарь') {
          const type = entry.url.includes('/granty-') ? 'Грант' : 'Субсидия'
          items.push(...parseCompetitions(page, entry.url, type))
        } else {
          items.push(parseProgram(page, entry, targets))
        }
      } catch (error) {
        issues.push(entry.url + ' · ' + error.message)
      }
    }
    if (!items.length) throw Error(issues[0] || 'Ленинградский фонд не отдаёт условия')
    return { items, issues, partial: issues.length > 0 }
  },
}
