import { load } from 'cheerio/slim'
import { clean, dateParts, windowStatus } from '../accelerator-utils.mjs'

const funds = [
  {
    region: 'Краснодарский край',
    operator: 'Фонд развития промышленности Краснодарского края',
    url: 'https://frpkk.ru/programmy-finansirovaniya/',
    cards: '.more[href^="/programmy-finansirovaniya/"]',
    name: ($, link) => $(link).closest('.activities__item').find('h3,h4').first().text(),
    heading: '.hero__title',
    content: 'main',
  },
  {
    region: 'Чувашская Республика — Чувашия',
    operator: 'Фонд развития промышленности Чувашской Республики',
    url: 'https://frp21.ru/',
    cards: 'a[href*="/finansovaya-podderzhka/"]',
    heading: 'h1.intec-header',
    content: '.intec-content-right-wrapper',
  },
  {
    region: 'Севастополь',
    operator: 'Фонд развития промышленности Севастополя',
    url: 'https://frpgs.ru/programs/',
    cards: 'a[href^="/programs/"]',
    name: ($, link) => $(link).find('h3,h4').first().text(),
    heading: 'h1.page__header-title',
    content: 'main',
  },
  {
    region: 'Ставропольский край',
    operator: 'Ставропольский фонд развития промышленности',
    url: 'https://frpsk.ru/zaimy',
    cards: '.b-content a[href]',
    heading: '.b-content__title',
    content: '.b-content',
  },
  {
    region: 'Владимирская область',
    operator: 'Фонд развития промышленности Владимирской области',
    url: 'https://frp-33.ru/regionalnye-zajmy/',
    cards: '.banner-content a[href]',
    name: ($, link) => $(link).closest('.banner-content').find('h2,h3').first().text(),
    heading: 'h1.entry-title',
    content: 'main',
  },
]

const targetOperator = /^(?:Оператор\s*[—–-]\s*).*(?:фонд развития промышленности|рфрп|фрпто)/iu
const money = '(\\d{1,3}(?: \\d{3})+|\\d+)(?:[.,](\\d+))?'
const currencyUnit = '(?:(?:млн|тыс)\\.?\u0020*(?:руб(?:лей)?\\.?|₽|р\\.)?)'
const sumLabel =
  '(?:сумма|размер)\\s+(?:(?:целевого|льготного)\\s+)?(?:займа|финансирования|гранта|субсидии)'
const upperAmount = new RegExp(
  sumLabel +
    '\\s*(?:[:–—-]|\\([^)]+\\)|,\\s*млн\\.?\\s*руб\\.?)?\\s*(?:от\\s+)?' +
    '(?:' +
    money +
    '\\s*(?:' +
    currencyUnit +
    ')?\\s*)?(?:до\\s*|[-–—]\\s*|не более\\s*)?' +
    money +
    '(?:\\*+)?\\s*' +
    currencyUnit,
  'giu',
)
const forbiddenFocus = /беспилотн|бпла|сво|военн|двойн[а-я]+ назначен|оборонн|защит[а-я]* от атак/iu

function canonical(value) {
  return clean(value)
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[^а-яa-z0-9]+/giu, ' ')
    .trim()
}

function identity(value) {
  const title = canonical(value)
  const quoted = value.match(/[«"]([^»"]+)[»"]/u)?.[1]
  const name = canonical(quoted || value)
    .replace(
      /^(?:программа (?:фрп чувашской республики )?|предоставление займов по программе |заем рфрп ставропольского края по программе )/u,
      '',
    )
    .replace(/\s+(?:совместно с фрп(?: рф)?|с регфондами)$/u, '')
  const joint = /совместн/u.test(title) && !/^совместные займы$/u.test(title)
  return name && (joint ? 'joint:' : 'regional:') + name
}

function absolute(link, page) {
  try {
    const url = new URL(link, page)
    if (url.protocol === 'http:' && url.hostname === new URL(page).hostname) url.protocol = 'https:'
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url
  } catch {}
  return null
}

function linksFrom($, body, url) {
  const links = new Map()
  body.find('a[href]').each((_, element) => {
    const anchor = $(element)
    const link = absolute(anchor.attr('href'), url)
    if (!link || link.origin !== new URL(url).origin) return
    let label = clean(anchor.text()).replace(/\s*\([^)]*(?:KB|MB|КБ|МБ)\)\s*$/iu, '')
    const filename = decodeURIComponent(link.pathname.split('/').at(-1))
    if (!/\.(?:pdf|docx?|xlsx?|od[st]|zip)$/iu.test(filename)) return
    if (!label || /^(?:скачать|подробнее|просмотр|загрузить)$/iu.test(label)) {
      const parent = anchor.closest('li,tr').clone()
      parent.find('a').remove()
      label = clean(parent.text()) || filename
    }
    if (/политик[а-я]*\s+(?:конфиденциальности|обработки)|контакты региональн[а-я]+ фрп/i.test(label))
      return
    links.set(link.href, { label, url: link.href })
  })
  const rank = ({ label }) =>
    /перечень документ|условия финансирован|стандарт программы|стандарт фонда|чек лист|форма заявк/iu.test(
      label,
    )
      ? 0
      : 1
  return [...links.values()].sort((a, b) => rank(a) - rank(b)).slice(0, 10)
}

