import { randomBytes, createHash, timingSafeEqual, scrypt } from 'node:crypto'
import { promisify } from 'node:util'

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function check(condition, message, status = 400) {
  if (!condition) throw new HttpError(status, message)
}

export function field(s, min, max, message) {
  check(typeof s === 'string' && !s.includes('\0'), message)
  const value = s.trim()
  check(value.length >= min && value.length <= max, message)
  return value
}
export function emailAddress(value) {
  const message = 'Введите корректный адрес электронной почты.'
  const email = field(value, 3, 254, message).toLowerCase()
  check(/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email), message)
  return email
}

const derive = promisify(scrypt)
const params = { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }
let hashing = 0

async function key(password, salt) {
  check(hashing < 2, 'Сервер занят. Повторите попытку через несколько секунд.', 503)
  hashing++
  try {
    return await derive(password, salt, 64, params)
  } finally {
    hashing--
  }
}

export async function hashPassword(password) {
  check(
    typeof password === 'string' && password.length >= 10 && password.length <= 128 && password.trim(),
    'Пароль должен содержать от 10 до 128 символов.',
  )
  const salt = randomBytes(16)
  const value = await key(password, salt)
  return ['scrypt-v1', salt.toString('hex'), value.toString('hex')].join(':')
}

export async function matches(password, stored) {
  if (typeof password !== 'string' || !password.length || password.length > 128) return false
  const [version, salt, expected] = (stored ?? '').split(':')
  const actual = await key(password, salt ? Buffer.from(salt, 'hex') : randomBytes(16))
  return version === 'scrypt-v1' && timingSafeEqual(actual, Buffer.from(expected, 'hex'))
}

const lifetime = 14 * 24 * 60 * 60
const digest = (token) => createHash('sha256').update(token).digest('hex')

export function createRecoveryCode() {
  const code = randomBytes(16).toString('hex')
  return { code: code.toUpperCase().match(/.{4}/g).join('-'), hash: digest(code) }
}

export function recoveryHash(value) {
  const compact = typeof value === 'string' ? value.replace(/[-\s]/g, '').toLowerCase() : ''
  check(/^[a-f0-9]{32}$/.test(compact), 'Неверная почта или код восстановления.', 401)
  return digest(compact)
}

export function getToken(req) {
  const value = /(?:^|;\s*)gb_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')
  return value ? digest(value[1]) : ''
}
export function setSession(db, res, id, previous, verifiedAt = null) {
  db.prepare('DELETE FROM sessions WHERE token_digest=? OR expires_at<=?').run(previous, Date.now())
  const token = id ? randomBytes(32).toString('hex') : ''
  if (id)
    db.prepare('INSERT INTO sessions(token_digest,user_id,expires_at,admin_verified_at) VALUES(?,?,?,?)').run(
      digest(token),
      id,
      Date.now() + lifetime * 1000,
      verifiedAt,
    )
  const secure = process.env.COOKIE_SECURE === '1' ? '; Secure' : ''
  appendCookie(
    res,
    'gb_session=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (id ? lifetime : 0) + secure,
  )
}

export function appendCookie(res, cookie) {
  const prev = res.getHeader('Set-Cookie')
  if (!prev) res.setHeader('Set-Cookie', cookie)
  else res.setHeader('Set-Cookie', [].concat(prev, cookie))
}

export function makeLimiter() {
  const records = new Map()
  return (key, limit) => {
    const now = Date.now()
    for (const [k, entry] of records) if (entry.until <= now) records.delete(k)
    if (!records.has(key)) records.set(key, { count: 0, until: now + 600000 })
    const entry = records.get(key)
    check(++entry.count <= limit, 'Слишком много запросов. Попробуйте снова через 10 минут.', 429)
  }
}
