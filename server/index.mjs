import { gzipSync } from 'node:zlib'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { connect } from './database.mjs'
import { api } from './api.mjs'
import { createAdminSearch } from './admin-search.mjs'
import { handleAuthGet } from './oauth.mjs'
import { appendCookie, check, HttpError } from './security.mjs'
import { configuredOrigin, publicPages } from './public-pages.mjs'
import { isVisitorRequest, newVisitorToken, validVisitorToken, visitorCookie } from './search-traffic.mjs'

const dir = fileURLToPath(new URL('../dist/', import.meta.url))
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}
function staticFiles() {
  const files = new Map()
  for (const name of ['index.html', ...readdirSync(resolve(dir, 'assets')).map((n) => 'assets/' + n)]) {
    const mime = contentTypes[extname(name)]
    if (mime) files.set('/' + name, { mime, data: readFileSync(resolve(dir, name)) })
  }
  const brandDir = resolve(dir, 'brand')
  if (existsSync(brandDir)) {
    for (const name of readdirSync(brandDir)) {
      const mime = contentTypes[extname(name)]
      if (mime) files.set('/brand/' + name, { mime, data: readFileSync(resolve(brandDir, name)) })
    }
  }
  for (const name of readdirSync(dir)) {
    if (/^yandex_[a-z0-9]+\.html$/.test(name)) {
      files.set('/' + name, {
        mime: 'text/html; charset=utf-8',
        data: readFileSync(resolve(dir, name)),
        cacheControl: 'no-cache',
      })
    }
  }
  return files
}
function json(res, code, value) {
  const body = JSON.stringify(value)
  if (body.length > 65536 && /\bgzip\b/.test(res.req.headers['accept-encoding'] || '')) {
    res.setHeader('Content-Encoding', 'gzip')
    res.setHeader('Vary', 'Accept-Encoding')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.statusCode = code
    res.end(gzipSync(body, { level: 2 }))
    return
  }
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}
export function start({
  port = 4174,
  filename = fileURLToPath(new URL('../data/grantbrain.sqlite', import.meta.url)),
  publicOrigin = process.env.PUBLIC_ORIGIN,
} = {}) {
  const origin = configuredOrigin(publicOrigin)
  const publicHosts = (process.env.GRANTBRAIN_HOSTS || '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean)
  if (origin) publicHosts.push(new URL(origin).host)
  const files = staticFiles()
  const db = connect(filename)
  const template = files.get('/index.html').data.toString('utf8')
  const searchAdmin = createAdminSearch(db, { origin, template })
  const handle = api(db, searchAdmin)
  const page = publicPages({ db, origin, template })
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
    )
    try {
      const localPort = server.address().port
      check(
        ['127.0.0.1:' + localPort, 'localhost:' + localPort, ...publicHosts].includes(req.headers.host?.toLowerCase()),
        'Неверный адрес.',
        403,
      )
      const separator = req.url.indexOf('?')
      const path = separator < 0 ? req.url : req.url.slice(0, separator)
      const search = separator < 0 ? '' : req.url.slice(separator)
      if (path === '/api' || path.startsWith('/api/')) {
        res.setHeader('X-Robots-Tag', 'noindex')
        if (req.method === 'GET' &&
          ['/api/verify', '/api/auth/yandex', '/api/auth/yandex/callback'].includes(path)) {
          return await handleAuthGet(db, req, res, path)
        }
        return json(res, 200, await handle(req, res, path.slice(4)))
      }
      check(req.method === 'GET' || req.method === 'HEAD', 'Метод не поддерживается.', 405)
      if (/^\/(about|sources)\/?$/.test(path)) {
        res.writeHead(301, { Location: '/journal' + search })
        return res.end()
      }
      if (path === '/index.html' || /^\/(catalog|podbor|journal(?:\/[a-z0-9-]+)?|admin|program\/[a-z0-9-]+)\/$/.test(path)) {
        res.writeHead(308, { Location: (path === '/index.html' ? '/' : path.slice(0, -1)) + search })
        return res.end()
      }
      const file = files.get(path)
      if (file) {
        res.writeHead(200, {
          'Content-Type': file.mime,
          'Content-Length': file.data.length,
          'Cache-Control': file.cacheControl ?? 'public,max-age=31536000,immutable',
        })
        return res.end(req.method === 'HEAD' ? undefined : file.data)
      }
      if (path.startsWith('/assets/')) {
        res.setHeader('X-Robots-Tag', 'noindex')
        throw new HttpError(404, 'Ресурс не найден.')
      }
      const { code, type, body, robots } = page(path, new URLSearchParams(search), 'http://127.0.0.1:' + localPort)
      if (code === 200 && req.method === 'GET' && type.startsWith('text/html') && isVisitorRequest(req.headers)) {
        const visitor = validVisitorToken(req.headers)
        if (visitor) {
          searchAdmin.record(req)
        } else {
          const token = newVisitorToken()
          appendCookie(res, visitorCookie(token))
          searchAdmin.record({
            ...req,
            headers: { ...req.headers, cookie: (req.headers.cookie ? req.headers.cookie + '; ' : '') + 'gb_visitor=' + token },
          })
        }
      }
      if (robots) res.setHeader('X-Robots-Tag', robots)
      const compress = body.length > 4096 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')
      res.writeHead(code, {
        'Content-Type': type,
        'Cache-Control': 'no-cache',
        'Vary': 'Accept-Encoding',
        ...(compress ? { 'Content-Encoding': 'gzip' } : {}),
      })
      if (req.method === 'HEAD') return res.end()
      res.end(compress ? gzipSync(body, { level: 2 }) : body)
    } catch (e) {
      if (e instanceof HttpError) return json(res, e.status, { error: e.message })
      console.error('Server error', e.code ?? e.name)
      json(res, 500, { error: 'Ошибка сервера. Повторите попытку.' })
    }
  })
  server.on('close', () => {
    searchAdmin.close()
    db.close()
  })
  server.listen(port, '127.0.0.1', () =>
    console.log('Grantbrain http://127.0.0.1:' + server.address().port + '/'),
  )
  return server
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.umask(0o077)
  const server = start({ port: Number(process.env.PORT || 4174), filename: process.env.GRANTBRAIN_DB })
  // Local fallback if the system scheduler isn't active. SQLite lease prevents overlap.
  if (process.env.GRANTBRAIN_AGENT !== 'off') {
    let child
    const tick = () => {
      if (child) return
      child = spawn(
        process.execPath,
        [fileURLToPath(new URL('../agent/run.mjs', import.meta.url)), '--due'],
        { stdio: 'inherit' },
      )
      child.on('exit', () => {
        child = null
      })
      child.on('error', (e) => {
        console.error(e.message)
        child = null
      })
    }
    tick()
    setInterval(tick, 15 * 60000).unref()
  }
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close())
}
