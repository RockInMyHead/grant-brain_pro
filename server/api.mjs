import { validateInn, lookupBusiness } from './inn.mjs'
import { matchSupport } from './support-match.mjs'
import { snapshot } from './registry.mjs'
import { change, state, transaction, userFor } from './database.mjs'
import { issueVerification } from './oauth.mjs'
import { isAdmin, isDashboardAdmin, publicCatalog } from './admin.mjs'
import { addActivity, dashboard, dashboardUsers } from './admin-dashboard.mjs'
import { mailConfigured } from './mail.mjs'
import {
  check,
  emailAddress,
  field,
  getToken,
  hashPassword,
  matches,
  setSession,
  makeLimiter,
  createRecoveryCode,
  recoveryHash,
} from './security.mjs'

async function readBody(req) {
  check(
    req.headers['content-type']?.split(';')[0].trim() === 'application/json',
    'Требуется JSON.',
    415,
  )
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    check(size <= 32768, 'Слишком большой запрос.', 413)
    chunks.push(chunk)
  }
  let parsed
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    check(false, 'Проверьте формат запроса.')
  }
  check(parsed && typeof parsed === 'object' && !Array.isArray(parsed), 'Ожидается объект JSON.')
  return parsed
}

// Must run in the caller's transaction. Password changes revoke all other access.
function replacePassword(db, res, id, hash, token, verifiedSessionAt = null) {
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hash, id)
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(id)
  db.prepare('DELETE FROM recovery_codes WHERE user_id=?').run(id)
  db.prepare('INSERT INTO notices(user_id,message,path) VALUES(?,?,?)').run(
    id,
    'Пароль изменён. Другие сеансы завершены. При необходимости создайте новый код восстановления.',
    '/account',
  )
  setSession(db, res, id, token, verifiedSessionAt)
  return state(db, id, verifiedSessionAt)
}

