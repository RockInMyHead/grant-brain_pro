import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { connect } from '../server/database.mjs'
import { start } from '../server/index.mjs'
import { hashPassword } from '../server/security.mjs'

// Only the account database is temporary. The audit uses the same registry and renderer as the site.
const email = 'search-admin@example.test'
const password = randomUUID()
process.env.ADMIN_EMAILS = email
delete process.env.SMTP_HOST
delete process.env.COOKIE_SECURE
const folder = mkdtempSync(join(tmpdir(), 'grantbrain-search-'))
const filename = join(folder, 'accounts.sqlite')
const shots = process.env.SCREENSHOTS
let server, browser

async function createAdmin() {
  const db = connect(filename)
  try {
    db.prepare('INSERT INTO users(name,email,password_hash,email_verified) VALUES(?,?,?,1)')
      .run('Администратор', email, await hashPassword(password))
  } finally {
    db.close()
  }
}

async function checkLayout(page, width) {
  await page.setViewportSize({ width, height: width >= 1024 ? 1000 : 844 })
  const info = await page.evaluate(async () => {
    window.scrollTo(0, 0)
    await document.fonts.ready
    return {
      headings: [...document.querySelectorAll('h1,h2,h3')].map(node =>
        node.closest('body main') && node.checkVisibility() && node.innerText.trim() ? node.localName : null),
      robots: [...document.querySelectorAll('head meta[name=robots]')].map(node => node.content),
      publicTags: document.querySelectorAll('link[rel=canonical],script[type="application/ld+json"]').length,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
  assert.deepEqual(info.headings, ['h1', 'h2', 'h3'], 'Заголовки при ширине ' + width)
  assert.deepEqual(info.robots, ['noindex,follow'])
  assert.equal(info.publicTags, 0)
  assert(info.overflow <= 1, 'Горизонтальная прокрутка при ширине ' + width + ' на ' + info.overflow + ' px')
  if (shots && (width === 390 || width === 1440)) {
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, 'admin-seo-' + width + '.png'), animations: 'disabled' })
    if (width === 1440) {
      await page.locator('.seo-search').evaluate(node => window.scrollBy(0, node.getBoundingClientRect().top - 96))
      await page.screenshot({ path: join(shots, 'admin-seo-pages.png'), animations: 'disabled' })
    }
  }
}

