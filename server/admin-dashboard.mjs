import { isAdmin } from './admin.mjs'
import { check, field } from './security.mjs'

const dayMs = 86_400_000
const moscowOffsetMs = 10_800_000
const pageSize = 15
const iso = (time) => (time == null ? null : new Date(time).toISOString())
const dateAt = (time) => iso(time + moscowOffsetMs).slice(0, 10)

export function addActivity(db, userId, kind) {
  db.prepare('INSERT INTO user_activity(user_id,kind,occurred_at) VALUES (?,?,?)')
    .run(userId, kind, Date.now())
}

// Registrations already have authoritative timestamps. Other actions are
// collected prospectively and are never inferred from expired sessions.
const periodEvents = `WITH period_events AS (
    SELECT 'event-' || id AS id, user_id, kind, occurred_at FROM user_activity
    WHERE occurred_at>=? AND occurred_at<=?
    UNION ALL
    SELECT 'registration-' || id, id, 'register', unixepoch(created_at)*1000 FROM users
    WHERE created_at>=datetime(?/1000,'unixepoch') AND created_at<=datetime(?/1000,'unixepoch')
  )`

export function dashboard(db, query) {
  const raw = query.get('days') ?? '30'
  check(['7', '30', '90'].includes(raw), 'Укажите период 7, 30 или 90 дней.')
  const days = Number(raw)
  const now = Date.now()
  const start = (Math.floor((now + moscowOffsetMs) / dayMs) - days + 1) * dayMs - moscowOffsetMs
  const range = [start, now, start, now]
  const items = db.prepare(periodEvents + `
    SELECT date((occurred_at+${moscowOffsetMs})/1000,'unixepoch') AS date,
      count(*) FILTER (WHERE kind='register') AS registrations,
      count(DISTINCT user_id) AS activeUsers
    FROM period_events GROUP BY 1
  `).all(...range)
  const daysWithData = new Map(items.map((day) => [day.date, day]))
  const series = Array.from({ length: days }, (_, i) => {
    const date = dateAt(start + i * dayMs)
    return daysWithData.get(date) ?? { date, registrations: 0, activeUsers: 0 }
  })
  const totals = db.prepare(periodEvents + `SELECT
    (SELECT count(*) FROM users) AS users,
    (SELECT count(*) FROM users WHERE email_verified=1) AS verifiedUsers,
    (SELECT count(DISTINCT user_id) FROM period_events) AS activeUsers,
    (SELECT count(*) FROM applications) AS applications,
    (SELECT count(*) FROM applications WHERE status='draft') AS draftApplications,
    (SELECT count(*) FROM applications WHERE status='review') AS readyApplications
  `).get(...range)
  const activity = db.prepare(periodEvents + `
    SELECT e.id,e.kind,e.occurred_at,u.id AS userId,u.name FROM period_events e
    JOIN users u ON e.user_id=u.id
    ORDER BY e.occurred_at DESC,e.id DESC LIMIT 24
  `).all(...range).map(({ id, kind, occurred_at, userId, name }) => ({
    id, kind, user: { id: userId, name }, at: iso(occurred_at),
  }))
  return {
    days, timezone: 'Europe/Moscow',
    trackingSince: iso(db.prepare('SELECT started_at FROM activity_tracking WHERE id=1').get().started_at),
    totals, series, activity,
  }
}

const searchWhere = `WHERE (? IS NULL OR u.email_verified=?)
  AND (?='' OR instr(lower_search(u.name || ' ' || u.email || ' ' || u.company || ' ' || u.region),?)>0)`

export function dashboardUsers(db, query) {
  const status = query.get('status') ?? 'all'
  check(['all', 'verified', 'unverified'].includes(status), 'Неизвестный статус почты.')
  const pageValue = query.get('page') ?? '1'
  const requested = Number(pageValue)
  check(/^\d+$/.test(pageValue) && Number.isSafeInteger(requested) && requested > 0, 'Некорректная страница.')
  const term = fold(field(query.get('q') ?? '', 0, 120, 'Поиск должен содержать не более 120 символов.'))
  const flag = status === 'all' ? null : Number(status === 'verified')
  const args = [flag, flag, term, term]
  const { total } = db.prepare('SELECT count(*) AS total FROM users u ' + searchWhere).get(...args)
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(requested, pages)
  const items = db.prepare(`
    SELECT u.id,u.name,u.email,u.company,u.region,u.email_verified AS emailVerified,
      unixepoch(u.created_at)*1000 AS createdAt,
      (SELECT max(occurred_at) FROM user_activity WHERE user_id=u.id) AS lastActiveAt,
      (SELECT count(*) FROM applications WHERE user_id=u.id) AS applications,
      (SELECT count(*) FROM favorites WHERE user_id=u.id) AS favorites
    FROM users u ${searchWhere} ORDER BY u.created_at DESC,u.id DESC LIMIT ? OFFSET ?
  `).all(...args, pageSize, (page - 1) * pageSize).map((entry) => ({
    ...entry,
    emailVerified: Boolean(entry.emailVerified),
    isAdmin: isAdmin(entry),
    createdAt: iso(entry.createdAt),
    lastActiveAt: iso(entry.lastActiveAt ?? entry.createdAt),
  }))
  return { items, page, pageSize, total, pages }
}

function fold(text) {
  return text.normalize('NFC').toLocaleLowerCase('ru-RU')
}

export function registerDashboardSearch(db) {
  db.function('lower_search', { deterministic: true }, fold)
}
