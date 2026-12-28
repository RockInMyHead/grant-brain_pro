import { load } from 'cheerio/slim'
import { clean, dateParts, windowStatus } from './accelerator-utils.mjs'

const headings = 'h1,h2,h3,h4,h5,h6'
const sections = {
  purpose: /^назначение(?: меры(?: поддержки)?)?$/iu,
  benefit: /^(?:что вы можете получить|условия (?:предоставления|финансирования|поддержки))$/iu,
  applicant:
    /^(?:требования к заявителю|требования к участник(?:ам|у)(?: отбора)?|кто может (?:получить|подать заявку))$/iu,
  documents: /^(?:(?:необходимые )?документы|(?:перечень|список) документов|нпа и другие документы)$/iu,
  procedure: /^(?:как подать заявку|форма подачи заявки|порядок получения меры(?: поддержки)?|этапы получения меры поддержки)$/iu,
}
const blockTags = new Set(['p', 'li', 'dt', 'dd', 'td', 'th', 'tr', 'div', 'section', 'article'])

function page(html) {
  if (!html) return null
  const $ = load(html)
  $('script,style,noscript,svg,footer,nav,template').remove()
  return $
}

function contentBlock($, heading) {
  if (!$) return { lines: [], links: [] }
  const lines = []
  const links = []
  for (const start of $(headings)
    .toArray()
    .filter((node) => heading.test(clean($(node).text())))) {
    const level = Number(start.name[1])
    // Traverse inside wrappers and stop at the next same-level or parent heading.
    let current = start
    let buffer = ''
    const flush = () => {
      const line = clean(buffer)
      if (line && !lines.includes(line)) lines.push(line)
      buffer = ''
    }
    while (current) {
      if (current === start || !current.children?.length) {
        while (current && !current.next) {
          if (blockTags.has(current.name)) flush()
          current = current.parent
        }
        current = current?.next
      } else current = current.children[0]
      if (!current) break
      if (/^h[1-6]$/.test(current.name) && Number(current.name[1]) <= level) break
      if (blockTags.has(current.name) || current.name === 'br') flush()
      if (current.type === 'text') buffer += current.data
      if (current.name === 'a') {
        links.push({ label: clean($(current).text()), href: $(current).attr('href') })
      }
    }
    flush()
  }
  return { lines, links }
}

