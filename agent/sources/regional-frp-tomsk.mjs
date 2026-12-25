import { createRegionalFrpSource } from './regional-frp.mjs'

const operator = 'Фонд развития промышленности Томской области'

export default createRegionalFrpSource('regional-frp-tomsk', operator, [
  {
    region: 'Томская область',
    operator,
    aliases: ['НО «ФРПТО»'],
    url: 'https://frpto.ru/support/',
    yearly: true,
    cards: 'a[href*="ELEMENT_ID="]',
    heading: '.content h1',
    content: '.content_zone .content',
  },
])
