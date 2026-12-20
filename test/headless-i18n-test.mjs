/**
 * Headless-browser verification of the bilingual UI: every visible toolbar and
 * settings string follows the DSH language preference without a page reload.
 *
 * Uses the same conventions as the other headless tests: a running DSH Web
 * GUI, DSH_WEB_TEST_BASE / DSH_WEB_TEST_TOKEN, and the cached Playwright
 * Chromium. The language preference is restored to its original value and the
 * test session is switched back to the standard preset in `finally`.
 */
import { loadChromium, resolveChromium } from './chromium.mjs'

const { chromium } = loadChromium()

const BASE = process.env.DSH_WEB_TEST_BASE ?? 'http://127.0.0.1:50311'
const TOKEN = process.env.DSH_WEB_TEST_TOKEN ?? ''
const ENTRY = TOKEN === '' ? BASE : `${BASE}/?token=${TOKEN}`
const EXECUTABLE = resolveChromium(chromium)

let failures = 0
function check(label, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) console.log(`  ok   ${label}`)
  else { failures += 1; console.log(`  FAIL ${label}: expected ${e}, got ${a}`) }
}
function checkTrue(label, value) {
  if (value) console.log(`  ok   ${label}`)
  else { failures += 1; console.log(`  FAIL ${label}: expected truthy, got ${JSON.stringify(value)}`) }
}

process.on('unhandledRejection', (e) => {
  console.error('UNHANDLED:', e?.message ?? e)
  process.exit(2)
})

const CHINESE = ['联网', '文件', 'Bash', '环境', '操作电脑']
const ENGLISH = ['Web', 'Files', 'Bash', 'Environment', 'Computer use']