export function api(db, searchAdmin) {
  const limit = makeLimiter()
  return async (req, res, path) => {
    // Retired clients must not prompt for login or retry writes to a removed resource.
    check(!/^\/applications(?:\/|$)/.test(path), 'Раздел не найден.', 404)
    const token = getToken(req)
    if (req.method === 'GET' && path === '/catalog') {
      db.exec('BEGIN')
      try {
        const result = snapshot(db)
        db.exec('COMMIT')
        return isAdmin(userFor(db, token)) ? result : publicCatalog(result)
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
    if (req.method === 'GET' && path === '/session') {
      const user = userFor(db, token)
      return state(db, user?.id, user?.session_verified_at)
    }
    if (path === '/admin/dashboard' || path === '/admin/users' ||
        (path === '/admin/seo' && req.method !== 'POST')) {
      check(req.method === 'GET', 'Метод не поддерживается.', 405)
      return transaction(db, () => {
        const user = userFor(db, token)
        check(user, 'Войдите в аккаунт, чтобы продолжить.', 401)
        check(isDashboardAdmin(user), 'Доступ к админке ограничен.', 403)
        const separator = req.url.indexOf('?')
        const query = new URLSearchParams(separator < 0 ? '' : req.url.slice(separator + 1))
        if (path === '/admin/seo') {
          return query.get('progress') === '1' ? searchAdmin.status() : searchAdmin.read()
        }
        return path === '/admin/dashboard' ? dashboard(db, query) : dashboardUsers(db, query)
      }, { readOnly: true })
    }
    check(req.method === 'POST', 'Метод не поддерживается.', 405)
    check(
      (req.headers.origin === 'http://' + req.headers.host ||
        req.headers.origin === 'https://' + req.headers.host) &&
        req.headers['x-grantbrain'] === '1',
      'Недопустимый источник запроса.',
      403,
    )
    const body = await readBody(req)
    const ip = req.socket.remoteAddress
    const user = userFor(db, token)
    if (path === '/support/by-inn') {
      check(Object.keys(body).length === 1, 'Укажите только ИНН.')
      const inn = validateInn(body.inn)
      limit('support:' + (user ? 'account:' + user.id : 'guest:' + ip), 30)
      // Never hold an SQLite transaction during network I/O.
      const business = await lookupBusiness(inn)
      searchAdmin.recordInnLookup()
      const catalog = transaction(db, () => publicCatalog(snapshot(db)), { readOnly: true })
      const matches = matchSupport(business.profile, catalog)
      return { ...business, matches }
    }
    if (path === '/login' || path === '/register' || path === '/recover' || path === '/verify/resend') {
      limit('auth:' + ip, 40)
      const email = emailAddress(body.email)
      limit('email:' + ip + ':' + email, 12)
      if (path === '/verify/resend') {
        if (body.dashboard === true) {
          check(user, 'Войдите в аккаунт, чтобы продолжить.', 401)
          check(isAdmin(user) && user.email === email, 'Доступ к админке ограничен.', 403)
          check(mailConfigured(), 'Отправка писем не настроена. Войдите через Яндекс ID.', 503)
          try {
            await issueVerification(db, req, user.id, email, { dashboard: true })
          } catch (e) {
            console.error('Dashboard verification mail', e.code ?? e.name)
            check(false, 'Не удалось отправить письмо подтверждения. Повторите попытку.', 503)
          }
          return state(db, user.id, user.session_verified_at)
        }
        const account = db.prepare('SELECT id,email_verified FROM users WHERE email=?').get(email)
        if (account && !account.email_verified) {
          try {
            await issueVerification(db, req, account.id, email)
          } catch (e) {
            console.error('Verification mail', e.code ?? e.name)
            check(false, 'Не удалось отправить письмо подтверждения. Повторите попытку.', 503)
          }
        }
        return { ...state(db, null), pendingVerification: email }
      }
      if (path === '/recover') {
        const digest = recoveryHash(body.code)
        const account = db
          .prepare(
            `SELECT u.id FROM users u JOIN recovery_codes r ON u.id=r.user_id
          WHERE u.email=? AND r.code_digest=?`,
          )
          .get(email, digest)
        const message = 'Неверная почта или код восстановления.'
        check(account, message, 401)
        const hash = await hashPassword(body.password)
        return transaction(db, () => {
          // The code could have been used or replaced while hashing the new password.
          check(
            db
              .prepare('SELECT 1 FROM recovery_codes WHERE user_id=? AND code_digest=?')
              .get(account.id, digest),
            message,
            401,
          )
          db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(account.id)
          return replacePassword(db, res, account.id, hash, token)
        })
      }
      if (path === '/register') {
        const name = field(body.name, 2, 80, 'Укажите имя длиной от 2 до 80 символов.')
        const hash = await hashPassword(body.password)
        const existing = db.prepare('SELECT id,email_verified FROM users WHERE email=?').get(email)
        if (existing?.email_verified) check(false, 'Этот адрес уже зарегистрирован. Войдите в аккаунт.', 409)
        let id = existing?.id
        if (existing && !existing.email_verified) {
          db.prepare('UPDATE users SET name=?, password_hash=? WHERE id=?').run(name, hash, existing.id)
        } else {
          const created = db
            .prepare('INSERT INTO users(name,email,password_hash,email_verified) VALUES(?,?,?,0)')
            .run(name, email, hash)
          id = created.lastInsertRowid
        }
        try {
          const issued = await issueVerification(db, req, id, email)
          if (issued.autoVerified) {
            setSession(db, res, id, token)
            return state(db, id)
          }
        } catch (e) {
          console.error('Verification mail', e.code ?? e.name)
          check(false, 'Не удалось отправить письмо подтверждения. Повторите попытку.', 503)
        }
        return { ...state(db, null), pendingVerification: email }
      }
      const account = db.prepare('SELECT id,password_hash,email_verified FROM users WHERE email=?').get(email)
      const valid =
        Boolean(account?.password_hash?.startsWith('scrypt-v1:')) &&
        (await matches(body.password, account?.password_hash))
      check(valid && account, 'Неверная почта или пароль.', 401)
      if (!account.email_verified) {
        try {
          await issueVerification(db, req, account.id, email)
        } catch (e) {
          console.error('Verification mail', e.code ?? e.name)
        }
        check(false, 'Подтвердите почту. Мы отправили письмо со ссылкой.', 403)
      }
      return transaction(db, () => {
        check(
          db
            .prepare('SELECT 1 FROM users WHERE id=? AND password_hash=?')
            .get(account.id, account.password_hash),
          'Пароль изменился. Войдите заново.',
          401,
        )
        addActivity(db, account.id, 'login')
        setSession(db, res, account.id, token)
        return state(db, account.id)
      })
    }
    if (path === '/logout') {
      setSession(db, res, null, token)
      return state(db, null)
    }
    check(user, 'Войдите в аккаунт, чтобы продолжить.', 401)
    check(req.headers['x-account-id'] === String(user.id), 'Сменился аккаунт. Обновите страницу.', 409)
    if (path === '/admin/seo') {
      check(isDashboardAdmin(user), 'Доступ к админке ограничен.', 403)
      check(Object.keys(body).every(key => key === 'auto' && typeof body.auto === 'boolean'),
        'Проверка доступна только для страниц Grantbrain.')
      return searchAdmin.start(body.auto === true)
    }
    if (path === '/password' || path === '/recovery-code') {
      limit('password:' + user.id, 10)
      const old = db.prepare('SELECT password_hash FROM users WHERE id=?').get(user.id)
      check(await matches(body.currentPassword, old.password_hash), 'Неверный текущий пароль.')
      if (path === '/recovery-code') {
        return transaction(db, () => {
          check(userFor(db, token)?.id === user.id, 'Войдите в аккаунт заново.', 401)
          const { code, hash } = createRecoveryCode()
          db.prepare(
            `INSERT INTO recovery_codes(user_id,code_digest,issued_at) VALUES(?,?,?)
            ON CONFLICT(user_id) DO UPDATE SET code_digest=excluded.code_digest,issued_at=excluded.issued_at`,
          ).run(user.id, hash, Date.now())
          return { ...state(db, user.id, user.session_verified_at), recoveryCode: code }
        })
      }
      check(body.password !== body.currentPassword, 'Придумайте новый пароль.')
      const hash = await hashPassword(body.password)
      return transaction(db, () => {
        check(userFor(db, token)?.id === user.id, 'Войдите в аккаунт заново.', 401)
        return replacePassword(db, res, user.id, hash, token, user.session_verified_at)
      })
    }
    return transaction(db, () => {
      change(db, user.id, path, body)
      return state(db, user.id, user.session_verified_at)
    })
  }
}
