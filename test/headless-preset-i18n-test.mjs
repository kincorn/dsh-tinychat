/**
 * Headless-browser verification of v1.3.3: the tinychat Agent preset's card
 * copy and its picker entries come from the per-language locale packs in both
 * Chinese and English, and follow a runtime language switch without a reload.
 *
 * Uses the same conventions as the other headless tests: a running DSH Web
 * GUI, DSH_WEB_TEST_BASE / DSH_WEB_TEST_TOKEN, and the cached Playwright
 * Chromium. The language preference is restored in `finally`, together with
 * the test session's preset.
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

const langNow = () => page.evaluate(() => document.documentElement.lang || '')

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
async function setLanguageReload(label) {
  await dismissMenus()
  await page.getByRole('button', { name: /账号|Account/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(250)
  await page.getByRole('menuitem', { name: /设置|Settings/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: /通用设置|General/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(350)
  await page.getByRole('button', { name: /^(中文|English)$/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(250)
  await page.getByRole('menuitem', { name: label, exact: true }).first().click({ timeout: 8000 })
  await page.waitForTimeout(500)
  await refresh()
}

async function openSettings() {
  await dismissMenus()
  await page.getByRole('button', { name: /账号|Account/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(250)
  await page.getByRole('menuitem', { name: /设置|Settings/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(600)
}

async function closeSettings() {
  const close = page.getByRole('button', { name: /^(关闭|Close)$/ }).first()
  if (await close.count() > 0) await close.click({ timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(600)
}

async function gotoGeneral() {
  await page.getByRole('button', { name: /通用设置|General/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(400)
}

async function gotoAgentPresets() {
  await page.getByRole('button', { name: /^(Agent 预设|Agent presets)$/ }).last().click({ timeout: 8000 })
  await page.waitForTimeout(800)
}

/** Pick a language from the General page without reloading the app. */
async function pickLanguage(label) {
  await page.getByRole('button', { name: /^(中文|English)$/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(250)
  await page.getByRole('menuitem', { name: label, exact: true }).first().click({ timeout: 8000 })
  await page.waitForTimeout(900)
}

/** Text of the tinychat card in Settings → Agent presets. */
async function tinychatCardText() {
  const card = page.locator('li[data-agent-preset-id="tinychat"]')
  await card.first().waitFor({ state: 'visible', timeout: 8000 })
  return card.first().innerText()
}

/** The new-session preset chip (outside Settings). */
function presetChip(name) {
  return page.getByRole('button', { name, exact: true }).first()
}

/** Open the preset picker by its chip name and return the matching menu item text. */
async function openPresetMenuAndRead(name) {
  await presetChip(name).click({ timeout: 8000 })
  await page.waitForTimeout(400)
  const texts = await page.getByRole('menuitem').allInnerTexts()
  return texts.find(text => text.includes(name)) ?? ''
}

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

  // Start from Chinese so the selectors are unambiguous.
  if (!originalLang.startsWith('zh')) await setLanguageReload('中文')
  checkTrue('starts in Chinese', (await langNow()).startsWith('zh'))

  // Fresh session, then select tinychat through the app's own preset menu.
  await page.keyboard.press('Control+Alt+n')
  await page.waitForTimeout(1200)
  await page.getByRole('button', { name: /标准模式/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(400)
  await page.getByRole('menuitem', { name: /微聊模式/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(1500)
  await dismissMenus()

  // ── Chinese: preset chip, picker entry (name + description), settings card.
  check('Chinese preset chip shows the localized name',
    await page.getByRole('button', { name: '微聊模式', exact: true }).count(), 1)
  let menuItem = await openPresetMenuAndRead('微聊模式')
  checkTrue('Chinese picker entry shows the preset name', menuItem.includes('微聊模式'))
  checkTrue('Chinese picker entry shows the Chinese description', menuItem.includes('零额外开销的聊天模式'))
  await dismissMenus()

  await openSettings()
  await gotoAgentPresets()
  let card = await tinychatCardText()
  checkTrue('Chinese preset card shows the name', card.includes('微聊模式'))
  checkTrue('Chinese preset card shows the Chinese description', card.includes('零额外开销的聊天模式'))
  checkTrue('Chinese preset card has no English description yet', !card.includes('Zero-overhead chat mode'))

  // ── Switch the language at runtime; no reload in this part of the flow.
  await gotoGeneral()
  await pickLanguage('English')
  checkTrue('html lang switches to English', (await langNow()).startsWith('en'))
  await closeSettings()
  check('English preset chip updates live without reload',
    await page.getByRole('button', { name: 'Tinychat', exact: true }).count(), 1)
  menuItem = await openPresetMenuAndRead('Tinychat')
  checkTrue('English picker entry shows the preset name', menuItem.includes('Tinychat'))
  checkTrue('English picker entry shows the English description', menuItem.includes('Zero-overhead chat mode'))
  await dismissMenus()

  await openSettings()
  await gotoAgentPresets()
  card = await tinychatCardText()
  checkTrue('English preset card shows the name', card.includes('Tinychat'))
  checkTrue('English preset card shows the English description', card.includes('Zero-overhead chat mode'))
  checkTrue('English preset card has no Chinese name', !card.includes('微聊模式'))

  // ── Switch back and confirm the copy follows in the other direction too.
  await gotoGeneral()
  await pickLanguage('中文')
  checkTrue('html lang switches back to Chinese', (await langNow()).startsWith('zh'))
  await closeSettings()
  check('Chinese preset chip returns live',
    await page.getByRole('button', { name: '微聊模式', exact: true }).count(), 1)
  menuItem = await openPresetMenuAndRead('微聊模式')
  checkTrue('Chinese picker description returns', menuItem.includes('零额外开销的聊天模式'))
  await dismissMenus()

  await openSettings()
  await gotoAgentPresets()
  card = await tinychatCardText()
  checkTrue('Chinese preset card returns', card.includes('微聊模式') && card.includes('零额外开销的聊天模式'))
  await closeSettings()

  const crashed = consoleErrors.filter(t => t.includes('slot entry crashed'))
  check('no slot entry crash', crashed.length, 0)
} catch (error) {
  failures += 1
  console.error('TEST ERROR:', error?.stack ?? error)
} finally {
  try {
    await refresh()
    const lang = await langNow()
    const wantChinese = originalLang.startsWith('zh')
    if (lang.startsWith('zh') !== wantChinese) await setLanguageReload(wantChinese ? '中文' : 'English')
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
