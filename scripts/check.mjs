import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture } from './fixture.mjs'

const adminEmail = 'alex@example.test'
process.env.ADMIN_EMAILS = adminEmail
const canonical = 'https://grantbrain.ru'
const app = await fixture({ publicOrigin: canonical })
let browser
const errors = []
try {
  const catalog = await fetch(app.origin + '/api/catalog')
  assert.equal(catalog.status, 200)
  const { items } = await catalog.json()
  const programs = new Map(items.map((item) => [item.id, item]))
  const canStart = (p) => ['open', 'upcoming', 'unknown'].includes(p.status)
  const lookup = (href) => {
    const program = programs.get(href?.match(/^\/program\/([^/?#]+)$/)?.[1])
    assert(program, 'В каталоге отсутствует программа ' + href)
    return program
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1040 }, locale: 'ru' })
  const $ = (selector) => page.locator(selector)
  page.setDefaultTimeout(5500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 500) errors.push(r.status() + ' ' + r.url())
  })
  async function checkPage(target) {
    const info = await target.evaluate(() => ({
      headings: [...document.querySelectorAll('h1,h2,h3')].map(node => [
        node.localName, !!node.closest('body main'), node.checkVisibility(), !!node.innerText.trim(),
      ]),
      titles: document.head.querySelectorAll('title').length,
      robots: [...document.head.querySelectorAll('meta[name=robots]')].map(tag => tag.content),
      urls: [...document.head.querySelectorAll('link[rel=canonical]')].map(tag => tag.href),
      schema: [...document.body.querySelectorAll('script[type="application/ld+json"]')]
        .map(tag => JSON.parse(tag.textContent)['@graph'][0].url),
    }))
    const url = new URL(target.url())
    assert.deepEqual(info.headings, ['h1', 'h2', 'h3'].map(tag => [tag, true, true, true]), url.href)
    assert.equal(info.titles, 1, url.href)
    assert.equal(info.robots.length, 1, url.href)
    if (url.hash.startsWith('#/') || url.searchParams.has('q') || url.searchParams.has('saved')) {
      assert.deepEqual(info.robots, ['noindex,follow'], url.href)
      assert.deepEqual(info.urls, [], url.href)
    }
    if (info.robots[0] === 'index,follow') {
      assert.deepEqual(info.urls, [canonical + url.pathname + url.search], url.href)
      assert.deepEqual(info.schema, info.urls, url.href)
    } else {
      assert.deepEqual(info.schema, [], url.href)
    }
  }

  async function go(path, selector) {
    const publicRoute = !path || /^(catalog(?:\?|$)|program\/|journal(?:\/|$)|admin(?:\?|$))/.test(path)
    await page.goto(app.origin + (publicRoute ? '/' : '/#/') + path)
    await $('#root main').waitFor()
    await $(selector).first().waitFor()
    await checkPage(page)
  }
  async function capture(name) {
    await checkPage(page)
    await page.evaluate(async () => {
      await Promise.all([...document.images].map((im) => {
        im.loading = 'eager'
        return im.decode()
      }))
      await document.fonts.ready
    })
    const width = page.viewportSize().width
    const overflows = await page.evaluate(() => {
      const nodes = [document.documentElement, ...document.querySelectorAll('h1,h2,h3,strong,button,a,p,dd')]
      return nodes
        .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 3)
        .map((n) => [n.tagName, n.className, n.scrollWidth, n.clientWidth])
    })
    if (overflows.length) errors.push([name, width, overflows])
    if (process.env.SCREENSHOTS && [390, 1440].includes(width))
      await page.screenshot({
        path: process.env.SCREENSHOTS + '/server-' + name + '-' + width + '.png',
        fullPage: true,
      })
  }
  async function form(action, fields) {
    const f = $('form[data-action="/' + action + '"]')
    for (const [name, value] of Object.entries(fields))
      await f.locator('[name="' + name + '"]').fill(value)
    await f.locator('button[type="submit"]').click()
  }
  const email = adminEmail,
    password = randomUUID(),
    replacement = randomUUID()
  // A renderer that honours robots.txt cannot rely on either authenticated API request.
  const bot = await browser.newPage({ userAgent: 'OAI-SearchBot' })
  await bot.route('**/api/**', route => route.abort())
  await bot.goto(app.origin + '/catalog')
  await bot.locator('.session-warning').waitFor()
  await checkPage(bot)
  assert.equal(await bot.locator('#initial-page .catalog-row').count(), 18)
  await bot.close()
  const staticPage = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
  await staticPage.goto(app.origin + '/')
  await checkPage(staticPage)
  await staticPage.locator('.welcome-kind a[href="/catalog?kind=0"]').click()
  await staticPage.locator('.catalog-row').first().waitFor()
  await checkPage(staticPage)
  await staticPage.locator('.catalog-row a[href^="/program/"]').first().click()
  await staticPage.locator('.program-conditions').waitFor()
  await checkPage(staticPage)
  await staticPage.goto(app.origin + '/journal')
  await checkPage(staticPage)
  assert.equal(await staticPage.locator('main a[data-story]').count(), 12)
  const feature = staticPage.locator('.journal-front a[data-story]').first()
  const storyPath = await feature.getAttribute('href')
  assert.match(storyPath, /^\/journal\/[a-z0-9-]+$/)
  await feature.click()
  await staticPage.locator('.story-copy').waitFor()
  await checkPage(staticPage)
  assert.equal(new URL(staticPage.url()).pathname, storyPath)
  await staticPage.close()
  for (const legacy of ['sources', 'about']) {
    await go(legacy, '#root .journal-heading')
    assert.equal(page.url(), app.origin + '/journal')
  }
  const themes = $('.journal-filters button')
  const library = $('.journal-grid a[data-story]')
  const allStories = new Set(await $('main a[data-story]').evaluateAll(links => links.map(a => a.pathname)))
  assert.equal(allStories.size, 12)
  assert.equal(await themes.count(), 4)
  const filtered = new Set()
  for (let i = 1; i < 4; i++) {
    const control = themes.nth(i)
    await control.click()
    assert.equal(await control.getAttribute('aria-pressed'), 'true')
    assert.equal(await library.count(), 4)
    const topic = await control.textContent()
    for (const [path, label] of await library.evaluateAll(links => links.map(a =>
      [a.pathname, a.querySelector('.journal-byline span').textContent]))) {
      assert.equal(label, topic, path)
      filtered.add(path)
    }
  }
  assert.deepEqual(filtered, allStories)
  await themes.first().click()
  assert.equal(await library.count(), 9)
  await $('.journal-front a[data-story]').first().click()
  await $('#root .story-copy').waitFor()
  assert.equal(page.url(), app.origin + storyPath)
  const firstCheck = $('#root .story-checks label').first()
  await firstCheck.click()
  assert(await firstCheck.locator('input').isChecked())
  await page.reload()
  await $('#root .story-checks input:checked').first().waitFor({ state: 'attached' })
  assert(await firstCheck.locator('input').isChecked())
  await firstCheck.click()
  assert.equal(await $('#root .story-checks input:checked').count(), 0)
  await go('journal/sofinansirovanie', '#root .story-calc')
  await $('.story-calc input').first().fill('10 000 000')
  await $('.story-calc input').last().fill('20')
  const contribution = async () => (await $('.story-calc output').innerText()).replace(/\s/gu, '')
  assert.equal(await contribution(), 'Взносот2500000₽')
  await $('.story-calc select').selectOption('support')
  assert.equal(await contribution(), 'Взносот2000000₽')
  await $('.story-calc input').last().fill('12.5')
  assert(!(await contribution()).startsWith('Взносот'))
  await go('', '.welcome-kinds')
  assert.equal(await $('.welcome-kind').count(), 4)
  assert.equal(await $('.welcome-topic').count(), 3)
  assert.equal(await $('.welcome-kind a[href="/catalog?kind=2"]').count(), 1)
  await capture('guest')
  await go('catalog', '.catalog-row')
  // Changing filters without a reload must never leave the previous page's canonical or JSON-LD.
  await $('.catalog-group label').first().click()
  await page.waitForURL(url => url.search === '?kind=0')
  await checkPage(page)
  await $('.catalog-text input').fill('zzzzznoresultszzzzz')
  await $('.catalog-search .primary').click()
  await $('.catalog-empty').waitFor()
  await checkPage(page)
  await $('.catalog-empty button').click()
  await $('.catalog-row').first().waitFor()
  await checkPage(page)
  const picks = await $('.catalog-row').evaluateAll((cards) =>
    cards.slice(0, 3).map((card) => card.querySelector('a[href^="/program/"]')?.getAttribute('href')),
  )
  assert.equal(picks.length, 3)
  assert.equal(new Set(picks).size, 3)
  const featured = picks.map(lookup)
  const first = featured[0]
  assert(canStart(first), 'Первая программа недоступна для подготовки заявки. Обновите каталог.')
  const alternatives = [...featured, ...items].filter((p) => p.id !== first.id && canStart(p))
  const other = alternatives.find((p) => p.max !== null) ?? alternatives[0]
  assert(other, 'Нужна вторая актуальная программа для проверки формы')
  const firstRow = $('.catalog-row').filter({ has: $('a[href="' + picks[0] + '"]') })
  await $('.guest-links a[href="#/register"]').click()
  await $('.auth-shell').waitFor()
  await capture('register')
  await form('register', { name: 'Алексей Смирнов', email, password })
  await $('.account').waitFor()
  await form('profile', { name: 'Алексей Смирнов', company: 'Студия Формат', region: 'Казань' })
  await $('[data-action="/profile"] [role="status"]').waitFor()
  await page.reload()
  await $('.account').waitFor()
  assert.equal(await $('[name=company]').inputValue(), 'Студия Формат')
  await form('password', { currentPassword: password, password: replacement })
  await $('[data-action="/password"] [role="status"]').waitFor()
  await $('.account-logout').click()
  await go('catalog', '.catalog-row')
  const firstCard = firstRow
  await firstCard.locator('.gb-bookmark').click()
  await $('.auth-shell').waitFor()
  await form('login', { email, password })
  await $('.account-error').waitFor()
  await form('login', { email, password: replacement })
  await firstCard.locator('.gb-bookmark[aria-pressed=true]').waitFor()
  await $('a[href="#/catalog?saved=1"]').first().click()
  await firstRow.waitFor()
  await checkPage(page)
  assert.equal(await $('.catalog-row').count(), 1)
  await firstRow
    .locator('a[href="' + picks[0] + '"]')
    .first()
    .click()
  await $('#root [data-program="' + first.id + '"]').waitFor()
  assert.equal(await $('.program-conditions a.program-link').first().getAttribute('href'), first.url)
  await $('.program-deadline a[href="#/apply/' + first.id + '"]').click()
  await $('.apply-form [name=title]').fill('Лаборатория материалов')
  const amount = first.max === null ? '' : String(Math.min(250000, first.max))
  await $('.apply-form [name=amount]').fill(amount)
  await $('.apply-form button[name=save]').click()
  await $('.application-card [data-status=draft]').waitFor()
  await $('.application-card .secondary').click()
  assert.equal(await $('.apply-form [name=title]').inputValue(), 'Лаборатория материалов')
  assert.equal(await $('.apply-form [name=amount]').inputValue(), amount)
  await $('.apply-form [name=description]').fill(
    'Разработка прототипа для тестирования новых материалов.',
  )
  await $('.apply-form button[name=submit]').click()
  await $('.application-card [data-status=review]').waitFor()
  assert.equal(await $('.application-card .application-program').getAttribute('href'), picks[0])
  await go('catalog', '.catalog-row')
  const firstResult = await $('.catalog-row a[href^="/program/"]').first().getAttribute('href')
  await $('.catalog-pagination a[rel=next]').click()
  await page.waitForURL((url) => url.pathname === '/catalog' && url.searchParams.get('page') === '2')
  await $('#root .catalog-row').first().waitFor()
  await checkPage(page)
  assert.notEqual(await $('.catalog-row a[href^="/program/"]').first().getAttribute('href'), firstResult)
  await page.goto(app.origin + '/#/catalog?kind=3')
  await page.waitForURL((url) => url.pathname === '/catalog' && url.search === '?kind=3' && !url.hash)
  await $('#root .catalog-row').first().waitFor()
  await checkPage(page)
  const accelerators = await $('.catalog-row a[href^="/program/"]').evaluateAll((links) =>
    links.map((link) => link.getAttribute('href')),
  )
  assert(accelerators.length)
  for (const href of accelerators) assert.equal(lookup(href).type, 'Акселератор')
  await go('admin', '.admin-shell')
  await go('confirmation', '.appointments-page')
  await go('sources', '#root .journal-heading')
  assert.equal(page.url(), app.origin + '/journal')
  const sample = items.find(
    (p) => p.source === 'gisp-index' && p.regions.some(name => name !== 'Вся Россия') && canStart(p),
  )
  if (sample) {
    const selected = sample.regions.find(name => name !== 'Вся Россия')
    await go('catalog?' + new URLSearchParams({ region: selected }), '.catalog-row')
    const rows = await $('.catalog-row a[href^="/program/"]').evaluateAll((links) =>
      links.map((a) => a.getAttribute('href')),
    )
    const region = new URL(page.url()).searchParams.get('region')
    assert.equal(region, selected)
    for (const row of rows) assert(lookup(row).regions.includes(region))
    await go('program/' + sample.id, '[data-program="' + sample.id + '"]')
    const hrefs = await $('.program-conditions .program-link').evaluateAll((links) =>
      links.map((a) => a.getAttribute('href')),
    )
    assert(hrefs.includes(sample.sourceUrl) && hrefs.includes(sample.url))
  }
  for (const width of [1440, 390, 320, 768, 1024]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1040 : 844 })
    for (const [path, sel] of [
      ['account', '.account'],
      ['applications', '.application-card'],
      ['apply/' + first.id, '[name=withdraw]'],
      ['apply/' + other.id, '[name=save]'],
      ['catalog', '.catalog-row'],
      ['journal', '.journal-heading'],
      [storyPath.slice(1), '.story-copy'],
      ...featured.map(({ id }) => ['program/' + id, '[data-program="' + id + '"]']),
      ['', '.welcome-kinds'],
    ]) {
      await go(path, sel)
      await capture(path.replace('/', '-') || 'home')
    }
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await $('.menu-toggle').click()
  await $('.main-nav a[href="#/applications"]').click()
  await $('.application-card .secondary').click()
  await $('[name=withdraw]').click()
  await $('.application-card [data-status=draft]').waitFor()
  await $('.application-card .secondary').click()
  await $('[name=delete]').click()
  await $('[name=confirm-delete]').click()
  await $('.applications-empty').waitFor()
  await $('.user-toggle').click()
  await $('.dropdown .signout').waitFor()
  assert.equal(await $('.dropdown a[href="/admin"]').count(), 0)
  assert.equal(await $('.dropdown').getByText('Админка').count(), 0)
  await checkPage(page)
  await $('.dropdown .signout').click()
  await $('.home').waitFor()
  await go('account', '.auth-shell')
  await capture('login')
  await $('.auth-switch a').click()
  await $('[name=name]').waitFor()
  await capture('register')
  await form('register', { name: 'Елена Орлова', email: 'elena@example.test', password })
  await $('.account').waitFor()
  assert.equal(await $('[name=company]').inputValue(), '')
  assert.equal(await $('.account-links b').first().textContent(), '0')
  assert.equal(await $('.account-links b').nth(1).textContent(), '0')
  await $('.recovery-panel summary').click()
  await form('recovery-code', { currentPassword: password })
  const code = await $('.recovery-output code').innerText()
  await $('.recovery-output button').click()
  await $('.account-logout').click()
  await $('.home').waitFor()
  await $('.guest-links a[href="#/login"]').click()
  await $('.forgot-link').click()
  await $('[name=code]').waitFor()
  await capture('recover')
  await form('recover', { email: 'elena@example.test', code, password: randomUUID() })
  await $('.account').waitFor()
  assert.equal(await $('.account-banner h2').innerText(), 'Елена Орлова')
  await $('.account-logout').click()
  await $('.home').waitFor()
  // Search for a different program from the one that tops the default catalogue.
  const target = featured[1]
  await $('.hero-search input').fill(target.title)
  await $('.hero-search button').click()
  await $('.catalog-row a[href="' + picks[1] + '"]')
    .first()
    .waitFor()
  await $('#root .catalog-row').first().waitFor()
  await checkPage(page)
  assert.equal(await $('.catalog-row .catalog-name').first().textContent(), target.title)
  assert.equal(new URL(page.url()).searchParams.get('q'), target.title)
  console.log('Browser flows passed')
} finally {
  if (errors.length) console.log(JSON.stringify(errors))
  await browser?.close()
  await app.close()
}
assert.deepEqual(errors, [])
