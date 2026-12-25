import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { fixture } from './fixture.mjs'

test('Каталог, профили, сессии, заявки, изоляция, запись и восстановление доступа', async (t) => {
  const app = await fixture()
  t.after(() => app.close())
  let origin = app.origin
  const alice = {},
    bob = {},
    second = {}
  async function request(client, path = '/session', body, code = 200, headers = {}) {
    const res = await fetch(origin + '/api' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        'x-grantbrain': '1',
        'x-account-id': String(client.id ?? ''),
        origin,
        cookie: client.cookie || '',
        ...headers,
      },
      body: JSON.stringify(body),
    })
    const state = await res.json()
    assert.equal(res.status, code, path + ' ' + (state.error || ''))
    if (res.headers.has('set-cookie')) {
      const cookie = res.headers.get('set-cookie')
      assert.match(cookie, /HttpOnly/)
      assert.match(cookie, /SameSite=Lax/)
      client.cookie = cookie.split(';')[0]
    }
    if (state.user) client.id = state.user.id
    assert(!JSON.stringify(state).includes('password_hash'))
    return state
  }
  const { items, feeds, regions, runs } = await request({}, '/catalog')
  assert(items.length && feeds.length && regions.length, 'Каталог не загружен')
  assert.equal(runs.length, 0)
  assert.deepEqual(Object.keys(feeds[0]).sort(), ['id', 'name', 'secondary', 'url'])
  assert.equal(new Set(items.map((p) => p.id)).size, items.length)
  const sources = new Map(feeds.map((f) => [f.id, f]))
  for (const program of items) {
    const source = sources.get(program.source)
    assert(source && program.id && program.title && program.type, 'Неполная карточка программы')
    assert.equal(new URL(program.url).protocol, 'https:')
    assert.equal(new URL(program.sourceUrl ?? source.url).protocol, 'https:')
    if (source.secondary) {
      if (program.status === 'open') {
        assert(program.official && sources.get(program.official.source)?.secondary === 0)
        assert(program.deadline)
      }
      assert(program.sourceUrl && program.sourceUrl !== program.url)
    }
  }
  const canStart = (p) => ['open', 'upcoming', 'unknown'].includes(p.status)
  const available = items.filter(canStart)
  assert(available.length, 'Нет актуальных программ для проверки заявок. Обновите каталог.')
  const capped = available.find((p) => p.max !== null)
  const uncapped = available.find((p) => p.max === null)
  const unavailable = items.find((p) => !canStart(p))
  const { id: programId, max } = capped ?? uncapped
  const creds = { email: 'alice@example.org', password: randomUUID(), name: 'Анна Ким' }
  assert.equal((await request(alice)).user, null)
  await request(alice, '/profile', { name: 'Иван' }, 401)
  await request(alice, '/register', creds, 403, { origin: 'https://unrelated.example' })
  await request(alice, '/register', { ...creds, password: 'short' }, 400)
  assert.deepEqual((await request(alice, '/register', creds)).applications, [])
  await request(bob, '/register', { ...creds, email: ' ALICE@example.org ' }, 409)
  await request(bob, '/register', { ...creds, email: 'bob@example.org', name: 'Илья Иванов' })
  await request(alice, '/profile', { name: 'Анна Ким', region: 'Казань', company: 'Кофе' })
  await request(alice, '/favorites', { programId, saved: true })
  const draft = {
    programId,
    title: 'План развития производства',
    amount: max ?? 0,
    status: 'draft',
    description: 'Разработка и испытания прототипа оборудования',
  }
  await request(alice, '/applications', { ...draft, amount: -1 }, 400)
  if (capped) {
    await request(alice, '/applications', { ...draft, amount: capped.max + 1 }, 400)
    await request(alice, '/applications', { ...draft, status: 'review', amount: 0 }, 400)
  }
  if (unavailable)
    await request(alice, '/applications', { ...draft, programId: unavailable.id, amount: 0 }, 409)
  if (uncapped && capped) {
    const free = { ...draft, programId: uncapped.id, amount: 0, status: 'review' }
    const { applications } = await request(alice, '/applications', free)
    assert.equal(applications[0].amount, 0)
    await request(alice, '/applications/withdraw', { programId: uncapped.id })
    await request(alice, '/applications/delete', { programId: uncapped.id })
  }
  const saved = await request(alice, '/applications', draft)
  assert.equal(saved.applications[0].status, 'draft')
  await request(bob, '/applications/delete', { programId, userId: alice.id }, 409)
  await request(alice, '/applications', { ...draft, status: 'review' })
  await request(alice, '/applications', draft, 409)
  await request(bob, '/applications/withdraw', { programId }, 409)
  const slot = { day: 13, time: '12:30' }
  await request(alice, '/booking', slot, 409)
  const b = await request(bob)
  assert.equal(b.booking, null)
  assert.deepEqual(b.saved, [])
  assert.deepEqual(b.applications, [])
  assert.deepEqual(b.busySlots, [])
  assert(!JSON.stringify(b).includes(creds.email))
  assert.equal((await fetch(origin + '/data/grantbrain.sqlite')).status, 404)
  origin = await app.restart()
  const a = await request(alice)
  assert.deepEqual(a.saved, [programId])
  assert.equal(a.user.company, 'Кофе')
  assert.equal(a.applications[0].programId, programId)
  assert.equal(a.applications[0].amount, draft.amount)
  assert.equal(a.applications[0].status, 'review')
  assert.equal(a.booking, null)
  await request(alice, '/applications/withdraw', { programId })
  await request(alice, '/applications/delete', { programId })
  await request(alice, '/booking/cancel', {})
  await request(bob, '/booking', slot, 409)
  assert((await request(alice, '/notices/read', {})).notices.every((n) => n.seen))
  await request(second, '/login', creds)
  const discarded = (await request(alice, '/recovery-code', { currentPassword: creds.password }))
    .recoveryCode
  assert(discarded)
  const replacement = randomUUID()
  await request(alice, '/password', { currentPassword: 'wrong', password: replacement }, 400)
  await request(alice, '/password', { currentPassword: creds.password, password: replacement })
  assert.equal((await request(second)).user, null)
  await request(second, '/login', creds, 401)
  await request(second, '/login', { ...creds, password: replacement })
  const copy = { ...second }
  await request(second, '/logout', {})
  assert.equal((await request(copy)).user, null)
  assert.equal((await request(alice)).user.id, alice.id)
  const reset = { email: creds.email, password: randomUUID(), code: discarded }
  await request(second, '/recover', reset, 401)
  await request(alice, '/recovery-code', { currentPassword: 'bad' }, 400)
  const prev = (await request(alice, '/recovery-code', { currentPassword: replacement })).recoveryCode
  const code = (await request(alice, '/recovery-code', { currentPassword: replacement })).recoveryCode
  assert.match(code, /^(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/)
  assert(!('recoveryCode' in (await request(alice))))
  await request(second, '/recover', { ...reset, code: prev }, 401)
  await request(second, '/recover', { ...reset, code, email: 'bob@example.org' }, 401)
  const recovered = await request(second, '/recover', { ...reset, code: code.toLowerCase() })
  assert.equal(recovered.user.id, alice.id)
  assert.equal(recovered.user.recoveryIssuedAt, null)
  assert.equal((await request(alice)).user, null)
  await request(alice, '/recover', { ...reset, code }, 401)
  await request(alice, '/login', { ...creds, password: replacement }, 401)
  assert.deepEqual((await request(alice, '/login', { ...creds, password: reset.password })).saved, [
    programId,
  ])
})
