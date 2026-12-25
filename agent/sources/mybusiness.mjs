import { load } from 'cheerio/slim'
import { clean, dateParts } from '../accelerator-utils.mjs'

const url = 'https://xn--90aifddrld7a.xn--p1ai/support/'
const applicationHosts = new Set([
  'fasie.ru',
  'mcx.gov.ru',
  new URL('https://мамапредприниматель.рф/').hostname,
])

function maximum(text) {
  // Only amounts labelled as grants, funding or an isolated upper limit.
  // Revenue thresholds and the applicant's own contribution are not awards.
  const limit =
    /(?:^|(?:грант[аы]?|субсиди[ия]|финансирование|сумма)\s*[:–—-]?\s*(?:от [\d ]+ )?)до\s+(\d+(?: \d{3})*(?:[.,]\d+)?)\s*(млн|тыс)?\.?\s*(?:руб|₽)/i.exec(
      text,
    )
  if (!limit) return null
  const amount = Number(limit[1].replaceAll(' ', '').replace(',', '.'))
  const rubles = amount * ({ млн: 1e6, тыс: 1e3 }[limit[2]?.toLowerCase()] ?? 1)
  return Number.isSafeInteger(rubles) && rubles > 0 ? rubles : null
}

function guideSection($, body, heading) {
  let include = false
  const fragments = []
  for (const node of body.contents().toArray()) {
    if (/^h[2-6]$/.test(node.name || '')) {
      include = heading.test(clean($(node).text()))
      continue
    }
    if (!include) continue
    const text = ['ul', 'ol'].includes(node.name)
      ? $(node)
          .find('li')
          .toArray()
          .map((item) => clean($(item).text()))
          .filter(Boolean)
          .join(' · ')
      : clean($(node).text())
    if (text) fragments.push(text)
  }
  return fragments.join(' ') || null
}

function guideDocuments($, body) {
  const section = guideSection($, body, /^основные документы/iu)
  if (section) return section
  const application = guideSection($, body, /^как подать заявку/iu)
  if (!application) return null
  const start = application.search(
    /подготов(?:ьте|ка) документы|подготовка документов|в заявку необходимо включить/iu,
  )
  if (start < 0) return null
  return (
    application
      .slice(start)
      .split(/(?:шаг\s*)?2[:.]\s*(?:подайте|подача заявки)/iu)[0]
      .trim() || null
  )
}

function guideLinks($, body, href) {
  return body
    .find('a[href]')
    .toArray()
    .flatMap((anchor) => {
      const label = clean($(anchor).text())
      let target
      try {
        target = new URL($(anchor).attr('href'), href)
      } catch {
        return []
      }
      return label &&
        target.protocol === 'https:' &&
        applicationHosts.has(target.hostname) &&
        !target.username &&
        !target.password &&
        !target.port
        ? [{ label, url: target.href }]
        : []
    })
}

