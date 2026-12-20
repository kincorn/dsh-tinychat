/**
 * Headless-browser verification of the icon toolbar, including the v1.3.1
 * computer-use switch at the end.
 *
 * Downloads nothing: uses the Playwright Chromium already cached by the host
 * and a running DSH Web GUI. Start it with:
 *   dsh --profile web --no-open --port 50311
 * and pass the token printed at startup via DSH_WEB_TEST_TOKEN. Override the
 * base URL with DSH_WEB_TEST_BASE; the Chromium path is auto-detected from
 * playwright-core, or can be set explicitly via DSH_CHROMIUM.
 *
 * Assertions:
 *   1. five role=switch buttons (four tool switches + 操作电脑);
 *   2. each has empty visible text and exactly one inline SVG;
 *   3. aria-label order 联网 / 文件 / Bash / 环境 / 操作电脑, with 操作电脑 immediately before the persona dropdown;
 *   4. each title carries its label plus an explanatory fragment;
 *   5. clicking a switch flips aria-checked and the Host state, then restores
 *      the original value (no lasting session change); 操作电脑 starts off;
 *   6. toolbar width < 320px, single switch <= 28px, and no wrap at 560px;
 *   7. no `slot entry crashed in 'conversation.input.left'` in the console;
 *   8. light/dark screenshots written to a temp dir (never the repository).
 *
 * It creates a brand-new session, selects the 微聊模式 preset from the UI,
 * asserts, then switches the session back to 标准模式 so the profile is not
 * left with a test session in tinychat mode.
 */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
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

