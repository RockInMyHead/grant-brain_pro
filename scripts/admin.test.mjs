import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start } from '../server/index.mjs'
import { connect } from '../server/database.mjs'
import { hashPassword, setSession } from '../server/security.mjs'
import { createEmailToken } from '../server/mail.mjs'

const ownerEmail = 'owner@example.test'
const pendingEmail = 'pending@example.test'
const visitor = { email: 'visitor@example.test', name: 'Алёна Смирнова', password: randomUUID() }
const legacyAt = '2000-01-01 00:00:00'
const legacyCount = 16

function setEnvironment(t, values) {
  for (const [name, value] of Object.entries(values)) {
    const previous = process.env[name]
    if (value == null) delete process.env[name]
    else process.env[name] = value
    t.after(() => {
      if (previous == null) delete process.env[name]
      else process.env[name] = previous
    })
  }
}

function unverifiedCookie(db, id) {
  const headers = new Map()
  setSession(db, {
    getHeader: (name) => headers.get(name),
    setHeader: (name, value) => headers.set(name, value),
  }, id, '')
  return headers.get('Set-Cookie').split(';')[0]
}

async function seed(filename, password) {
  const db = connect(filename)
  try {
    const hash = await hashPassword(password)
    const create = db.prepare(`
      INSERT INTO users (name,email,password_hash,email_verified,created_at)
      VALUES (?,?,?,?,?)
    `)
    const owner = create.run('Администратор', ownerEmail, hash, 1, legacyAt).lastInsertRowid
    const pending = create.run('Без подтверждения', pendingEmail, hash, 0, legacyAt).lastInsertRowid
    for (let index = 0; index < legacyCount; index++) {
      create.run('Ранний пользователь ' + index, 'early-' + index + '@example.test', hash, 1, legacyAt)
    }
    const { token, hash: digest } = createEmailToken()
    db.prepare(`
      INSERT INTO email_tokens (token_digest,user_id,purpose,expires_at) VALUES (?,?,'verify',?)
    `).run(digest, owner, Date.now() + 60000)
    return { owner, token, pendingCookie: unverifiedCookie(db, pending) }
  } finally {
    db.close()
  }
}

function verifyPrivateData(body) {
  const fields = JSON.stringify(body)
  assert.doesNotMatch(fields, /password_hash|token_digest|code_digest|recoveryIssuedAt|yandex_id|scrypt-v1:/i)
  assert(!fields.includes(visitor.password))
}

