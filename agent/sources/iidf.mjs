import { load } from 'cheerio/slim'
import { clean, dateParts, windowStatus } from '../accelerator-utils.mjs'

const url = 'https://sprint.iidf.ru/'

export default {
  id: 'iidf',
  name: 'ФРИИ',
  url,
  async collect({ get }) {
    const $ = load(await get(url))
    const title = clean($('.main-section-welcome__banner-title').first().text())
    const intro = clean($('.main-section-welcome__banner-content-title').first().text())
    const requirements = $('.main-section-requirements__content-item')
      .map((_, entry) => ({
        label: clean($(entry).find('.main-section-requirements__content-item-title').text()),
        value: clean($(entry).find('.main-section-requirements__content-item-subtitle').text()),
      }))
      .get()
      .filter((rule) => rule.label)
    if (!/акселератор/i.test(title) || !intro || !requirements.length) {
      throw new Error('ФРИИ: нет заголовка, описания или условий программы')
    }
    const events = $('.main-calendar-item')
      .map((_, entry) => ({
        label: clean($(entry).find('.main-calendar-item__title').text()),
        value: clean(
          $(entry).find('.main-calendar-item__date').text() +
            ' ' +
            $(entry).find('.main-calendar-item__year').text(),
        ),
      }))
      .get()
    const startEvent = events.find((e) => /^(старт|начало) при[её]ма заявок/i.test(e.label))
    const endEvent = events.find((e) => /^(завершение|окончание) при[её]ма заявок/i.test(e.label))
    if (!startEvent?.value || !endEvent?.value) throw new Error('ФРИИ: нет календаря приёма заявок')
    const from = dateParts(startEvent.value)
    const to = dateParts(endEvent.value)
    const exact = from?.date && to?.date
    const period = [startEvent, endEvent].map((e) => e.label + ' — ' + e.value).join('. ')
    const labels = requirements.map((rule) => rule.label)
    return {
      items: [
        {
          title,
          url,
          type: 'Акселератор',
          description:
            intro +
            '. Условия участия — ' +
            labels.join(', ').toLowerCase().replace(/mvp/g, 'MVP') +
            '.',
          evidence: intro,
          region: requirements.some((r) => /на территории (РФ|России)/i.test(r.value))
            ? 'Вся Россия'
            : null,
          start: from?.date ?? null,
          deadline: to?.date ?? null,
          status: windowStatus({ from, to }),
          period: exact ? null : period,
          max: null,
        },
      ],
    }
  },
}
