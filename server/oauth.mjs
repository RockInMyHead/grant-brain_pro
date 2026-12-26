import { randomBytes } from 'node:crypto'
import { check, HttpError, setSession, getToken } from './security.mjs'
import {
  createEmailToken,
  emailTokenHash,
  mailConfigured,
  publicOrigin,
  sendVerificationEmail,
} from './mail.mjs'
import { transaction } from './database.mjs'
import { addActivity } from './admin-dashboard.mjs'

const STATE_COOKIE = 'gb_oauth'

function cookieSecure() {
  return process.env.COOKIE_SECURE === '1' ? '; Secure' : ''
}

function setOauthCookie(res, value, maxAge) {
  const cookie =
    STATE_COOKIE +
    '=' +
    value +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
    maxAge +
    cookieSecure()
  const prev = res.getHeader('Set-Cookie')
  if (!prev) res.setHeader('Set-Cookie', cookie)
  else res.setHeader('Set-Cookie', [].concat(prev, cookie))
}

function readOauthCookie(req) {
  const match = new RegExp('(?:^|;\\s*)' + STATE_COOKIE + '=([^;]+)').exec(req.headers.cookie || '')
  return match ? decodeURIComponent(match[1]) : ''
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' })
  res.end()
}

function failRedirect(res, reason) {
  redirect(res, '/#/login?error=' + encodeURIComponent(reason))
}

export function yandexConfigured() {
  return Boolean(process.env.YANDEX_CLIENT_ID && process.env.YANDEX_CLIENT_SECRET)
}

function displayName(profile) {
  const raw = String(profile.real_name || profile.display_name || profile.first_name || '').trim()
  if (raw.length >= 2) return raw.slice(0, 80)
  return 'Пользователь'
}

async function yandexProfile(code, redirectUri) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: process.env.YANDEX_CLIENT_ID,
    client_secret: process.env.YANDEX_CLIENT_SECRET,
    redirect_uri: redirectUri,
  })
  const tokenRes = await fetch('https://oauth.yandex.ru/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15000),
  })
  const token = await tokenRes.json().catch(() => null)
  check(tokenRes.ok && token?.access_token, 'Не удалось получить доступ Яндекс ID.', 401)
  const infoRes = await fetch('https://login.yandex.ru/info?format=json', {
    headers: { Authorization: 'OAuth ' + token.access_token },
    signal: AbortSignal.timeout(15000),
  })
  const profile = await infoRes.json().catch(() => null)
  check(infoRes.ok && profile?.id, 'Не удалось прочитать профиль Яндекс ID.', 401)
  const email = String(profile.default_email || '')
    .trim()
    .toLowerCase()
  check(email.includes('@'), 'Яндекс не передал адрес почты. Разрешите доступ к email.', 400)
  return { id: String(profile.id), email, name: displayName(profile) }
}

function upsertYandexUser(db, profile) {
  const byYandex = db.prepare('SELECT id,email FROM users WHERE yandex_id=?').get(profile.id)
  if (byYandex) {
    const verifiedAt = byYandex.email === profile.email ? Date.now() : null
    db.prepare('UPDATE users SET email_verified=1,admin_verified_at=COALESCE(?,admin_verified_at) WHERE id=?')
      .run(verifiedAt, byYandex.id)
    return { id: byYandex.id, verifiedAt }
  }
  const verifiedAt = Date.now()
  const byEmail = db.prepare('SELECT id FROM users WHERE email=?').get(profile.email)
  if (byEmail) {
    db.prepare('UPDATE users SET yandex_id=?,email_verified=1,admin_verified_at=? WHERE id=?')
      .run(profile.id, verifiedAt, byEmail.id)
    return { id: byEmail.id, verifiedAt }
  }
  const created = db
    .prepare(
      'INSERT INTO users(name,email,password_hash,email_verified,yandex_id,admin_verified_at) VALUES(?,?,?,?,?,?)',
    )
    .run(profile.name, profile.email, 'oauth:' + randomBytes(32).toString('hex'), 1, profile.id, verifiedAt)
  return { id: created.lastInsertRowid, verifiedAt }
}