try {
  server = start({ port: 0, filename, publicOrigin: 'https://grantbrain.ru' })
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ locale: 'ru', viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(12_000)
  await createAdmin()
  const login = await page.request.post(origin + '/api/login', {
    headers: { origin, 'content-type': 'application/json', 'x-grantbrain': '1' },
    data: { email, password },
  })
  assert.equal(login.status(), 200)
  assert.equal((await login.json()).user?.dashboardAdmin, true)

  const errors = []
  let starts = 0
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + new URL(response.url()).pathname)
    if (new URL(response.url()).pathname === '/api/admin/seo' && response.request().method() === 'POST') starts++
  })
  const auditResponse = method => page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/admin/seo' && response.request().method() === method)
  const [initial] = await Promise.all([auditResponse('GET'), page.goto(origin + '/admin?tab=seo')])
  assert(initial.ok())
  assert.match(initial.headers()['cache-control'], /no-store/)
  assert.match(initial.headers()['x-robots-tag'], /noindex/)
  const results = page.locator('.seo-results')
  await results.waitFor({ timeout: 120_000 })
  const rows = page.locator('[data-seo-path]')
  await rows.first().waitFor()
  const paths = () => rows.evaluateAll(nodes => nodes.map(node => node.dataset.seoPath))
  const first = await paths()
  assert(first.length > 1, 'Нужен заполненный реестр для проверки списка страниц.')
  for (const width of [1440, 1024, 390, 320]) await checkLayout(page, width)
  if (shots) {
    const [report] = await Promise.all([page.waitForEvent('download'), page.locator('.seo-export').click()])
    await report.saveAs(join(shots, 'admin-seo-all.csv'))
  }

  await page.locator('.seo-pager button:last-child').click()
  await page.waitForFunction(path => {
    const row = document.querySelector('[data-seo-path]')
    return row && row.dataset.seoPath !== path
  }, first[0])
  const second = await paths()
  assert(second.every(path => !first.includes(path)), 'URL повторяются при переходе на следующую страницу.')
  const target = [...first, ...second].find(path => path.startsWith('/program/')) ?? first.find(path => path !== '/')
  const input = page.locator('.seo-search input')
  await input.fill(target)
  await page.waitForFunction(path => {
    const values = [...document.querySelectorAll('[data-seo-path]')].map(row => row.dataset.seoPath)
    return values.includes(path) && values.every(value => value.includes(path))
  }, target)
  await input.fill('')
  await page.waitForFunction(path => document.querySelector('[data-seo-path]')?.dataset.seoPath === path, first[0])
  const scope = page.getByLabel('Критерий отбора')
  const reasons = page.locator('.seo-coverage-note details')
  if (await reasons.count()) {
    await reasons.locator('summary').click()
    await reasons.locator('button').first().click()
    assert.match(await scope.inputValue(), /^reason:/)
    await rows.first().locator('.seo-expand').click()
    assert.match(await rows.first().locator('.seo-details').innerText(), /Почему закрыта/)
    await rows.first().locator('.seo-expand').click()
  }
  await page.locator('.seo-bars button').filter({ hasText: 'Сумма' }).click()
  assert.equal(await scope.inputValue(), 'gap:amount')
  if (await rows.count()) {
    await rows.first().locator('.seo-expand').click()
    assert.match(await rows.first().locator('.seo-details dd').last().innerText(), /Сумма/)
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.seo-export').click()])
    const csv = readFileSync(await download.path(), 'utf8')
    assert.match(csv, /^\uFEFF"Путь";"Тип";"Title"/)
    assert(csv.includes('"' + (await paths())[0] + '";"Карточка"'))
    assert(!csv.includes('"/";"Раздел"'))
  }
  await page.locator('.seo-controls .admin-text-action').click()
  assert.deepEqual(await paths(), first)
  const startsBeforeReload = starts
  await page.reload()
  await results.waitFor()
  await rows.first().waitFor()
  assert.deepEqual(await paths(), first)
  assert.equal(starts, startsBeforeReload, 'Перезагрузка страницы не должна запускать новый аудит.')
  const [started] = await Promise.all([auditResponse('POST'), page.locator('.seo-start').click()])
  assert.equal(started.status(), 200)
  assert.equal(starts, startsBeforeReload + 1)
  const history = page.locator('.seo-history')
  await history.locator('summary').click({ timeout: 120_000 })
  assert.equal(await history.locator('time').count(), 2)
  // Node fetch sends Sec-Fetch-Mode: cors, deliberately excluded from visitor metrics.
  // Use a fresh browser context to exercise the actual catalog navigation and cookie.
  const visitor = await browser.newPage({ userAgent: 'Mozilla/5.0' })
  const publicResponse = await visitor.goto(origin + '/catalog')
  assert.equal(publicResponse.status(), 200)
  const firstCookie = (await visitor.context().cookies()).find(c => c.name === 'gb_visitor')
  assert(firstCookie?.value)
  await visitor.reload()
  assert.equal((await visitor.context().cookies()).find(c => c.name === 'gb_visitor')?.value, firstCookie.value)
  await visitor.close()
  const overviewResponse = await page.request.get(origin + '/api/admin/seo')
  assert.equal(overviewResponse.status(), 200)
  const overviewData = await overviewResponse.json()
  assert(overviewData.traffic.total >= 1)
  assert(overviewData.traffic.visitors >= 1)
  assert.deepEqual(errors, [])
  console.log('Admin SEO/GEO browser checks passed')
} finally {
  await browser?.close()
  if (server?.listening) await new Promise(resolve => server.close(resolve))
  rmSync(folder, { recursive: true, force: true })
}
