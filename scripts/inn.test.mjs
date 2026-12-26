import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromDirectory, fromMsp, validateInn } from '../server/inn.mjs'
import { fixture } from './fixture.mjs'

test('Проверка ИНН организации и обеих контрольных цифр ИП', () => {
  assert.equal(validateInn(' 0231 009 032 '), '0231009032')
  assert.equal(validateInn('7707083893'), '7707083893')
  const valid = '770300584079'
  assert.equal(validateInn(valid), valid)
  for (const value of [null, 7707083893, {}, '', '0000000000', '000000000000', '0231009031',
    '77а7083893', '77030058407', valid.slice(0, -1) + '8', valid.slice(0, -2) + '89']) {
    assert.throws(() => validateInn(value), { status: 400 })
  }
})

// Only public fields needed for parsing. No contact details or records in the program catalog.
test('ФНС — точный ИНН, активность записи, тип бизнеса и минимальный ответ', () => {
  const row = { inn: '0231009032', is_active: 1, category: 1, regioncode: '02', nptype: 'UL', okved1: '47.11' }
  const parse = changes => fromMsp({ data: [{ ...row, ...changes }] }, row.inn)
  assert.equal(parse({}).region, 'Республика Башкортостан')
  assert.equal(parse({}).msp, 'micro')
  assert.equal(parse({ regioncode: undefined }).region, null)
  assert.equal(parse({ inn: '7707083893' }), null)
  assert.equal(parse({ is_active: 0 }), null)
  assert.equal(parse({ nptype: 'IP' }), null)
  assert.equal(fromMsp({ rowCount: 0 }, row.inn), null)
  assert.throws(() => fromMsp({}, row.inn), { status: 503 })
  const ip = { inn: '770300584079', nptype: 'IP', is_active: 1, category: 1, regioncode: '77', okved1: '63.11' }
  const profile = fromMsp({ data: [ip] }, ip.inn)
  assert.equal(profile.name, 'Индивидуальный предприниматель')
  assert.equal(profile.type, 'ip')
  assert(!JSON.stringify(profile).includes(ip.inn))
})

test('Прозрачный бизнес — только действующие записи, неизвестный статус МСП не подменяется', () => {
  const bank = { inn: '7707083893', sulst_ex: '10', regionname: 'ГОРОД ФЕДЕРАЛЬНОГО ЗНАЧЕНИЯ МОСКВА', okved2main: '64.19' }
  const parse = changes => fromDirectory({ ul: { data: [{ ...bank, ...changes }] } }, bank.inn, null)
  assert.equal(parse({}).region, 'Москва')
  assert.equal(parse({}).msp, null)
  assert.equal(parse({ sulst_ex: '50' }), null)
  assert.equal(parse({ pr_liq: 1 }), null)
  assert.equal(parse({ inn: '0231009032' }), null)
  assert.throws(() => parse({ invalid: '1' }), { status: 422 })
  assert.throws(() => fromDirectory({}, bank.inn, null), { status: 503 })
  const inn = '770300584079'
  assert.equal(fromDirectory({ ip: { data: [{ inn, pr_sipst: '1' }] } }, inn, 'none'), null)
})

test('Поиск по ИНН работает только через POST, проверяет источник запроса и не кэширует ответы', async t => {
  const app = await fixture()
  t.after(() => app.close())
  const endpoint = app.origin + '/api/support/by-inn'
  assert.equal((await fetch(endpoint)).status, 405)
  const post = async (body, status, origin = app.origin) => {
    const r = await fetch(endpoint, {
      method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-grantbrain': '1' },
      body: JSON.stringify(body),
    })
    assert.equal(r.status, status)
    assert.equal(r.headers.get('x-robots-tag'), 'noindex')
    assert.equal(r.headers.get('cache-control'), 'no-store')
    assert.doesNotMatch(await r.text(), /\d{10}/)
  }
  await post({ inn: '0231009032' }, 403, 'https://other.example')
  await post({ inn: '0231009032', region: 'Москва' }, 400)
  await post({ inn: '0231009031' }, 400)
  await post({ inn: '000000000000' }, 400)
})
