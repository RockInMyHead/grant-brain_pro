// Explicit online smoke test. One lookup against the live FNS registry, using a public company.
import assert from 'node:assert/strict'
import { Console } from 'node:console'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { chromium } from 'playwright-core'
import { fixture } from './fixture.mjs'

const inn = '0231009032'
const invalid = inn.slice(0, -1) + '0'
const containsInn = value => [inn, invalid].some(id => String(value).includes(id))
const shots = process.env.SCREENSHOTS
const issues = new Set()
const originalConsole = globalThis.console
globalThis.console = new Console(new Writable({
  write(chunk, _, done) {
    if (containsInn(chunk)) issues.add('ИНН в журнале сервера')
    done()
  },
}))
let app, browser
try {
  app = await fixture({ publicOrigin: 'https://grantbrain.ru' })
  const endpoint = app.origin + '/api/support/by-inn'
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ locale: 'ru', viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(15_000)
  let submitted = false, lookups = 0
  page.on('pageerror', () => issues.add('Ошибка JavaScript'))
  page.on('framenavigated', frame => { if (containsInn(frame.url())) issues.add('ИНН в истории переходов') })
  page.on('console', msg => { if (containsInn(msg.text())) issues.add('ИНН в консоли браузера') })
  page.on('request', req => {
    if (containsInn(req.url()) || containsInn(req.headers().referer)) issues.add('ИНН в URL или Referer')
    if (req.url() === endpoint) lookups++
    if (containsInn(req.postData()) && (!submitted || req.url() !== endpoint)) issues.add('Лишняя отправка ИНН')
  })

  async function checkPrivacy() {
    const metadata = await page.evaluate(() => [
      location.href, history.state, document.referrer, document.head.innerHTML, localStorage, sessionStorage,
      ...Array.from(document.querySelectorAll('script[type="application/ld+json"]'), node => node.textContent),
    ].map(value => typeof value === 'string' ? value : JSON.stringify(value)))
    assert(!metadata.some(containsInn), 'ИНН в навигации, метаданных или хранилище браузера')
  }

  async function capture(state) {
    await checkPrivacy()
    assert.equal(await page.locator('main').count(), 1)
    assert.equal(await page.locator('.site-head').count(), 1)
    for (const width of [1440, 390, 320, 768]) {
      await page.setViewportSize({ width, height: width === 1440 ? 960 : 844 })
      const overflow = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        await document.fonts.ready
        await Promise.all(Array.from(document.images, img => { img.loading = 'eager'; return img.decode() }))
        return [document.documentElement, ...document.querySelectorAll('h1,h2,h3,p,button,strong,dd,a')]
          .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 3)
          .map(el => [el.tagName, el.className])
      })
      assert.deepEqual(overflow, [], state + ' ' + width + 'px')
      if (shots && [1440, 390].includes(width)) {
        mkdirSync(shots, { recursive: true })
        await page.screenshot({ path: join(shots, 'inn-' + state + '-' + width + '.png'),
          fullPage: true, animations: 'disabled', style: '.inn-form input { -webkit-text-security: disc }' })
      }
    }
  }

  await page.goto(app.origin)
  await page.locator('#root .main-nav a[href="/podbor"]').click()
  const input = page.locator('#root .inn-form input')
  const submit = page.locator('#root .inn-form button[type=submit]')
  await input.waitFor()
  await capture('form')
  await input.fill(invalid)
  await submit.click()
  await page.locator('main [role=alert]').first().waitFor()
  assert(await input.isEditable())
  await checkPrivacy()
  await page.goto(app.origin)
  await page.locator('#root .welcome-hero .inn-form #business-inn').waitFor()
  await capture('home')
  assert.equal(await input.inputValue(), '')
  await input.fill(inn)
  await checkPrivacy()
  assert.equal(lookups, 0, 'Лишний запрос до подтверждения корректного ИНН')
  submitted = true
  const [response] = await Promise.all([
    page.waitForResponse(res => res.url() === endpoint, { timeout: 30_000 }), submit.click(),
  ])
  assert.equal(response.status(), 200, 'Проверьте доступность реестра ФНС')
  assert.equal(response.request().method(), 'POST')
  assert(response.request().postDataJSON().inn === inn)
  assert.match(response.headers()['cache-control'], /no-store/)
  const { profile, matches } = await response.json()
  assert.equal(profile.type, 'company')
  assert.equal(profile.okved, '47.11')
  assert.match(profile.region, /Башкортостан/i)
  assert(matches.length > 0 && matches.every(item => item.reasons?.length && Array.isArray(item.checks)))
  await page.locator('.inn-profile').waitFor()
  assert.equal(page.url(), app.origin + '/podbor')
  assert.equal(await input.count(), 0)
  assert(!containsInn(await page.locator('.inn-profile').innerText()), 'Полный ИНН в профиле')
  const cards = page.locator('.inn-results .catalog-row a.catalog-name')
  await cards.first().waitFor()
  const paths = await cards.evaluateAll(nodes => nodes.map(link => link.getAttribute('href')))
  assert(paths.every(path => matches.some(item => '/program/' + item.id === path)))
  assert.equal(new Set(paths).size, paths.length)
  await capture('results')
  const more = page.locator('.inn-more')
  if (await more.count()) {
    await more.click()
    assert(await cards.count() > paths.length)
  }
  await page.locator('.inn-top .secondary').click()
  await input.waitFor()
  assert.equal(await input.inputValue(), '')
  assert.equal(await page.locator('.inn-profile').count(), 0)
  await checkPrivacy()
  assert.equal(lookups, 1)
  assert.deepEqual([...issues], [])
} catch (error) {
  throw new Error(error.message.replaceAll(inn, '[ИНН]').replaceAll(invalid, '[ИНН]'))
} finally {
  globalThis.console = originalConsole
  await browser?.close()
  await app?.close()
}
console.log('Проверка подбора по ИНН прошла')
