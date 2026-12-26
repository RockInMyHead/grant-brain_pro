import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicCatalog } from '../server/admin.mjs'
import { connect } from '../server/database.mjs'
import { snapshot } from '../server/registry.mjs'
import { matchSupport, regionCodeForName, regionName } from '../server/support-match.mjs'

const shop = { type: 'company', regionCode: '02', okved: '47.11', msp: 'micro' }
const bank = { type: 'company', regionCode: '77', okved: '64.19', msp: 'none' }

test('Справочник адресов ФНС отличает города от областей и нормализует названия', () => {
  for (const [name, code] of [
    ['г. Москва', '77'], ['Московская обл.', '50'], ['Г САНКТ-ПЕТЕРБУРГ', '78'],
    ['обл Ленинградская', '47'], ['Татарстан Респ', '16'], ['Республика Татарстан (Татарстан)', '16'],
    ['Республика Алтай', '04'], ['Алтайский край', '22'], ['ХМАО — Югра', '86'],
    ['Кемеровская область', '42'], ['Чувашская Республика - Чувашия', '21'],
  ]) assert.equal(regionCodeForName(name), code)
  assert.equal(regionName(2), 'Республика Башкортостан')
  assert.equal(regionName('00'), null)
  assert.equal(regionName('constructor'), null)
  assert.equal(regionCodeForName('Регион неизвестен'), null)
  assert.equal(regionCodeForName(null), null)
})

// Minimal inputs for the rules, isolated from the production registry.
const rule = (eligibility, overrides = {}) => ({
  id: 'a', title: 'Поддержка бизнеса', status: 'unknown', regions: ['Москва'],
  details: { eligibility }, ...overrides,
})
const ip = { type: 'ip', regionCode: '77', okved: '62.01', msp: 'small' }
const select = (item, profile = ip) => matchSupport(profile, { items: [item] })

test('Учитываются территория, статус приёма и форма бизнеса', () => {
  const local = rule('Только для ИП')
  assert.equal(select(local).length, 1)
  assert.equal(select(local, { ...ip, type: 'company' }).length, 0)
  assert.equal(select(rule('Только для юридических лиц')).length, 0)
  assert.equal(select(rule('Юридические лица и индивидуальные предприниматели')).length, 1)
  assert.equal(select(rule('Для школьников и студенческих команд')).length, 0)
  assert.equal(select(rule('Нужна регистрация', { regions: [] })).length, 0)
  assert.equal(select(local, { ...ip, regionCode: '50' }).length, 0)
  assert.equal(select(local, { ...ip, regionCode: null }).length, 0)
  assert.equal(select({ ...local, regions: ['Вся Россия'] }, { ...ip, regionCode: null }).length, 1)
  for (const status of ['archived', 'closed', 'stale']) assert.equal(select({ ...local, status }).length, 0)
})

test('Явный код ОКВЭД и его исключения важнее ключевых слов', () => {
  for (const text of [
    'ОКВЭД 62.01', 'По ОКВЭД 2: 62, 63', 'Только ОКВЭД 62, кроме 62.02',
    'ОКВЭД 62.02 или 62.01', 'Коды по ОКВЭД: 63.11, 62.01',
  ]) assert.match(select(rule(text))[0].reasons.join(' '), /указан ОКВЭД 62/, text)
  for (const text of [
    'ОКВЭД 62.02', 'ОКВЭД 62.01.1', 'Кроме ОКВЭД 62.01', 'Исключая ОКВЭД 62',
    'За исключением кодов ОКВЭД: 62.01, 63.11', 'ОКВЭД 62, кроме 62.01',
    'ОКВЭД 62.01 не допускается', 'Только ОКВЭД 62, за исключением ОКВЭД 62.01',
  ]) assert.deepEqual(select(rule(text)), [], text)
  assert.equal(select(rule('ОКВЭД 62.01'), { ...ip, okved: null }).length, 0)
  assert(!select(rule('Кроме ОКВЭД 56'))[0].reasons.some(r => r.includes('ОКВЭД 56')))
})

test('Неизвестную категорию МСП нельзя выдавать за подтверждённую', () => {
  const item = rule('Только для субъектов МСП')
  assert.equal(select(item, { ...ip, msp: 'none' }).length, 0)
  assert.equal(select(rule('Только для микропредприятий')).length, 0)
  assert.equal(select(rule('Субъекты малого предпринимательства'), { ...ip, msp: 'medium' }).length, 0)
  const [maybe] = select(item, { ...ip, msp: null })
  assert(!maybe.reasons.join(' ').includes('МСП'))
  assert(maybe.checks.join(' ').includes('реестр МСП'))
  assert(select(item)[0].reasons.join(' ').includes('Малое предприятие'))
})

test('При равном совпадении учитываются источник и приём, порядок стабилен', () => {
  const items = [
    rule('Для ИП', { id: 'b', source: 'index' }),
    rule('Для ИП', { id: 'c', source: 'fund' }),
    rule('Для ИП', { id: 'd', source: 'fund', status: 'open' }),
    rule('Для ИП', { id: 'a', source: 'index' }),
  ]
  const feeds = [{ id: 'index', secondary: 1 }, { id: 'fund', secondary: 0 }]
  const results = matchSupport(ip, { items, feeds })
  assert.deepEqual(results.map(r => r.id), ['d', 'c', 'a', 'b'])
  assert.deepEqual(results, matchSupport(ip, { items: items.toReversed(), feeds }))
  assert(results[1].checks.join(' ').includes('приём'))
})

test('Реальный текущий каталог — регионы, розница, банковская деятельность и ИП', () => {
  const db = connect(':memory:')
  let catalog
  try {
    catalog = publicCatalog(snapshot(db))
  } finally {
    db.close()
  }
  assert(catalog.regions.length >= 89)
  for (const { name } of catalog.regions) assert.equal(regionName(regionCodeForName(name)), name)
  const byId = new Map(catalog.items.map(p => [p.id, p]))
  for (const profile of [shop, bank, ip, { ...ip, regionCode: null }]) {
    const results = matchSupport(profile, catalog)
    assert.equal(new Set(results.map(r => r.id)).size, results.length)
    for (const { id, reasons, checks } of results) {
      const p = byId.get(id)
      assert(p.regions.includes('Вся Россия') || p.regions.includes(regionName(profile.regionCode)))
      assert(['open', 'upcoming', 'unknown'].includes(p.status))
      assert(reasons.length && checks.length)
      assert.doesNotMatch(p.title, /студен|школьн/i)
      if (profile === shop) assert.doesNotMatch(p.title, /лесно[мг]|производства технических|авиаци|промышленн/i)
      if (profile === bank) assert.doesNotMatch(p.title, /лизинговым компаниям|для МСП|лесной промышленности/i)
      if (profile.type === 'ip') assert.doesNotMatch(p.title, /Спринт 2\.0/)
    }
  }
})