const browser = await chromium.launch({ executablePath: EXECUTABLE, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
const consoleErrors = []
page.on('console', msg => {
  if (msg.type() === 'error') consoleErrors.push(msg.text())
})

/** Close any portaled menu (preset, account, language) before the next click. */
async function dismissMenus() {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(120)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(180)
}

/** Reload to dismiss portaled settings menus after reading/writing a preference. */
async function refresh() {
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(2200)
  const continueBtn = page.getByRole('button', { name: /继续|Continue/ })
  if (await continueBtn.count() > 0) {
    await continueBtn.first().click({ timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(350)
  }
}

/** Open Settings → General and pick a language by its self-described label. */
async function setLanguage(label, beforeReload) {
  await dismissMenus()
  await page.getByRole('button', { name: /账号|Account/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(250)
  await page.getByRole('menuitem', { name: /设置|Settings/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: /通用设置|General/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(350)
  await page.getByRole('button', {
    name: /^(中文|English|日本語|Español|Français|Deutsch|Русский|Português)$/,
  }).first().click({ timeout: 8000 })
  await page.waitForTimeout(250)
  await page.getByRole('menuitem', { name: label, exact: true }).first().click({ timeout: 8000 })
  await page.waitForTimeout(500)
  if (beforeReload !== undefined) await beforeReload()
  await refresh()
}

/** Open the tinychat section in Settings, return its text, then dismiss it. */
async function readTinychatSettings() {
  await dismissMenus()
  await page.getByRole('button', { name: /账号|Account/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(250)
  await page.getByRole('menuitem', { name: /设置|Settings/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(600)
  // `.last()` selects the settings nav cell; `.first()` would hit the composer
  // preset selector, which may still be covered by its own menu.
  await page.getByRole('button', { name: /微聊模式|Tinychat/ }).last().click({ timeout: 8000 })
  await page.waitForTimeout(500)
  const text = await page.locator('body').innerText()
  await refresh()
  return text
}

const langNow = () => page.evaluate(() => document.documentElement.lang || '')
const readLabels = () => page.getByRole('switch').evaluateAll(nodes => nodes.map(n => ({
  label: n.getAttribute('aria-label'),
  title: n.getAttribute('title'),
})))

let originalLang = 'zh'
try {
  console.log('navigating to', ENTRY)
  await page.goto(ENTRY, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(2500)
  originalLang = await langNow()
  const continueBtn = page.getByRole('button', { name: /继续|Continue/ })
  if (await continueBtn.count() > 0) {
    await continueBtn.first().click({ timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(400)
  }

  // Start from Chinese so the preset selectors are unambiguous.
  if (!originalLang.startsWith('zh')) await setLanguage('中文')
  checkTrue('starts in Chinese', (await langNow()).startsWith('zh'))

  // Fresh session, then select tinychat through the app's own preset menu.
  await page.keyboard.press('Control+Alt+n')
  await page.waitForTimeout(1200)
  await page.getByRole('button', { name: /标准模式/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(400)
  await page.getByRole('menuitem', { name: /微聊模式/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(1200)
  await dismissMenus()

  check('Chinese toolbar renders five switches', await page.getByRole('switch').count(), 5)
  let observed = await readLabels()
  check('Chinese aria-labels', observed.map(item => item.label), CHINESE)
  checkTrue('Chinese title uses full-width colon', observed[0].title.startsWith('联网：'))

  let chineseSettings = await readTinychatSettings()
  checkTrue('Chinese settings heading', chineseSettings.includes('新建会话默认值'))
  checkTrue('Chinese persona management', chineseSettings.includes('人设管理'))

  // Switch the DSH language at runtime; the preference persists across reload.
  await setLanguage('English', async () => {
    checkTrue('html lang switches without reload', (await langNow()).startsWith('en'))
    checkTrue('settings section label switches live',
      await page.getByRole('button', { name: /Tinychat/ }).count() > 0)
  })
  checkTrue('html lang follows the preference', (await langNow()).startsWith('en'))

  observed = await readLabels()
  check('English aria-labels', observed.map(item => item.label), ENGLISH)
  checkTrue('English title uses ASCII colon', observed[0].title.startsWith('Web: '))
  checkTrue('English title keeps API field name', observed[1].title.includes('read_image'))

  const personaDropdown = page.locator('span[aria-label="Persona"] select')
  check('persona dropdown is localized', await personaDropdown.count(), 1)
  checkTrue('persona options are localized', (await personaDropdown.locator('option').allTextContents()).includes('Assistant'))

  const englishSettings = await readTinychatSettings()
  for (const heading of ['New-session defaults', 'Environment sub-options', 'File sub-options', 'Personas']) {
    checkTrue(`English settings heading: ${heading}`, englishSettings.includes(heading))
  }
  checkTrue('English switch is localized to Computer use', englishSettings.includes('Computer use'))
  checkTrue('Chinese setting copy is gone', !englishSettings.includes('人设管理'))

  // Switch back and confirm the toolbar follows again in the other direction.
  await setLanguage('中文')
  checkTrue('html lang restored to Chinese', (await langNow()).startsWith('zh'))
  observed = await readLabels()
  check('Chinese aria-labels restored', observed.map(item => item.label), CHINESE)
  chineseSettings = await readTinychatSettings()
  checkTrue('Chinese settings restored', chineseSettings.includes('新建会话默认值'))

  const crashed = consoleErrors.filter(t => t.includes('slot entry crashed'))
  check('no slot entry crash', crashed.length, 0)
} catch (error) {
  failures += 1
  console.error('TEST ERROR:', error?.stack ?? error)
} finally {
  try {
    const lang = await langNow()
    const wantChinese = originalLang.startsWith('zh')
    if (lang.startsWith('zh') !== wantChinese) await setLanguage(wantChinese ? '中文' : 'English')
    const trigger = page.getByRole('button', { name: /微聊模式|Tinychat/ }).first()
    if (await trigger.count() > 0) {
      await trigger.click({ timeout: 5000 })
      await page.waitForTimeout(300)
      const standard = page.getByRole('menuitem', { name: /标准模式|Standard/ }).first()
      if (await standard.count() > 0) await standard.click({ timeout: 5000 })
      await page.waitForTimeout(500)
    }
  } catch (e) {
    console.log('cleanup skipped:', e.message)
  }
  await browser.close()
}

console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures} failing checks)`}\n`)
process.exit(failures === 0 ? 0 : 1)
