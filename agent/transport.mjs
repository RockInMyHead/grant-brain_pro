import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { parseEnv } from 'node:util'
import { ProxyAgent, Socks5ProxyAgent, robots } from './compiled.mjs'

export const sha = (value) => createHash('sha256').update(value).digest('hex')
const bot = 'GrantbrainBot'
function gispProxy() {
  const local = readFileSync(new URL('../data/gisp-proxy.env', import.meta.url), {
    encoding: 'utf8',
    flag: 'r',
  })
  return parseEnv(local).GRANTBRAIN_GISP_PROXY_URL
}

function dispatcherFor(source) {
  if (source.id !== 'gisp-official') return
  let configured = process.env.GRANTBRAIN_GISP_PROXY_URL
  if (!configured) {
    try {
      configured = gispProxy()
    } catch (error) {
      if (error.code !== 'ENOENT') throw Error('Не удалось прочитать настройки прокси ГИСП')
    }
  }
  if (!configured) return
  try {
    const proxy = new URL(configured)
    const username = decodeURIComponent(proxy.username)
    const password = decodeURIComponent(proxy.password)
    proxy.username = ''
    proxy.password = ''
    if (proxy.protocol === 'socks5:') return new Socks5ProxyAgent(proxy, { username, password })
    if (['http:', 'https:'].includes(proxy.protocol)) {
      const token = username
        ? 'Basic ' + Buffer.from(username + ':' + password).toString('base64')
        : undefined
      return new ProxyAgent({ uri: proxy.href, token })
    }
  } catch {
    throw Error('Некорректные параметры прокси ГИСП')
  }
  throw Error('Прокси ГИСП должен использовать SOCKS5, HTTP или HTTPS')
}

export function transport(source, requests) {
  const dispatcher = dispatcherFor(source)
  const hosts = [new URL(source.url).hostname, ...(source.hosts ?? [])].map((h) =>
    h.replace(/^www\./, ''),
  )
  const policies = new Map()
  const pending = new Map()
  let count = 0,
    halt = false
  function validate(url) {
    if (
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      !hosts.includes(url.hostname.replace(/^www\./, ''))
    )
      throw Error('Недопустимый адрес источника ' + url.hostname)
  }
  async function fetchPage(url, policy = false, hops = 0, attempt = 0) {
    validate(url)
    if (halt) throw Error('Сбор остановлен по лимиту запросов источника')
    if (hops > 4 || ++count > 145) throw Error('Лимит запросов или перенаправлений')
    let wait = source.secondary ? 3400 : 1200
    if (!policy) {
      if (!policies.has(url.origin)) {
        policies.set(
          url.origin,
          fetchPage(new URL('/robots.txt', url), true).then((body) =>
            robots(url.origin + '/robots.txt', body),
          ),
        )
      }
      const rules = await policies.get(url.origin)
      if (rules.isAllowed(url.href, bot) === false) throw Error('Закрыто для индексации по robots.txt')
      wait = Math.max(wait, 1000 * (rules.getCrawlDelay(bot) || 0))
      if (wait > 60000) throw Error('Сайт требует увеличенного интервала обхода')
    }
    const prev = pending.get(url.hostname) || Date.now() - wait
    const next = Math.max(Date.now(), prev + wait)
    pending.set(url.hostname, next)
    await delay(next - Date.now())
    const log = { url: url.href, at: new Date().toISOString(), ...(dispatcher && { via: 'proxy' }) }
    requests.push(log)
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': bot + '/1.0 (Grantbrain support directory)',
          Accept: 'text/html,text/plain,application/json,application/xhtml+xml;q=0.9',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
        dispatcher,
      })
      log.status = response.status
      if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
        await response.body?.cancel()
        return fetchPage(new URL(response.headers.get('location'), url), policy, hops + 1)
      }
      if (policy && [404, 410].includes(response.status)) {
        await response.body?.cancel()
        return ''
      }
      if (response.status === 429) {
        const raw = response.headers.get('retry-after')
        const seconds =
          raw && /^\d+$/.test(raw) ? Number(raw) : Math.max(0, (Date.parse(raw) - Date.now()) / 1000)
        pending.set(url.hostname, Date.now() + Math.max(60, seconds || 0) * 1000)
        await response.body?.cancel()
        if (!attempt && !(seconds > 180)) return fetchPage(url, policy, hops, 1)
        halt = true
        throw Error('HTTP 429 · ' + url.host)
      }
      if (!response.ok) {
        await response.body?.cancel()
        throw Error(
          'HTTP ' + response.status + ' · ' + url.host + (dispatcher ? ' · через прокси' : ''),
        )
      }
      const chunks = []
      let total = 0
      for await (const chunk of response.body) {
        total += chunk.length
        if (total > 8 * 1024 * 1024) throw Error('Ответ больше 8 МБ')
        chunks.push(chunk)
      }
      const buf = Buffer.concat(chunks)
      log.bytes = total
      log.sha256 = sha(buf)
      const body = buf.toString('utf8')
      if (policy && /^\s*(<!doctype|<html)/i.test(body)) throw Error('Вместо robots.txt получен HTML')
      return body
    } catch (e) {
      log.error = e.cause?.code ?? (e.name === 'TimeoutError' ? 'Тайм-аут ' + url.host : e.message)
      if (
        !attempt &&
        (e.name === 'TimeoutError' || e.cause?.code || [502, 503, 504].includes(log.status))
      ) {
        await delay(3500)
        return fetchPage(url, policy, hops, 1)
      }
      throw Error(log.error)
    }
  }
  const get = (href) => fetchPage(new URL(href))
  get.close = () => dispatcher?.close()
  return get
}
