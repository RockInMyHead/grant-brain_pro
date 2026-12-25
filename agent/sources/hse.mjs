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
    const accepting = apply
      .find('a[href]')
      .toArray()
      .some(
        (link) =>
          /подать заявку/i.test(clean($(link).text())) &&
          !!$(link)
            .attr('href')
            .match(/^(?:\/[^/]|https:\/\/)/),
      )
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
          status: consistent ? windowStatus({ to, accepting }) : 'unknown',
          period: consistent ? null : evidence,
          max: null,
        },
      ],
    }
  },
}