test('Админка проверяет доступ, считает события и отдаёт список пользователей с фильтрами', async (t) => {
  setEnvironment(t, { ADMIN_EMAILS: ownerEmail + ',' + pendingEmail, SMTP_HOST: null })
  const folder = mkdtempSync(join(tmpdir(), 'grantbrain-admin-test-'))
  const filename = join(folder, 'accounts.sqlite')
  let server
  t.after(async () => {
    if (server?.listening) await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()))
    rmSync(folder, { recursive: true, force: true })
  })
  const password = randomUUID()
  const { owner, token, pendingCookie } = await seed(filename, password)
  server = start({ port: 0, filename, publicOrigin: '' })
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port

  async function request(path, { client = {}, body, status = 200 } = {}) {
    const response = await fetch(origin + '/api' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        cookie: client.cookie || '',
        ...(body ? { 'content-type': 'application/json', 'x-grantbrain': '1',
          'x-account-id': String(client.id ?? ''), origin } : {}),
      },
      body: body && JSON.stringify(body),
    })
    const data = await response.json()
    assert.equal(response.status, status, path + ' ' + (data.error ?? ''))
    if (path.startsWith('/admin/')) {
      assert.match(response.headers.get('cache-control') ?? '', /\bno-store\b/)
      assert.match(response.headers.get('x-robots-tag') ?? '', /\bnoindex\b/)
      verifyPrivateData(data)
      if (status !== 200) assert.deepEqual(Object.keys(data), ['error'])
    }
    if (data.user) client.id = data.user.id
    const cookie = response.headers.get('set-cookie')
    if (cookie) client.cookie = cookie.split(';')[0]
    return data
  }

  const paths = ['/admin/dashboard?days=7', '/admin/users', '/admin/seo', '/admin/seo?progress=1']
  for (const path of paths) {
    await request(path, { status: 401 })
    await request(path, { client: { cookie: pendingCookie }, status: 403 })
  }

  const member = {}, admin = {}
  await request('/register', { client: member, body: visitor })
  const ordinaryAdminLogin = await request('/login', { client: admin, body: { email: ownerEmail, password } })
  assert.equal(ordinaryAdminLogin.user.dashboardAdmin, false)
  for (const path of paths) {
    await request(path, { client: member, status: 403 })
    await request(path, { client: admin, status: 403 })
  }
  await request('/admin/seo', { status: 401, body: {} })
  await request('/admin/seo', { client: member, status: 403, body: {} })
  await request('/admin/seo', { client: admin, status: 403, body: {} })
  const previousSession = { cookie: admin.cookie }
  const confirmation = await fetch(origin + '/api/verify?token=' + encodeURIComponent(token), {
    redirect: 'manual', headers: { cookie: admin.cookie },
  })
  assert.equal(confirmation.status, 302)
  const confirmedCookie = confirmation.headers.get('set-cookie')
  assert(confirmedCookie)
  admin.cookie = confirmedCookie.split(';')[0]
  assert.equal((await request('/session', { client: admin })).user.dashboardAdmin, true)
  await request(paths[0], { client: previousSession, status: 401 })
  await request('/admin/seo', { client: previousSession, status: 401 })
  await request('/admin/seo', { client: admin, body: { url: 'https://example.test' }, status: 400 })
  const initialAudit = await request('/admin/seo', { client: admin })
  assert.equal(initialAudit.report, null)
  assert.equal(initialAudit.origin, null)
  assert.deepEqual(initialAudit.traffic.sources, [])
  assert.deepEqual(initialAudit.history, [])
  assert.deepEqual(await request('/admin/seo?progress=1', { client: admin }), { progress: null, error: null })

  const { items } = await request('/catalog')
  const program = items.find(p => ['open', 'upcoming', 'unknown'].includes(p.status))
  assert(program, 'Для проверки заявки нужна действующая запись реального каталога.')
  await request('/favorites', { client: member, body: { programId: program.id, saved: true } })
  await request('/applications', {
    client: member,
    body: { programId: program.id, title: 'План развития', description: '', amount: 0, status: 'draft' },
  })
  const readyAmount = program.max ? 1 : 0
  await request('/applications', {
    client: member,
    body: { programId: program.id, title: 'План развития', description: 'Описание проекта для тестового досье.',
      amount: readyAmount, status: 'review' },
  })

  const report = await request(paths[0], { client: admin })
  assert.equal(report.days, 7)
  assert.equal(report.timezone, 'Europe/Moscow')
  assert(Number.isFinite(Date.parse(report.trackingSince)))
  assert.equal(report.totals.users, legacyCount + 3)
  assert.equal(report.totals.verifiedUsers, legacyCount + 2)
  assert.equal(report.totals.activeUsers, 2)
  assert.equal(report.totals.applications, 1)
  assert.equal(report.totals.draftApplications, 0)
  assert.equal(report.totals.readyApplications, 1)
  assert.equal(report.series.length, 7)
  assert.equal(report.series.reduce((total, { registrations }) => total + registrations, 0), 1)
  assert(report.series.every(({ date }) => /^\d{4}-\d{2}-\d{2}$/.test(date)))
  const events = report.activity.filter(event => event.user.id === member.id)
  for (const kind of ['register', 'favorite_added', 'application_saved', 'application_ready']) {
    assert(events.some(event => event.kind === kind), 'В ленте отсутствует событие ' + kind)
  }
  assert(report.activity.some(event => event.user.id === owner && event.kind === 'login'))
  assert(report.activity.some(event => event.user.id === owner && event.kind === 'verify'))
  assert(report.activity.every(event => Number.isFinite(Date.parse(event.at))))

  const first = await request('/admin/users?page=1', { client: admin })
  const second = await request('/admin/users?page=2', { client: admin })
  assert.equal(first.pageSize, 15)
  assert.equal(first.total, legacyCount + 3)
  assert.equal(first.pages, 2)
  assert.equal(second.page, 2)
  assert.equal(first.items.length, first.pageSize)
  assert.equal(second.items.length, first.total - first.pageSize)
  assert.equal(new Set([...first.items, ...second.items].map(user => user.id)).size, first.total)
  const memberRow = first.items.find(user => user.id === member.id)
  assert(memberRow)
  assert.deepEqual(Object.keys(memberRow).sort(), [
    'applications', 'company', 'createdAt', 'email', 'emailVerified', 'favorites', 'id',
    'isAdmin', 'lastActiveAt', 'name', 'region',
  ])
  assert.equal(memberRow.applications, 1)
  assert.equal(memberRow.favorites, 1)
  assert(first.items.concat(second.items).some(user => user.id === owner && user.isAdmin))

  const filtered = await request('/admin/users?q=' + encodeURIComponent('АЛЁНА'), { client: admin })
  assert.equal(filtered.total, 1)
  assert.equal(filtered.items[0].email, visitor.email)
  assert(filtered.items[0].lastActiveAt)
  const pending = await request('/admin/users?status=unverified', { client: admin })
  assert.equal(pending.total, 1)
  assert.equal(pending.items[0].email, pendingEmail)
  assert.equal(pending.items[0].emailVerified, false)
  const verified = await request('/admin/users?status=verified', { client: admin })
  assert.equal(verified.total, legacyCount + 2)

  // A password login creates a separate session and cannot inherit the dashboard privilege.
  const newSession = {}
  const nextLogin = await request('/login', { client: newSession, body: { email: ownerEmail, password } })
  assert.equal(nextLogin.user.dashboardAdmin, false)
  for (const path of paths) await request(path, { client: newSession, status: 403 })
})
