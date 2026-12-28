import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const filename = new URL('./support-facts.jsonl', import.meta.url)
const digest = value => createHash('sha256').update(value).digest('hex')
function validLink(href) {
  const url = new URL(href)
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
}

// Reference material has its own provenance. It must never create an HTTP request,
// an agent run or a successful feed check that did not actually happen.
export function installReference(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS support_facts(
    target TEXT PRIMARY KEY,url TEXT NOT NULL,checked TEXT NOT NULL,
    data TEXT NOT NULL CHECK(json_valid(data)),proof TEXT NOT NULL CHECK(json_valid(proof))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS reference_version(name TEXT PRIMARY KEY,digest TEXT NOT NULL) STRICT;`)
  const raw = readFileSync(filename, 'utf8')
  const version = digest(raw)
  if (db.prepare("SELECT digest FROM reference_version WHERE name='support'").get()?.digest === version) return
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec('DELETE FROM support_facts')
    const insert = db.prepare('INSERT INTO support_facts VALUES(?,?,?,?,?)')
    for (const line of raw.trim().split('\n')) {
      const { targetId, detailsFor, proof, ...ref } = JSON.parse(line)
      if (!targetId || !validLink(detailsFor) || !validLink(ref.url) ||
        !Number.isFinite(Date.parse(ref.checked)) || !proof?.length ||
        !proof.every(p => validLink(p.url) && Number.isFinite(Date.parse(p.seen))) ||
        !ref.details.links.every(l => l.label && validLink(l.url)) ||
        (ref.max != null && !(Number.isSafeInteger(ref.max) && ref.max > 0)) ||
        (ref.deadline && (!Number.isFinite(Date.parse(ref.deadline)) || ref.start > ref.deadline)) ||
        (ref.status === 'open' && !ref.deadline)) throw new Error('Некорректный источник ' + targetId)
      insert.run(targetId, detailsFor, ref.checked, JSON.stringify(ref), JSON.stringify(proof))
    }
    db.prepare("INSERT OR REPLACE INTO reference_version VALUES('support',?)").run(version)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

// Stable facts can still be read after an intake closes. Rechecking a secondary
// directory never extends the validity of an old application window.
export function enrich(item, record, now, stateOf) {
  if (!record || record.url !== item.url) return item
  const ref = JSON.parse(record.data)
  if (item.status === 'archived' || ref.status === 'archived') {
    if (item.status !== ref.status) return item
    item.details = { asOf: null, stages: [], ...ref.details, source: 'gisp-reference',
      url: ref.url, checked: ref.checked, reference: { checked: ref.checked, url: ref.url, kind: ref.kind } }
    item.period = ref.period
    return item
  }
  // Historic FASIE releases describe one particular closed round. The source
  // uses a stable program ID across rounds and may advertise a new call at any time.
  if (ref.round && (item.status !== 'closed' || (item.deadline && item.deadline !== ref.deadline))) return item
  const live = item.details
  const primary = item.official || (!item.source.startsWith('gisp-') && live)
  const changedRound = item.deadline && (ref.deadline
    ? item.deadline !== ref.deadline
    : ref.period && !ref.period.includes(item.deadline.slice(0, 4)))
  // A new check of an unchanged calendar row carries no new financial terms.
  const recent = primary && (changedRound || (item.updated > ref.checked && primary.checked >= ref.checked))
  if (changedRound && primary) return item
  const preferLive = primary && ((recent && (!ref.round || (item.deadline && live?.documents))) || ref.kind === 'gisp')
  if (ref.type && !recent) item.type = ref.type
  const other = { ...ref.details, source: ref.kind === 'gisp' ? 'gisp-reference' : 'reference',
    url: ref.url, checked: ref.checked }
  const best = preferLive && live ? live : other
  const extra = best === other ? live : other
  const details = { asOf: null, stages: [], ...best }
  // Do not combine limits or application dates from different competitions.
  for (const key of ['overview','operator','eligibility','uses','procedure','documents','contact','form','level','regulation','frequency']) {
    if (!details[key] && extra?.[key]) details[key] = extra[key]
  }
  if (!details.terms && !recent && !(item.max && ref.max && item.max !== ref.max))
    details.terms = extra?.terms
  if (!details.stages.length && !recent && extra?.stages?.length) details.stages = extra.stages
  const links = [...best.links, ...(extra?.links || [])]
  if (extra && extra.url !== best.url) links.push({ url: extra.url, label: extra.source.startsWith('gisp-') ?
    'Условия в ГИСП' : 'Дополнительный источник' })
  details.links = [...new Map(links.filter(l => l.url !== best.url).map(l => [l.url,l])).values()]
  details.reference = { checked: ref.checked, url: ref.url, kind: ref.kind }
  if (ref.pastEvent && !item.deadline) details.pastEvent = ref.pastEvent
  if (ref.inactive && !recent) details.inactive = true
  item.details = details
  if (ref.checked > item.updated) item.updated = ref.checked
  if (details.stages.some(s => s.amount)) item.max = null
  if (!preferLive) {
    if (ref.max || ref.noSingleLimit || details.stages.some(s => s.amount)) item.max = ref.max || null
    if (ref.period && (!item.deadline || ref.deadline === item.deadline || ref.status === 'closed'))
      item.period = ref.period
    if (ref.deadline && !item.deadline) {
      item.start = ref.start || null
      item.deadline = ref.deadline
      item.deadlineAt = ref.deadlineAt || null
      item.period = ref.period || null
      const state = stateOf({ seen: ref.checked }, ref, now)
      if (state === 'closed' || item.status !== 'stale') item.status = state
    }
    if (ref.status === 'closed' && !item.deadline) item.status = 'closed'
    if (ref.max || ref.deadline) {
      const source = 'reference:' + new URL(ref.url).hostname
      item.official = { source, url: ref.url, checked: ref.checked }
    }
  }
  return item
}
