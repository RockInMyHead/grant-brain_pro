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
  const byYandex = db.prepare('SELECT id FROM users WHERE yandex_id=?').get(profile.id)
  if (byYandex) {
    db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(byYandex.id)
    return byYandex.id
  }
  const byEmail = db.prepare('SELECT id FROM users WHERE email=?').get(profile.email)
  if (byEmail) {
    db.prepare('UPDATE users SET yandex_id=?, email_verified=1 WHERE id=?').run(profile.id, byEmail.id)
    return byEmail.id
  }
  const created = db
    .prepare(
      'INSERT INTO users(name,email,password_hash,email_verified,yandex_id) VALUES(?,?,?,?,?)',
    )
    .run(profile.name, profile.email, 'oauth:' + randomBytes(32).toString('hex'), 1, profile.id)
  return created.lastInsertRowid
}

export async function handleAuthGet(db, req, res, path) {
  const url = new URL(req.url, 'http://' + req.headers.host)
  if (path === '/api/verify') {
    const hash = emailTokenHash(url.searchParams.get('token') || '')
    const row = hash
      ? db
          .prepare(
            'SELECT user_id FROM email_tokens WHERE token_digest=? AND purpose=? AND expires_at>?',
          )
          .get(hash, 'verify', Date.now())
      : null
    if (!row) return failRedirect(res, 'verify')
    transaction(db, () => {
      db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(row.user_id)
      db.prepare('DELETE FROM email_tokens WHERE user_id=? AND purpose=?').run(row.user_id, 'verify')
    })
    setSession(db, res, row.user_id, getToken(req))
    return redirect(res, '/#/account')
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
      const id = transaction(db, () => upsertYandexUser(db, profile))
      setOauthCookie(res, '', 0)
      setSession(db, res, id, getToken(req))
      const next = decodeURIComponent(nextRaw || '/account')
      const safe = /^\/(account|applications|booking|confirmation|catalog|sources)(\?[^#]*)?$/.test(next)
        ? next
        : '/account'
      return redirect(res, '/#' + safe)
    } catch (e) {
      setOauthCookie(res, '', 0)
      if (e instanceof HttpError) return failRedirect(res, 'yandex')
      console.error('Yandex OAuth', e.code ?? e.name)
      return failRedirect(res, 'yandex')
    }
  }

  throw new HttpError('Раздел не найден.', 404)
}

export async function issueVerification(db, req, userId, email) {
  const { token, hash } = createEmailToken()
  db.prepare('DELETE FROM email_tokens WHERE user_id=? AND purpose=?').run(userId, 'verify')
  db.prepare(
    'INSERT INTO email_tokens(token_digest,user_id,purpose,expires_at) VALUES(?,?,?,?)',
  ).run(hash, userId, 'verify', Date.now() + 24 * 60 * 60 * 1000)
  if (!mailConfigured()) {
    db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(userId)
    return { sent: false, autoVerified: true }
  }
  await sendVerificationEmail(req, email, token)
  return { sent: true, autoVerified: false }
}
