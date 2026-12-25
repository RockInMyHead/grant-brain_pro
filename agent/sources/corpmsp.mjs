import { load } from 'cheerio/slim'
const url = 'https://corpmsp.ru/to-business/finansirovanie-lgotnye-programmy-kreditovaniya/'
const clean = (s) => s.replace(/\s+/g, ' ').trim()
export default {
  id: 'corpmsp',
  name: 'Корпорация МСП',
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
        if (!title || !page('main .content-section,main .sidebar-section').length)
          throw Error('Нет текста программы')
        const paras = page('main .content-section p,main .sidebar-section p')
          .toArray()
          .map((x) => clean(page(x).text()))
          .filter((t) => t.length > 40)
        const description = paras.find((t) =>
          /кредит|лизинг|за[её]м|займ|финансирован|инвестиц|предпринимат/iu.test(t),
        )
        const fragment = description?.match(/^.{40,225}?[.!?](?= |$)/u)?.[0]
        items.push({
          title,
          url: link,
          description: fragment || null,
          evidence: title,
          type: /кредит|за[её]м|займ/i.test(title) ? 'Займ' : 'Поддержка',
          status: 'unknown',
          region: null,
          max: null,
          deadline: null,
        })
      } catch (e) {
        issues.push(link + ' ' + e.message)
      }
    }
    return { items, issues, partial: !!issues.length }
  },
}