function amountIn(text) {
  const limits = new Map()
  for (const match of text.matchAll(upperAmount)) {
    const scale = /тыс\.?\s*(?:руб(?:лей)?\.?|₽|р\.)?$/iu.test(match[0]) ? 1e3 : 1e6
    const amount = Math.round(
      Number(match[3].replaceAll(' ', '') + (match[4] ? '.' + match[4] : '')) * scale,
    )
    if (Number.isSafeInteger(amount) && amount > 0) limits.set(amount, match[0])
  }
  // Some operator tables express the unit in the header and show a number range in the next cell.
  const headerValue = text.match(
    new RegExp(sumLabel + '\\s*\\(' + currencyUnit + '\\)\\s*' + money + '[-–—]' + money, 'iu'),
  )
  if (headerValue) {
    const amount = Math.round(
      Number(headerValue[3].replaceAll(' ', '') + (headerValue[4] ? '.' + headerValue[4] : '')) *
        (/\(тыс/iu.test(headerValue[0]) ? 1e3 : 1e6),
    )
    if (Number.isSafeInteger(amount) && amount > 0) limits.set(amount, headerValue[0])
  }
  if (limits.size !== 1) return { max: null, evidence: null }
  const [max, evidence] = [...limits.entries()][0]
  return { max, evidence }
}

function dateWindow(text) {
  const starts = new Set(
    [
      ...text.matchAll(
        /(?:^|\s)с\s+(\d{1,2}(?:\.\d{2}\.|\s+[а-яё]+\s+)20\d{2})(?:\s*(?:года|г\.))?\s+принима(?:ет|ют) заявки/giu,
      ),
    ]
      .map((match) => dateParts(match[1])?.date)
      .filter(Boolean),
  )
  const start = starts.size === 1 ? [...starts][0] : null
  const lines = text.matchAll(
    /при[её]м (?:заявок|заявлений)\s*(?:осуществляется|проводится|открыт|продл[её]н)?\s*до\s+(\d{1,2}(?:\.\d{2}\.|\s+[а-яё]+\s+)20\d{2})(?:\s+года)?/giu,
  )
  const dates = new Map(
    [...lines].map((match) => [dateParts(match[1])?.date, match[0]]).filter(([date]) => date),
  )
  if (dates.size === 1) {
    const [deadline, period] = [...dates.entries()][0]
    return {
      deadline,
      start: start && start <= deadline ? start : null,
      period,
      status: windowStatus({ to: dateParts(textDate(deadline)), accepting: true }),
    }
  }
  if (
    /при[ёе]м(?: и отбор)? (?:заявок|заявлений)\s+(?:по данной программе )?(?:не осуществляется|прекращ[её]н|заверш[её]н)/iu.test(
      text,
    )
  )
    return { status: 'closed', deadline: null }
  return { status: 'unknown', deadline: null, start }
}

function textDate(date) {
  return date.split('-').reverse().join('.')
}

function sectionText($, body, pattern) {
  const heading = body
    .find('h2,h3,h4,h5,strong')
    .filter((_, element) => pattern.test(clean($(element).text())))
    .first()
  if (!heading.length) return null
  const sections = heading.nextUntil('h2,h3,h4,h5').toArray()
  return clean(sections.map((element) => $(element).text()).join(' ')).slice(0, 850) || null
}

function termsFrom(text, amount) {
  const terms = [
    amount,
    text.match(
      /срок займа\s*(?:\([^)]*\)|,\s*лет)?\s*[:–—-]?\s*(?:(?:до|не более)\s*|≤\s*)?\d+(?:[,.]\d+)?\s*(?:лет|года|год|месяцев|месяца?|мес\.?)/iu,
    )?.[0],
    text.match(
      /(?:процентная ставка|ставка)\s*(?:,\s*%)?\s*[:–—-]?\s*\d+(?:[,.]\d+)?(?:\s*[-–—]\s*\d+(?:[,.]\d+)?)?\s*%\s+годовых/iu,
    )?.[0] ||
      text.match(/процентная ставка\s*[:–—-]?\s*\d+(?:[,.]\d+)?\s*%/iu)?.[0] ||
      text.match(/\d+(?:[,.]\d+)?\s*%\s*базовая ставка/iu)?.[0],
    text.match(
      /софинансирование\s+(?:за[её]мщиком|со стороны заявителя)\s*(?:от|не менее|до)\s+\d+\s*%\s*(?:бюджета проекта)?/iu,
    )?.[0],
  ]
  return (
    terms
      .filter(Boolean)
      .map((v) => clean(v).replace(/\.+$/u, '') + '.')
      .join(' ') || null
  )
}

