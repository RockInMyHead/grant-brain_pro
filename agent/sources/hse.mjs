import { load } from 'cheerio/slim'
import { clean, dateParts, windowStatus } from '../accelerator-utils.mjs'

const url = 'https://fest.hse.ru/accelerator'

export default {
  id: 'hse',
  name: 'НИУ ВШЭ',
  url,
  async collect({ get }) {
    const $ = load(await get(url))
    const title = clean($('title').text()).replace(/\s*\|\s*/, ' · ')
    const intro = clean($('h1').first().next('p').text())
    const who = clean($('#vb-a7b-who p').first().text())
    const apply = $('#vb-a7b-apply')
    const evidence = clean(apply.children('p').first().text())
    const calendar = $('ol[aria-label="Календарь акселератора"] li').filter((_, el) =>
      /заявк/i.test($(el).find('strong').text()),
    )
    const stage = clean(calendar.find('span').text())
    if (!/акселератор/i.test(title) || !intro || !who || !stage || !/заявк/i.test(evidence)) {
      throw new Error('НИУ ВШЭ: не найдены условия акселератора и календарь отбора')
    }
    // Cross-check the application section against the calendar, not the final contest date.
    const deadline = (text) =>
      dateParts(text.replace(/^(?:заявки )?до /i, '').replace(/ включительно$/i, ''))
    const schedule = deadline(stage)
    const to = deadline(evidence)
    const consistent = to?.date && to.date === schedule?.date
    const registration = apply
      .find('a[href]')
      .toArray()
      .find(
        (link) =>
          /подать заявку/i.test(clean($(link).text())) &&
          /^(?:\/[^/]|https:\/\/fest\.hse\.ru\/)/.test($(link).attr('href')),
      )
    const links = []
    if (registration) {
      links.push({
        label: 'Форма заявки НИУ ВШЭ',
        url: new URL($(registration).attr('href'), url).href,
      })
    }
    const tracks = apply.find('a[href="/tracks"]').first()
    if (tracks.length)
      links.push({ label: 'Тематические направления', url: new URL('/tracks', url).href })
    const uses = $('#vb-a7b p')
      .map((_, paragraph) => clean($(paragraph).text()))
      .get()
      .find((paragraph) => /^задача программы/i.test(paragraph))
    return {
      items: [
        {
          title,
          url,
          type: 'Акселератор',
          description: intro.split('. ')[0] + '. ' + who,
          evidence,
          region: /из любого региона России/i.test(who) ? 'Вся Россия' : null,
          deadline: consistent ? to.date : null,
          start: null,
          status: consistent ? windowStatus({ to, accepting: !!registration }) : 'unknown',
          period: consistent ? null : evidence,
          max: null,
          details: { operator: 'НИУ ВШЭ', overview: intro, eligibility: who, uses, links },
        },
      ],
    }
  },
}