const shotDir = mkdtempSync(join(tmpdir(), 'tinychat-toolbar-'))
console.log('screenshots:', shotDir)
console.log('launching browser…')
const browser = await chromium.launch({ executablePath: EXECUTABLE, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
const consoleErrors = []
page.on('console', msg => {
  if (msg.type() === 'error') {
    consoleErrors.push(msg.text())
    console.log(`  [browser console] ${msg.text().slice(0, 200)}`)
  }
})

try {
  console.log('navigating to', ENTRY)
  await page.goto(ENTRY, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(2500)

  // Dismiss the first-run preview notice if present.
  const continueBtn = page.getByRole('button', { name: '继续' })
  if (await continueBtn.count() > 0) {
    await continueBtn.first().click({ timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(400)
  }

  // Create a fresh session through the app's own UI, then select tinychat.
  // A fresh session keeps the test isolated from existing user sessions; the
  // preset is switched back to 标准模式 in the finally block.
  await page.keyboard.press('Control+Alt+n')
  await page.waitForTimeout(1200)
  let presetTrigger = page.getByRole('button', { name: /标准模式/ }).first()
  if (await presetTrigger.count() === 0) presetTrigger = page.getByRole('button', { name: /微聊模式/ }).first()
  if (await presetTrigger.count() === 0) throw new Error('preset selector not found in composer')
  await presetTrigger.click({ timeout: 8000 })
  await page.waitForTimeout(400)
  await page.getByRole('menuitem', { name: /微聊模式/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(1200)

  // The toolbar calls /api/tinychat/state?sessionId=<id>; read the id from
  // observed resource URLs rather than guessing internal store APIs.
  const sessionId = await page.evaluate(() => {
    const urls = performance.getEntriesByType('resource')
      .map(item => item.name)
      .filter(name => name.includes('/api/tinychat/state?sessionId='))
    return urls.length === 0 ? null : new URL(urls.at(-1)).searchParams.get('sessionId')
  })
  checkTrue('current session id observed from toolbar state request', typeof sessionId === 'string' && sessionId !== '')
  const readState = () => page.evaluate(async (id) => {
    const response = await fetch(`/api/tinychat/state?sessionId=${encodeURIComponent(id)}`)
    return response.json()
  }, sessionId)

  let switches = page.getByRole('switch')
  check('toolbar renders five tool switches', await switches.count(), 5)
  if (await switches.count() !== 5) {
    console.log('body tail:', (await page.locator('body').innerText()).slice(-800))
    throw new Error('toolbar did not render; cannot continue assertions')
  }

  const labels = ['联网', '文件', 'Bash', '环境', '操作电脑']
  const fragments = ['web_search', 'read 固定可用', 'pwsh', '日期', 'cua_run_code']
  for (let i = 0; i < labels.length; i++) {
    const btn = switches.nth(i)
    check(`switch ${i} innerText empty`, (await btn.innerText()).trim(), '')
    check(`switch ${i} svg count`, await btn.locator('svg').count(), 1)
    check(`switch ${i} aria-label`, await btn.getAttribute('aria-label'), labels[i])
    const title = await btn.getAttribute('title') ?? ''
    checkTrue(`switch ${i} title has label`, title.includes(labels[i]))
    checkTrue(`switch ${i} title has fragment`, title.includes(fragments[i]))
  }

  // Width measurements.
  const firstBox = await switches.first().boundingBox()
  checkTrue(`single switch width <= 28 (got ${firstBox?.width})`, firstBox !== null && firstBox.width <= 28)
  const row = switches.first().locator('xpath=..')
  const controlOrder = await row.evaluate(element => [...element.children].map((child) => {
    if (child.tagName === 'BUTTON' && child.getAttribute('role') === 'switch') {
      return child.getAttribute('aria-label')
    }
    if (child.tagName === 'SPAN' && child.querySelector('select')) return '人设'
    return null
  }).filter(Boolean))
  check('操作电脑 follows the four tool switches and precedes the persona dropdown',
    controlOrder, ['联网', '文件', 'Bash', '环境', '操作电脑', '人设'])
  const rowBox = await row.boundingBox()
  // Five 26px switches, gaps and the persona select; 320px keeps the row on
  // one line in a 1440px window while still catching accidental label text.
  checkTrue(`toolbar row width < 320 (got ${rowBox?.width})`, rowBox !== null && rowBox.width < 320)
  const wideHeight = rowBox?.height ?? 0
  await page.setViewportSize({ width: 560, height: 900 })
  await page.waitForTimeout(200)
  const narrowBox = await row.boundingBox()
  check('no wrap at 560px (height matches)', Math.round(narrowBox?.height ?? -1), Math.round(wideHeight))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForTimeout(200)

  // Interaction: flip first switch, confirm aria-checked, then restore.
  const beforeChecked = await switches.first().getAttribute('aria-checked')
  await switches.first().click()
  await page.waitForTimeout(400)
  check('aria-checked flips on click', await switches.first().getAttribute('aria-checked'), beforeChecked === 'true' ? 'false' : 'true')
  await switches.first().click()
  await page.waitForTimeout(400)
  check('aria-checked restored', await switches.first().getAttribute('aria-checked'), beforeChecked)

  // Computer use starts off for a new session; its switch persists through the
  // same Host state route and restores cleanly.
  const cua = switches.last()
  check('操作电脑 starts off in a new session', await cua.getAttribute('aria-checked'), 'false')
  check('Host state also starts with cua off', (await readState()).state.cua, false)
  await cua.click()
  await page.waitForTimeout(500)
  check('操作电脑 aria-checked turns on', await cua.getAttribute('aria-checked'), 'true')
  check('Host session state stores cua on', (await readState()).state.cua, true)
  await cua.click()
  await page.waitForTimeout(500)
  check('操作电脑 aria-checked restores off', await cua.getAttribute('aria-checked'), 'false')
  check('Host session state restores cua off', (await readState()).state.cua, false)

  // Screenshots in light and dark themes (temp dir only). The theme control
  // is in 账号菜单 → 设置 → 通用设置 → 外观 (浅色 / 深色 / 跟随系统).
  await page.screenshot({ path: join(shotDir, 'toolbar-light.png') })
  await page.getByRole('button', { name: '账号菜单' }).first().click({ timeout: 8000 })
  await page.waitForTimeout(300)
  await page.getByRole('menuitem', { name: /设置/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: /通用设置/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: '深色', exact: true }).click({ timeout: 5000 })
  await page.waitForTimeout(400)
  // Return to the conversation to capture the toolbar in dark theme.
  await page.getByRole('button', { name: '关闭' }).first().click({ timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(shotDir, 'toolbar-dark.png') })
  // Restore light theme so the profile is left as found.
  await page.getByRole('button', { name: '账号菜单' }).first().click({ timeout: 8000 })
  await page.waitForTimeout(300)
  await page.getByRole('menuitem', { name: /设置/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: /通用设置/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: '浅色', exact: true }).click({ timeout: 5000 })
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: '关闭' }).first().click({ timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(400)

  // Console must not contain a slot crash.
  const crashed = consoleErrors.filter(t => t.includes("slot entry crashed in 'conversation.input.left'"))
  check('no slot entry crash', crashed.length, 0)

  console.log(`\nscreenshots saved to ${shotDir} (session ${sessionId})`)
} catch (error) {
  failures += 1
  console.error('TEST ERROR:', error?.stack ?? error)
} finally {
  // Restore the test session to 标准模式 so the profile is left as found.
  try {
    const trigger = page.getByRole('button', { name: /微聊模式/ }).first()
    if (await trigger.count() > 0) {
      await trigger.click({ timeout: 5000 })
      await page.waitForTimeout(300)
      await page.getByRole('menuitem', { name: /标准模式/ }).first().click({ timeout: 5000 })
      await page.waitForTimeout(500)
      console.log('restored preset to 标准模式')
    }
  } catch (e) {
    console.log('preset restore skipped:', e.message)
  }
  await browser.close()
}

console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures} failing checks)`}\n`)
process.exit(failures === 0 ? 0 : 1)