function parseDetail(html, href, type) {
  const $ = load(html)
  $('br').replaceWith(' ')
  const title = clean($('.content .title h2').first().text())
  const wrapper = $('.support-description').first()
  const article = wrapper.find('.inner_article__text').first()
  const body = article.length ? article : wrapper
  const description = clean(body.children('b,strong,p').first().text())
    .replace(/^[^?]{1,160}\?\s+/, '')
    .replace(/\s+(?:Рассказываем,|Мы собрали).+$/i, '')
  if (!title || !description || !body.length)
    throw new Error('Изменилась разметка карточки «Мой бизнес»')
  // Some entries use plain text between heading tags instead of paragraphs.
  const textNodes = body
    .contents()
    .toArray()
    .filter((el) => el.type === 'text')
  const lines = [...body.find('li,p').toArray(), ...textNodes]
    .map((el) => clean($(el).text()))
    .filter(Boolean)
  const amounts = [title, ...lines]
    .map((text) => ({ text, amount: maximum(text) }))
    .filter((row) => row.amount !== null)
    .sort((a, b) => b.amount - a.amount)
  const period =
    lines.find((line) =>
      /^(?:Сроки проведения|Конкурс проходит ежегодно|(?:Сроки:\s*)?При[её]м заявок)/i.test(line),
    ) ?? null
  const closed = lines.find((line) => /^При[её]м заявок (?:окончен|заверш[её]н|закрыт)/i.test(line))
  const nationwide =
    /(?:всех регионов России|во всех регионах (?:России|РФ)|со всей страны|по всей России)/i.test(
      clean(body.text()),
    )
  return {
    title,
    url: href,
    type,
    description,
    max: amounts[0]?.amount ?? null,
    region: nationwide ? 'Вся Россия' : null,
    evidence: (closed || amounts[0]?.text || description).slice(0, 190),
    // These are reference guides. Presence in the catalogue does not
    // indicate a current intake, and regional deadlines can vary.
    status: closed ? 'closed' : 'unknown',
    start: null,
    deadline: null,
    period,
    details: {
      overview: description,
      eligibility: guideSection(
        $,
        body,
        /^(?:кто может (?:участв|получ|воспольз)|кому предназначен|требования к заявителям|важные условия для участия)/iu,
      ),
      uses: guideSection(
        $,
        body,
        /^(?:на что можно|направления поддержки|приоритетные направления|ключевые возможности)/iu,
      ),
      documents: guideDocuments($, body),
      links: guideLinks($, body, href),
    },
  }
}

// The directory sometimes retains old guides alongside their replacements.
// Require an explicit statement by the same publisher and a unique quoted name.
function markSuperseded(items) {
  for (const replacement of items) {
    const previous = /заменил[ао]?\s+(?:программ[уы]|грант[ы]?)\s+«([^»]+)»/i.exec(
      replacement.description,
    )
    if (!previous) continue
    const matches = items.filter(
      (item) => item !== replacement && item.title.includes('«' + previous[1] + '»'),
    )
    if (matches.length !== 1) continue
    const old = matches[0]
    old.status = 'closed'
    old.period = null
    old.description = 'На смену программе пришла мера поддержки «' + replacement.title + '».'
  }
}

export default {
  id: 'mybusiness',
  name: 'Мой бизнес — гранты и субсидии',
  url,
  async collect({ get }) {
    const links = new Map()
    const items = []
    const issues = []
    let asOf = null
    let next = url
    for (let page = 1; next; page++) {
      if (page > 8) throw new Error('«Мой бизнес»: превышен лимит страниц каталога')
      const $ = load(await get(next))
      if (page === 1) asOf = dateParts($('.actual-date strong').text())?.date ?? null
      const cards = $('.grid-card-item[href]').toArray()
      if (!cards.length) throw new Error('«Мой бизнес»: карточки мер поддержки не найдены')
      for (const card of cards) {
        const title = clean($(card).find('.grid-title').text())
        const path = $(card).attr('href')
        if (!title || !/^\/support\/[a-z0-9_-]+\/$/i.test(path))
          throw new Error('«Мой бизнес»: изменилась структура каталога')
        const type = /(?:^|\s)грант(?:ы|\s|$)/i.test(title)
          ? 'Грант'
          : /субсиди[ия]/i.test(title)
            ? 'Субсидия'
            : null
        if (type) links.set(new URL(path, url).href, type)
      }
      const path = $('[data-url^="/support/"]').attr('data-url')
      if (path && path !== '/support/?PAGEN_1=' + (page + 1))
        throw new Error('«Мой бизнес»: неожиданная ссылка пагинации')
      next = path ? new URL(path, url).href : null
    }
    for (const [href, type] of links) {
      try {
        items.push(parseDetail(await get(href), href, type))
      } catch (error) {
        issues.push(href + ' ' + error.message)
      }
    }
    if (!items.length) throw new Error(issues[0] ?? '«Мой бизнес»: не найдены гранты или субсидии')
    markSuperseded(items)
    return { items, asOf, issues }
  },
}
