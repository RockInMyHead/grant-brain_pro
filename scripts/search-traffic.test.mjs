import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { createSearchTraffic, newVisitorToken, validVisitorToken, visitorCookie, visitorToken } from '../server/search-traffic.mjs'

function visit(referer, headers = {}) {
  return {
    method: 'GET',
    headers: { referer, 'user-agent': 'Mozilla/5.0', ...headers },
  }
}

test('Cookie посетителя остаётся действительной при обновлении страницы', () => {
  const now = 1_800_000_000_000
  const fresh = newVisitorToken(now)
  const recent = newVisitorToken(now - 3_600_000)
  const expired = newVisitorToken(now - 31 * 86_400_000)
  assert.equal(validVisitorToken({ cookie: 'gb_visitor=' + fresh }, now), fresh)
  assert.equal(validVisitorToken({ cookie: 'gb_visitor=' + recent }, now), recent)
  assert.equal(validVisitorToken({ cookie: 'gb_visitor=' + expired }, now), undefined)
  assert.equal(validVisitorToken({ cookie: 'x=1' }, now), undefined)
})

test('Уникальные пользователи за день считаются по cookie визита', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const traffic = createSearchTraffic(db)
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const a = '01234567abcdef0123456789abcdef01'
  const b = '01234567abcdef0123456789abcdef02'
  assert.equal(visitorToken({ cookie: 'foo=1; gb_visitor=' + a + '; bar=2' }), a)
  assert.equal(visitorToken({ cookie: 'gb_visitor=not-a-token' }), undefined)
  assert.match(visitorCookie(a), /^gb_visitor=01234567abcdef/)
  traffic.record(visit('https://ya.ru/', { cookie: 'gb_visitor=' + a }))
  traffic.record(visit('https://ya.ru/', { cookie: 'gb_visitor=' + a }))
  traffic.record(visit('https://ya.ru/', { cookie: 'gb_visitor=' + b }))
  assert.equal(traffic.report().visitors, 2)
  assert.equal(traffic.report().total, 3)
  assert.equal(traffic.report().innLookups, 0)
  traffic.recordInnLookup()
  traffic.recordInnLookup()
  assert.equal(traffic.report().innLookups, 2)
  assert.equal(traffic.report().total, 3)
})

test('Переходы из поиска и ИИ агрегируются без URL, запросов и данных пользователя', t => {
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const traffic = createSearchTraffic(db)
  assert.deepEqual(traffic.report().sources, [])
  traffic.record(visit('https://www.google.ru/search?q=private-query', { cookie: 'session=private-cookie' }))
  traffic.record(visit('https://GOOGLE.com/'))
  traffic.record(visit('https://chatgpt.com/c/private-conversation'))
  traffic.record(visit('https://chat.openai.com/'))
  traffic.record(visit('https://gemini.google.com/'))
  traffic.record(visit('https://ya.ru/'))
  traffic.record(visit('https://alice.yandex.ru/'))
  const { total, visitors, sources } = traffic.report()
  assert.equal(total, 7)
  assert.equal(visitors, 0)
  assert.equal(sources.length, 5)
  assert.deepEqual(Object.fromEntries(sources.map(s => [s.name, [s.group, s.count]])), {
    Google: ['search', 2],
    Яндекс: ['search', 1],
    ChatGPT: ['ai', 2],
    Gemini: ['ai', 1],
    Алиса: ['ai', 1],
  })
  const rows = db.prepare('SELECT * FROM search_traffic').all()
  assert.equal(rows.length, 5)
  assert.deepEqual(Object.keys(rows[0]), ['date', 'source', 'count'])
  assert.doesNotMatch(JSON.stringify(rows), /private|https?|session/i)
  const visits = db.prepare('SELECT * FROM site_visits').all()
  assert.equal(visits.length, 1)
  assert.deepEqual(visits[0].count, 7)
})

test('Не учитываются неизвестные хосты, боты, предварительная загрузка и фоновые запросы', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const traffic = createSearchTraffic(db)
  for (const url of [
    undefined, 'yandex.ru', 'https://', 'https:///google.com', 'ftp://bing.com/',
    'https://notgoogle.com/', 'https://chatgpt.com.example.test/', 'https://example.test/?q=chatgpt.com',
    'https://yandex.ru@example.test/', 'https://example.test@bing.com/', 'https://bing.com:8000/',
    'https://mail.google.com/', 'https://disk.yandex.ru/', 'https://grantbrain.ru/',
  ]) traffic.record(visit(url))
  assert.deepEqual(traffic.report().sources, [])
  assert.equal(traffic.report().total, 14)
  for (const agent of ['Googlebot/2.1', 'YandexBot/3.0', 'OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'PerplexityBot']) {
    traffic.record(visit('https://yandex.ru/', { 'user-agent': agent }))
  }
  const ref = 'https://yandex.ru/'
  for (const extra of [
    { purpose: 'prefetch' }, { 'sec-purpose': 'prefetch;prerender' }, { 'x-moz': 'prefetch' },
    { 'sec-fetch-dest': 'iframe' }, { 'sec-fetch-mode': 'cors' },
  ]) traffic.record(visit(ref, extra))
  traffic.record({ ...visit(ref), method: 'HEAD' })
  assert.equal(traffic.report().total, 14)
  assert.deepEqual(traffic.report().sources, [])
  traffic.record({ method: 'GET', headers: { 'user-agent': 'Mozilla/5.0' } })
  assert.equal(traffic.report().total, 15)
  assert.deepEqual(traffic.report().sources, [])
})

test('Скользящие 30 дней по Москве и начало замеров сохраняются при перезапуске', t => {
  const folder = mkdtempSync(join(tmpdir(), 'grantbrain-search-'))
  const path = join(folder, 'traffic.sqlite')
  let db = new DatabaseSync(path)
  t.after(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const since = '2026-12-31T20:59:59.999Z'
  let now = Date.parse(since)
  t.mock.method(Date, 'now', () => now)
  let traffic = createSearchTraffic(db)
  traffic.record(visit('https://www.perplexity.ai/'))
  traffic.recordInnLookup()
  now += 1
  traffic.record(visit('https://www.perplexity.ai/'))
  assert.equal(db.prepare('SELECT count(*) AS n FROM search_traffic').get().n, 2)
  db.close()
  db = new DatabaseSync(path)
  traffic = createSearchTraffic(db)
  now = Date.parse('2027-01-29T20:59:59.999Z')
  assert.deepEqual(traffic.report(), {
    since, days: 30, total: 2, visitors: 0, innLookups: 1, sources: [{ name: 'Perplexity', group: 'ai', count: 2 }],
  })
  now += 1
  assert.deepEqual(traffic.report().sources, [{ name: 'Perplexity', group: 'ai', count: 1 }])
  assert.equal(traffic.report().total, 1)
  assert.equal(traffic.report().innLookups, 0)
  now += 86_400_000
  assert.deepEqual(traffic.report().sources, [])
  assert.equal(traffic.report().total, 0)
  traffic.record(visit('https://claude.ai/'))
  traffic.recordInnLookup()
  assert.equal(db.prepare('SELECT count(*) AS n FROM search_traffic').get().n, 1)
  assert.equal(traffic.report().total, 1)
  assert.equal(traffic.report().innLookups, 1)
})