function parseProgram($, fund, url, listed, targets) {
  const heading =
    clean($(fund.heading).first().text()) || clean($('title').first().text()).split(' | ')[0]
  if (
    heading.length < 3 ||
    heading.length > 200 ||
    !/^[^0-9]+/u.test(heading) ||
    forbiddenFocus.test(heading)
  )
    return
  const content = $(fund.content).first()
  const body = (content.length ? content : $('body').first()).clone()
  body.find('script,style,svg,header,footer,nav,.program-slider,.slider,.programs-slider').remove()
  const text = clean(body.text())
  if (!text || !/займ|заем|льготн|грант|компенсаци|финансирован/u.test(canonical(text))) return
  const keys = new Set([identity(heading), identity(listed)].filter(Boolean))
  const matches = targets.filter(
    (p) =>
      p.region === fund.region &&
      [fund.operator, ...(fund.aliases || [])].some((name) =>
        canonical(p.description).includes(canonical(name)),
      ) &&
      (keys.has(identity(p.title)) || canonical(p.title) === canonical(heading)),
  )
  if (matches.length > 1) throw Error('Несколько совпадений в каталоге — ' + heading)
  const matching = matches[0]
  // Enrich only an existing programme with the same operator, regional/federal variant and name.
  if (!matching) return
  const { max, evidence } = amountIn(text)
  const links = linksFrom($, body, url)
  const eligibility = sectionText(
    $,
    body,
    /^(?:кто может (?:получить|подать заявку)|требования к заявител|критерии отбора)/iu,
  )
  const uses = sectionText(
    $,
    body,
    /^(?:целевое (?:использование|назначение займа)|цели финансирования|на что можно потратить)/iu,
  )
  const documents = sectionText($, body, /^(?:перечень|список) необходимых документов/iu)
  const terms = termsFrom(text, evidence)
  const intake = dateWindow(text)
  if (
    !terms &&
    !links.length &&
    !eligibility &&
    !uses &&
    !intake.deadline &&
    intake.status === 'unknown'
  )
    return
  return {
    title: matching.title,
    url,
    detailsFor: matching.url,
    authoritative: true,
    region: fund.region,
    regions: matching.regions,
    type: matching.type,
    max,
    ...intake,
    evidence: evidence || terms || heading,
    details: { operator: fund.operator, eligibility, terms, uses, documents, stages: [], links },
  }
}

export function createRegionalFrpSource(id, name, selectedFunds) {
  return {
    id,
    name,
    url: selectedFunds[0].url,
    hosts: selectedFunds.slice(1).map(({ url }) => new URL(url).hostname),
    targetOperator,
    async collect({ get, targets = [] }) {
      const items = []
      const issues = []
      for (const fund of selectedFunds) {
        try {
          let listing = fund.url
          let $ = load(await get(listing))
          if (fund.yearly) {
            const years = $('a[href]')
              .toArray()
              .map((link) => absolute($(link).attr('href'), fund.url))
              .filter(
                (url) =>
                  url?.origin === new URL(fund.url).origin &&
                  /^\/support\/20\d{2}\/$/u.test(url.pathname),
              )
              .sort((a, b) => b.pathname.localeCompare(a.pathname))
            if (!years.length) throw Error('Оператор не опубликовал годовой каталог')
            listing = years[0].href
            $ = load(await get(listing))
          }
          const pages = new Map()
          $(fund.cards).each((_, link) => {
            const url = absolute($(link).attr('href'), listing)
            if (
              !url ||
              url.origin !== new URL(fund.url).origin ||
              url.href === fund.url ||
              url.href === listing ||
              url.pathname === '/' ||
              url.hash ||
              /\.(?:pdf|docx?|xlsx?|zip)$/iu.test(url.pathname)
            )
              return
            const listed = clean(fund.name?.($, link) || $(link).text())
            if (
              forbiddenFocus.test(listed) ||
              /политика|контакты|новости|предоставленные займы|документы фонда|федеральные займы|займы фрп рф|займы фрп ск|программа «совместные займы»/iu.test(
                listed,
              )
            )
              return
            if (!pages.has(url.href)) pages.set(url.href, listed)
          })
          if (!pages.size) throw Error('На сайте оператора не найдено карточек программ')
          for (const [url, listed] of [...pages].slice(0, 24)) {
            try {
              const program = parseProgram(load(await get(url)), fund, url, listed, targets)
              if (program) items.push(program)
            } catch (error) {
              issues.push(url + ' — ' + error.message)
            }
          }
        } catch (error) {
          issues.push(fund.url + ' — ' + error.message)
        }
      }
      return { items, issues, partial: issues.length > 0 }
    },
  }
}

export default createRegionalFrpSource(
  'regional-frp',
  'Региональные фонды развития промышленности',
  funds,
)