const toRubles = (number, scale) => {
  if (!number) return null
  const value =
    Number(number.replace(/\s+/g, '').replace(',', '.')) *
    ({ тыс: 1e3, млн: 1e6, млрд: 1e9 }[scale?.toLowerCase()] ?? 1)
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

const numberPattern = '(\\d{1,3}(?: \\d{3})+|\\d+)([.,]\\d+)?'
const rublesPattern = numberPattern + '\\s*(тыс|млн|млрд)?\\.?\\s*(?:руб(?:лей|ля)?\\.?|₽)'
const stagedAmount = new RegExp(
  '(?:этап[а-я]* [^«]{0,35})?«([^»]{2,100})»[^.;]{0,18}(?:до|не более) ' + rublesPattern,
  'giu',
)
const exactLimit = new RegExp(
  '(?:^|[.;]\\s*)(?:сумма|размер|лимит|предельный размер|максимальная сумма|максимальный размер)' +
    ' (?:микро)?(?:гранта|субсидии|за[йеё]ма|кредита|финансирования|поддержки)\\s*[:—–-]?\\s*' +
    '(?:от [\\d ,]+(?:тыс|млн|млрд)?\\.?\\s*(?:руб(?:лей)?\\.?\\s*)?)?' +
    '(?:до|не более) ' +
    rublesPattern,
  'giu',
)

export function parseGispFunding(lines) {
  const stages = new Map()
  const limits = new Set()
  let evidence = null
  for (const line of lines) {
    if (
      /общ[аяийею]+\s+бюджет|бюджет конкурс|бюджет программ|софинансирован|общий объем финансирования/iu.test(
        line,
      )
    )
      continue
    for (const match of line.matchAll(stagedAmount)) {
      const amount = toRubles(match[2] + (match[3] || ''), match[4])
      if (amount === null) continue
      const name = match[1]
      const previous = stages.get(name)
      stages.set(
        name,
        previous && previous.amount !== amount ? { name, amount: null } : { name, amount },
      )
      evidence ||= line
    }
    for (const match of line.matchAll(exactLimit)) {
      const limit = toRubles(match[1] + (match[2] || ''), match[3])
      if (limit !== null) limits.add(limit)
      evidence ||= line
    }
  }
  return {
    stages: [...stages.values()],
    max: !stages.size && limits.size === 1 ? [...limits][0] : null,
    evidence,
  }
}

function intakeEvent($, now) {
  const label =
    /^(?:при[её]м заявок|срок(?:и)? при[её]ма заявок|период при[её]ма заявок|срок(?:и)? подачи заявок)$/iu
  const lines = contentBlock($, label).lines
  const range =
    /(?:с\s+)?(?<from>\d{1,2}\.\d{2}\.20\d{2})\s*(?:[-—–]|по|до)\s*(?<to>\d{1,2}\.\d{2}\.20\d{2})(?:\s+в\s+(?<hour>[01]\d|2[0-3]):(?<minute>[0-5]\d)\s*(?:мск|по московскому времени))?/giu
  const candidates = new Map()
  for (const line of lines) {
    const match = [...line.matchAll(range)]
    if (match.length !== 1 || match[0][0] !== line) continue
    const { from, to, hour, minute } = match[0].groups
    const start = dateParts(from)
    const end = dateParts(to)
    if (!start?.date || !end?.date || start.date > end.date) continue
    const deadlineAt = hour ? end.date + 'T' + hour + ':' + minute + ':00+03:00' : null
    candidates.set(line, {
      start: start.date,
      deadline: end.date,
      deadlineAt,
      period: line,
      status: windowStatus({ from: start, to: end, deadlineAt, accepting: true }, now),
    })
  }
  const upcoming = [...candidates.values()].filter((candidate) => candidate.status !== 'closed')
  if (upcoming.length === 1) return upcoming[0]
  // Old rounds do not establish whether registration for the programme has permanently closed.
  return { start: null, deadline: null, deadlineAt: null, period: null, status: 'unknown' }
}

function linkTo(base, href) {
  try {
    const link = new URL(href, base)
    if (link.protocol === 'https:' && !link.username && !link.password && !link.port) return link.href
  } catch {}
  return null
}

function collectLinks(url, $overview, documents, procedure) {
  const found = new Map()
  const add = (href, label) => {
    if (!href || href.startsWith('#') || !label) return
    const link = linkTo(url, href)
    if (link && link !== url && !found.has(link))
      found.set(link, { url: link, label: label.slice(0, 120) })
  }
  for (const { href, label } of [...documents.links, ...procedure.links]) add(href, label)
  for (const anchor of $overview('a[href]').toArray()) {
    const label = clean($overview(anchor).text())
    const href = $overview(anchor).attr('href')
    const link = linkTo(url, href)
    if (!link) continue
    const tab = new URL(link).pathname
    const isMeasureTab = tab.startsWith(new URL(url).pathname.replace(/\/$/u, '') + '/')
    if (isMeasureTab && /\/(?:pdf|document|stage|requirement|events)\/?$/u.test(tab)) add(href, label)
    if (/^(?:подать заявку|скачать условия|скачать шаблон)$/iu.test(label)) add(href, label)
  }
  return [...found.values()].slice(0, 10)
}

function operatorOn($) {
  const label = /^администратор меры поддержки\s*[:—-]?$/iu
  const isolated = $('h2,h3,h4,p,span,div,dt,li')
    .toArray()
    .find((entry) => label.test(clean($(entry).text())))
  if (!isolated) return null
  for (const entry of [isolated, isolated.parent]) {
    const operator = clean($(entry).next().text())
    if (
      operator &&
      operator.length <= 160 &&
      !/^(?:общая информация|требования|конкурсное событие)$/iu.test(operator)
    )
      return operator
  }
  return null
}

function availabilityOn($) {
  const label = 'регулярность оказания меры поддержки'
  const allowed =
    /^(?:на регулярной основе|круглогодично|ежегодно|ежеквартально|ежемесячно|единоразово|на постоянной основе)$/iu
  for (const element of $('th,td,tr,dt,span,div,p').toArray()) {
    if (clean($(element).text()).toLowerCase() !== label) continue
    const value = clean($(element).next().text())
    if (allowed.test(value)) return value[0].toUpperCase() + value.slice(1)
  }
  return null
}

export function parseGispDetails({
  url,
  overviewHtml,
  requirementsHtml,
  documentsHtml,
  eventsHtml,
  procedureHtml,
  now = Date.now(),
}) {
  const overviewPage = page(overviewHtml)
  const title = clean(overviewPage?.('h1').first().text())
  const purpose = contentBlock(overviewPage, sections.purpose).lines
  const benefits = contentBlock(overviewPage, sections.benefit).lines
  if (!title || (!purpose.length && !benefits.length)) throw Error('Не распознана карточка меры ГИСП')
  const applicant = contentBlock(page(requirementsHtml), sections.applicant)
  const documents = contentBlock(page(documentsHtml) || overviewPage, sections.documents)
  const procedure = contentBlock(page(procedureHtml) || overviewPage, sections.procedure)
  const funding = parseGispFunding([...benefits, ...purpose])
  const intake = intakeEvent(page(eventsHtml), now)
  const frequency = availabilityOn(overviewPage)
  return {
    title,
    overview: purpose.join(' ').slice(0, 1450) || null,
    operator: operatorOn(overviewPage),
    frequency,
    procedure: procedure.lines.join(' ').slice(0, 1000) || null,
    eligibility: applicant.lines.join(' ').slice(0, 1450) || null,
    uses: benefits.join(' ').slice(0, 1450) || null,
    stages: funding.stages,
    documents: documents.lines.join('; ').slice(0, 1450) || null,
    max: funding.max,
    links: collectLinks(url, overviewPage, documents, procedure),
    evidence: (intake.period || funding.evidence || purpose[0] || benefits[0]).slice(0, 400),
    ...intake,
  }
}
