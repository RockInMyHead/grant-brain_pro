import { load } from 'cheerio/slim'
const url = 'https://corpmsp.ru/to-business/finansirovanie-lgotnye-programmy-kreditovaniya/'
const operator = 'Корпорация МСП'
const clean = (s) => s.replace(/\s+/g, ' ').trim()

function upperAmount(text) {
  const matches = [
    ...text.matchAll(/до\s+(\d+(?: \d{3})*(?:[.,]\d+)?)\s*(тыс|млн|млрд)\.?\s*(?:руб|₽)/giu),
  ]
  if (!matches.length) return null
  const units = { тыс: 1e3, млн: 1e6, млрд: 1e9 }
  const amounts = matches.map(
    ([, number, unit]) =>
      Number(number.replaceAll(' ', '').replace(',', '.')) * units[unit.toLowerCase()],
  )
  const upper = Math.max(...amounts)
  return Number.isSafeInteger(upper) && upper > 0 ? upper : null
}

function blockText($, content, pattern) {
  const blocks = content
    .find('h3,h4')
    .toArray()
    .filter((heading) => pattern.test(clean($(heading).text())))
  return blocks
    .map((heading) => {
      const sibling = $(heading).next()
      const points = sibling
        .find('li')
        .toArray()
        .map((point) => clean($(point).text()))
        .filter(Boolean)
      return points.length ? points.join('. ') : clean(sibling.text())
    })
    .filter(Boolean)
    .join(' ')
}

function officialLinks($, content, link) {
  const hosts = ['corpmsp.ru', 'mspbank.ru', 'new.smbfin.ru', 'xn--l1agf.xn--p1ai']
  return content
    .find('a[href]')
    .toArray()
    .flatMap((anchor) => {
      const label = clean($(anchor).text())
      const href = $(anchor).attr('href')
      if (!label || !href || href.startsWith('#')) return []
      let target
      try {
        target = new URL(href, link)
      } catch {
        return []
      }
      if (
        target.protocol !== 'https:' ||
        !hosts.includes(target.hostname) ||
        target.username ||
        target.password ||
        target.port
      )
        return []
      const document = target.hostname === 'corpmsp.ru' && /\.(pdf|docx?|xlsx?)$/i.test(target.pathname)
      const lender =
        target.hostname !== 'corpmsp.ru' && /подробнее|перейти|оформить заявку/i.test(label)
      if (!document && !lender) return []
      return [
        { label: label === 'Перейти' ? 'Перейти к программе на МСП.РФ' : label, url: target.href },
      ]
    })
}

export default {
  id: 'corpmsp',
  name: operator,
  url,
  async collect({ get }) {
    const $ = load(await get(url))
    const links = [
      ...new Set(
        $('main .page-head__nav a[href]')
          .toArray()
          .map((el) => new URL($(el).attr('href'), url).href)
          .filter((href) => href.startsWith(url) && href !== url),
      ),
    ]
    if (!links.length) throw Error('Не найдены ссылки на программы МСП')
    const items = [],
      issues = []
    for (const link of links) {
      try {
        const page = load(await get(link))
        const title = clean(page('main h1').first().text())
        const content = page('main .content-section,main .sidebar-section')
        if (!title || !content.length) throw Error('Нет текста программы')
        const paras = page('main .content-section p,main .sidebar-section p')
          .toArray()
          .map((x) => clean(page(x).text()))
          .filter((t) => t.length > 40)
        const description = paras.find((t) =>
          /кредит|лизинг|за[её]м|займ|финансирован|инвестиц|предпринимат/iu.test(t),
        )
        const fragment = description?.match(/^.{40,225}?[.!?](?= |$)/u)?.[0]
        const parameters = content
          .find('.params-block__item')
          .toArray()
          .flatMap((item) => {
            const label = clean(page(item).find('h3').first().text())
            const value = clean(page(item).find('.params-block__item-body').text()).replace(
              /(тыс|млн|млрд)до(?=\s)/gu,
              '$1 до',
            )
            return label && value ? [{ label, value }] : []
          })
        const terms = parameters.map(({ label, value }) => label + ' — ' + value).join('. ')
        const sum = parameters.find(({ label }) => /^сумма$/i.test(label))
        const documents = content
          .find('li')
          .toArray()
          .map((item) => clean(page(item).text()))
          .find((text) => /^подготовить необходимые документы/i.test(text))
        items.push({
          title,
          url: link,
          description: fragment || null,
          evidence: sum?.value || title,
          type: /кредит|за[её]м|займ/i.test(title) ? 'Займ' : 'Поддержка',
          status: 'unknown',
          region: null,
          max: upperAmount(sum?.value ?? ''),
          deadline: null,
          details: {
            operator,
            overview: terms || fragment || null,
            eligibility: blockText(page, content, /^(требования к|дополнительные требования)/i),
            uses: blockText(page, content, /^цел[ьи]/i),
            documents,
            links: officialLinks(page, content, link),
          },
        })
      } catch (e) {
        issues.push(link + ' ' + e.message)
      }
    }
    return { items, issues, partial: !!issues.length }
  },
}