export async function handleAuthGet(db, req, res, path) {
  const url = new URL(req.url, 'http://' + req.headers.host)
  if (path === '/api/verify') {
    const hash = emailTokenHash(url.searchParams.get('token') || '')
    const result = transaction(db, () => {
      const row = hash
        ? db
            .prepare(
              'SELECT user_id,dashboard_requested FROM email_tokens WHERE token_digest=? AND purpose=? AND expires_at>?',
            )
            .get(hash, 'verify', Date.now())
        : null
      if (!row) return null
      const now = Date.now()
      db.prepare('UPDATE users SET email_verified=1,admin_verified_at=? WHERE id=?').run(now, row.user_id)
      db.prepare('DELETE FROM email_tokens WHERE user_id=? AND purpose=?').run(row.user_id, 'verify')
      addActivity(db, row.user_id, 'verify')
      setSession(db, res, row.user_id, getToken(req), now)
      return row
    })
    if (!result) return failRedirect(res, 'verify')
    return redirect(res, result.dashboard_requested ? '/admin' : '/#/account')
  }

  if (path === '/api/auth/yandex') {
    if (!yandexConfigured()) return failRedirect(res, 'yandex-config')
    const state = randomBytes(16).toString('hex')
    const next = url.searchParams.get('next') || '/account'
    setOauthCookie(res, state + ':' + encodeURIComponent(next), 600)
    const redirectUri = publicOrigin(req) + '/api/auth/yandex/callback'
    const target = new URL('https://oauth.yandex.ru/authorize')
    target.searchParams.set('response_type', 'code')
    target.searchParams.set('client_id', process.env.YANDEX_CLIENT_ID)
    target.searchParams.set('redirect_uri', redirectUri)
    target.searchParams.set('state', state)
    target.searchParams.set('force_confirm', 'yes')
    return redirect(res, target.href)
  }

  if (path === '/api/auth/yandex/callback') {
    try {
      check(yandexConfigured(), 'Вход через Яндекс не настроен.', 503)
      const cookie = readOauthCookie(req)
      const [state, nextRaw] = cookie.split(':')
      check(state && url.searchParams.get('state') === state, 'Сессия Яндекс ID устарела.', 401)
      const code = url.searchParams.get('code')
      check(code, 'Яндекс не подтвердил вход.', 401)
      const profile = await yandexProfile(code, publicOrigin(req) + '/api/auth/yandex/callback')
      transaction(db, () => {
        const { id, verifiedAt } = upsertYandexUser(db, profile)
        addActivity(db, id, 'login')
        setSession(db, res, id, getToken(req), verifiedAt)
      })
      setOauthCookie(res, '', 0)
      const next = decodeURIComponent(nextRaw || '/account')
      const safe = /^\/(account|applications|booking|confirmation|catalog|journal(?:\/[a-z0-9-]+)?|admin)(\?[^#]*)?$/.test(next)
        ? next
        : '/account'
      return redirect(res, safe === '/admin' || safe.startsWith('/admin?') ? safe : '/#' + safe)
    } catch (e) {
      setOauthCookie(res, '', 0)
      if (e instanceof HttpError) return failRedirect(res, 'yandex')
      console.error('Yandex OAuth', e.code ?? e.name)
      return failRedirect(res, 'yandex')
    }
  }

  throw new HttpError('Раздел не найден.', 404)
}

export async function issueVerification(db, req, userId, email, { dashboard = false } = {}) {
  const { token, hash } = createEmailToken()
  transaction(db, () => {
    db.prepare('DELETE FROM email_tokens WHERE user_id=? AND purpose=?').run(userId, 'verify')
    db.prepare(
      'INSERT INTO email_tokens(token_digest,user_id,purpose,expires_at,dashboard_requested) VALUES(?,?,?,?,?)',
    ).run(hash, userId, 'verify', Date.now() + 24 * 60 * 60 * 1000, Number(dashboard))
  })
  if (!mailConfigured()) {
    db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(userId)
    return { sent: false, autoVerified: true }
  }
  await sendVerificationEmail(req, email, token)
  return { sent: true, autoVerified: false }
}
