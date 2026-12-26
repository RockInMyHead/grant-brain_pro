import { HttpError, check } from './security.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { regionName, regionCodeForName } from './support-match.mjs'
import { innError, normalizeInn } from '../shared/inn.js'

const unavailable = 'Сервис ФНС временно недоступен. Попробуйте ещё раз позже или откройте каталог.'
const mspCategories = new Map([[1, 'micro'], [2, 'small'], [3, 'medium']])

export function validateInn(value) {
  const inn = normalizeInn(value)
  const issue = innError(inn)
  check(!issue, issue)
  return inn
}

function business(type, name, region, code, activity, msp) {
  const regionCode = regionName(region) ? String(region).padStart(2, '0') : null
  const okved = /^\d{2}(?:\.\d{1,2}){0,2}$/.test(code) ? String(code) : null
  // Do not propagate a personal name, street address, tax number or the upstream query token.
  return {
    type,
    name: type === 'ip' ? 'Индивидуальный предприниматель' : name?.trim().slice(0, 320) || 'Организация',
    regionCode, region: regionName(regionCode), okved,
    activity: okved && typeof activity === 'string' ? activity.trim().slice(0, 500) || null : null,
    msp,
  }
}

export function fromMsp(result, inn) {
  if (result?.rowCount === 0) return null
  check(Array.isArray(result?.data) && result.data.length, unavailable, 503)
  const type = inn.length === 10 ? 'company' : 'ip'
  const row = result.data.find(r => r.inn === inn && r.nptype === (type === 'company' ? 'UL' : 'IP') &&
    r.is_active === 1 && mspCategories.has(r.category))
  if (!row) return null
  return business(type, row.name_ex, row.regioncode, row.okved1, row.okved1name, mspCategories.get(row.category))
}

async function getJson(url, params, signal) {
  const response = await fetch(url, {
    method: 'POST', body: new URLSearchParams(params), signal, redirect: 'error',
    headers: { Accept: 'application/json' },
  })
  check(response.ok && response.headers.get('content-type')?.includes('application/json'), unavailable, 503)
  const result = await response.json()
  check(!result?.captchaRequired && !result?.error, unavailable, 503)
  return result
}

// The public FNS directory also lists businesses outside the SME register.
export function fromDirectory(response, inn, msp) {
  const company = inn.length === 10
  const list = response?.[company ? 'ul' : 'ip']
  if (Number(list?.rowCount) === 0) return null
  check(Array.isArray(list?.data), unavailable, 503)
  const row = list.data.find(r => r.inn === inn && (company
    ? String(r.sulst_ex) === '10' && String(r.pr_liq) !== '1'
    : String(r.pr_sipst) === '0'))
  if (!row) return null
  check(String(row.invalid) !== '1', 'ФНС отметила сведения как недостоверные. Проверьте данные в реестре.', 422)
  const name = row.namec && row.namec !== '-' ? row.namec : row.namep
  return business(company ? 'company' : 'ip', name, regionCodeForName(row.regionname),
    row.okved2main, row.okved2mainname, msp)
}

async function directory(inn, msp) {
  const signal = AbortSignal.timeout(9500)
  const endpoint = 'https://pb.nalog.ru/search-proc.json'
  const query = inn.length === 10 ? { mode: 'search-ul', queryUl: inn } : { mode: 'search-ip', queryIp: inn }
  const job = await getJson(endpoint, { ...query, page: '1', pageSize: '10' }, signal)
  check(job?.captchaRequired === false && typeof job.id === 'string' && job.id, unavailable, 503)
  for (const wait of [1500, 3000]) {
    await delay(wait, undefined, { signal })
    const result = await getJson(endpoint, { id: job.id, method: 'get-response' }, signal)
    if (result !== null) return fromDirectory(result, inn, msp)
  }
  throw new HttpError(503, unavailable)
}

export async function lookupBusiness(inn) {
  let msp = null
  try {
    const result = await getJson('https://rmsp.nalog.ru/search-proc.json',
      { mode: 'quick', query: inn }, AbortSignal.timeout(5500))
    const profile = fromMsp(result, inn)
    if (profile) return { profile, source: 'rmsp', checkedAt: new Date().toISOString() }
    msp = 'none'
  } catch {
    // A failed lookup is not evidence that an enterprise is outside the SME register.
  }
  try {
    const profile = await directory(inn, msp)
    if (!profile && !msp) throw new HttpError(503, unavailable)
    check(profile, 'По этому ИНН не нашлось действующей организации или ИП. Проверьте номер или откройте каталог.', 404)
    return { profile, source: 'pb', checkedAt: new Date().toISOString() }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(503, unavailable)
  }
}
