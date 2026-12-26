import { openRegistry, registryPath, catalogProgram } from './registry.mjs'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { check, field } from './security.mjs'
import { isAdmin, isDashboardAdmin } from './admin.mjs'
import { addActivity, registerDashboardSearch } from './admin-dashboard.mjs'

export function transaction(db, fn, { readOnly = false } = {}) {
  db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function connect(filename) {
  mkdirSync(dirname(filename), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(filename)
  db.exec('PRAGMA busy_timeout=5000')
  // v1 bundled three example programs. Keep only identities referenced by a user's data.
  if (
    db
      .prepare('PRAGMA table_info(programs)')
      .all()
      .some((c) => c.name === 'max_amount')
  ) {
    const legacyRefs = db.prepare('PRAGMA table_info(applications)').all().length
      ? 'UNION SELECT program_id FROM applications'
      : ''
    db.exec('PRAGMA foreign_keys=OFF')
    transaction(db, () =>
      db.exec(`
      CREATE TABLE program_refs (id TEXT PRIMARY KEY,title TEXT NOT NULL) STRICT;
      INSERT INTO program_refs SELECT id,title FROM programs
        WHERE id IN (SELECT program_id FROM favorites ${legacyRefs});
      DROP TABLE programs;
      ALTER TABLE program_refs RENAME TO programs;`),
    )
    db.exec('PRAGMA foreign_keys=ON')
  }
  db.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'))
  transaction(db, () => {
    const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name)
    if (!userCols.includes('email_verified')) {
      db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0')
      db.exec('UPDATE users SET email_verified=1')
    }
    if (!userCols.includes('yandex_id')) db.exec('ALTER TABLE users ADD COLUMN yandex_id TEXT')
    if (!userCols.includes('admin_verified_at')) {
      db.exec('ALTER TABLE users ADD COLUMN admin_verified_at INTEGER')
    }
    if (!db.prepare('PRAGMA table_info(sessions)').all().some((c) => c.name === 'admin_verified_at')) {
      db.exec('ALTER TABLE sessions ADD COLUMN admin_verified_at INTEGER')
    }
    if (!db.prepare('PRAGMA table_info(email_tokens)').all().some((c) => c.name === 'dashboard_requested')) {
      db.exec('ALTER TABLE email_tokens ADD COLUMN dashboard_requested INTEGER NOT NULL DEFAULT 0')
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_yandex_id ON users(yandex_id) WHERE yandex_id IS NOT NULL')
    db.exec('PRAGMA user_version=4')
  })
  registerDashboardSearch(db)
  openRegistry().close()
  db.prepare('ATTACH DATABASE ? AS registry').run(registryPath)
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now())
  return db
}

export function userFor(db, token) {
  return db
    .prepare(
      `SELECT u.id,u.name,u.company,u.region,u.email,u.email_verified,u.admin_verified_at,
      s.admin_verified_at AS session_verified_at
    FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.token_digest=? AND s.expires_at>?`,
    )
    .get(token, Date.now())
}

// Retain historical notices in existing databases without exposing retired links.
const visibleNotice = "path <> '/applications' AND path NOT LIKE '/apply/%'"

export function state(db, id, verifiedSessionAt = null) {
  if (!id) return { user: null, saved: [], booking: null, busySlots: [], notices: [] }
  const rows = (sql) => db.prepare(sql).all(id)
  const user = db
    .prepare(
      `SELECT u.id,u.email,u.name,u.company,u.region,u.email_verified,u.admin_verified_at,r.issued_at AS recoveryIssuedAt
      FROM users u LEFT JOIN recovery_codes r ON r.user_id=u.id WHERE u.id=?`,
    )
    .get(id)
  let publicUser = null
  if (user) {
    const { email_verified, admin_verified_at, ...profile } = user
    publicUser = {
      ...profile,
      admin: isAdmin(profile),
      dashboardAdmin: isDashboardAdmin({ ...profile, email_verified, admin_verified_at, session_verified_at: verifiedSessionAt }),
    }
  }
  return {
    user: publicUser,
    saved: rows('SELECT program_id FROM favorites WHERE user_id=?').map((row) => row.program_id),
    booking: db.prepare('SELECT day,time FROM bookings WHERE user_id=?').get(id) ?? null,
    busySlots: rows('SELECT day,time FROM bookings WHERE user_id<>?'),
    notices: rows(`SELECT id,message,path,seen FROM notices
      WHERE user_id=? AND ${visibleNotice} ORDER BY id DESC LIMIT 12`),
  }
}

export function change(db, id, route, body) {
  const notice = (message, path) =>
    db.prepare('INSERT INTO notices(user_id,message,path) VALUES(?,?,?)').run(id, message, path)
  const favoriteProgramId = () => {
    check(typeof body.programId === 'string', 'Не выбрана программа.')
    const row = db
      .prepare(
        'SELECT m.*,f.secondary FROM registry.measures m JOIN registry.feeds f ON f.id=m.source WHERE m.id=?',
      )
      .get(body.programId)
    if (!row && !body.saved) {
      const ref = db.prepare('SELECT id FROM programs WHERE id=?').get(body.programId)
      if (ref) return ref.id
    }
    check(row, 'Программа не найдена.', 404)
    const p = catalogProgram(db, row)
    check(p, 'Программа не найдена.', 404)
    db.prepare(
      'INSERT INTO programs(id,title) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title',
    ).run(row.id, p.title)
    return row.id
  }
  switch (route) {
    case '/profile': {
      const name = field(body.name, 2, 80, 'Введите имя длиной от 2 до 80 символов.')
      const company = field(body.company ?? '', 0, 120, 'Укажите название компании до 120 символов.')
      const region = field(body.region ?? '', 0, 80, 'Укажите регион до 80 символов.')
      db.prepare('UPDATE users SET name=?,company=?,region=? WHERE id=?').run(name, company, region, id)
      break
    }
    case '/favorites': {
      check(typeof body.saved === 'boolean', 'Укажите действие с закладкой.')
      const programId = favoriteProgramId()
      const result = db.prepare(
        body.saved
          ? 'INSERT OR IGNORE INTO favorites(user_id,program_id) VALUES(?,?)'
          : 'DELETE FROM favorites WHERE user_id=? AND program_id=?',
      ).run(id, programId)
      if (result.changes) addActivity(db, id, body.saved ? 'favorite_added' : 'favorite_removed')
      break
    }
    case '/booking': {
      check(
        db
          .prepare('SELECT 1 FROM expert_slots WHERE day=? AND time=? AND confirmed=1')
          .get(
            typeof body.day === 'number' ? body.day : null,
            typeof body.time === 'string' ? body.time : null,
          ),
        'Нет подтверждённого времени консультации.',
        409,
      )
      const { day, time } = body
      check(
        [11, 12, 13, 14, 15].includes(day) && ['10:00', '12:30', '15:00', '17:30'].includes(time),
        'Выберите доступные день и время.',
      )
      const other = db
        .prepare('SELECT 1 FROM bookings WHERE day=? AND time=? AND user_id<>?')
        .get(day, time, id)
      check(!other, 'Это время уже занято. Выберите другой вариант.', 409)
      db.prepare(
        `INSERT INTO bookings(user_id,day,time) VALUES(?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET day=excluded.day,time=excluded.time`,
      ).run(id, day, time)
      notice('Консультация запланирована на ' + day + ' января в ' + time + ' мск.', '/confirmation')
      break
    }
    case '/booking/cancel':
      if (db.prepare('DELETE FROM bookings WHERE user_id=?').run(id).changes)
        notice('Запись на консультацию отменена.', '/booking')
      break
    case '/notices/read':
      db.prepare(`UPDATE notices SET seen=1 WHERE user_id=? AND seen=0 AND ${visibleNotice}`).run(id)
      break
    default:
      check(false, 'Раздел не найден.', 404)
  }
}
