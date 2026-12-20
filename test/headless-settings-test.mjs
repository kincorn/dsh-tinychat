/**
 * Headless-browser verification of the tinychat settings persistence bug.
 *
 * Downloads nothing: uses the Playwright Chromium already cached by the host
 * and an already-running DSH Web GUI (DSH_WEB_TEST_BASE, default
 * http://127.0.0.1:50311; token via DSH_WEB_TEST_TOKEN).
 *
 * Scenario (mirrors the user's report):
 *   1. Open the real GUI, go to Settings → 微聊模式.
 *   2. Check sub-option checkboxes in the 环境子项 / 文件子项 groups.
 *   3. Close the settings page, reopen it.
 *   4. Assert the checked items still match what was set.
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

process.on('unhandledRejection', (e) => {
  console.error('UNHANDLED:', e?.message ?? e)
  process.exit(2)
})
console.log('launching browser…')
const browser = await chromium.launch({ executablePath: EXECUTABLE, headless: true })
console.log('browser launched')
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
page.on('console', msg => {
  if (msg.type() === 'error') console.log(`  [browser console] ${msg.text().slice(0, 200)}`)
})

try {
  console.log('navigating to', ENTRY)
  await page.goto(ENTRY, { waitUntil: 'domcontentloaded', timeout: 30000 })
  console.log('navigated')
  await page.waitForTimeout(2500)
  console.log('url:', page.url())
  console.log('body text:', (await page.locator('body').innerText({ timeout: 5000 }).catch(e => `ERR ${e.message}`)).slice(0, 500))
  console.log('title:', await page.title().catch(e => `ERR ${e.message}`))

  // Read the shipped config through the API so the test can restore it later.
  const apiConfig = await page.evaluate(async () => {
    const r = await fetch('/api/tinychat/config')
    return r.json()
  })
  console.log('config before:', JSON.stringify({
    defaults: apiConfig.defaults,
    fileOptions: apiConfig.fileOptions,
    envOptions: apiConfig.envOptions,
  }))

  // DSH Web opens Settings from the account menu, not a URL route. Dismiss the
  // first-run preview notice first, then use 账号菜单 → 设置.
  async function dismissNotice() {
    const btn = page.getByRole('button', { name: '继续' })
    if (await btn.count() > 0) {
      await btn.first().click({ timeout: 5000 }).catch(() => {})
      await page.waitForTimeout(400)
    }
  }
  async function openSettings() {
    await dismissNotice()
    await page.getByRole('button', { name: '账号菜单' }).first().click({ timeout: 8000 })
    await page.waitForTimeout(400)
    await page.getByRole('menuitem', { name: /设置/ }).first().click({ timeout: 8000 })
    await page.waitForTimeout(1000)
    // Click the settings nav item to render its section. Once a tinychat
    // session is active the composer preset button has the same label and
    // comes first in DOM order, so select the last matching button (the nav).
    const nav = page.getByRole('button', { name: '微聊模式', exact: true })
    if (await nav.count() > 0) {
      await nav.last().click({ timeout: 8000 })
      await page.waitForTimeout(1000)
    }
  }
  async function closeSettings() {
    const close = page.getByRole('button', { name: '关闭', exact: true }).first()
    if (await close.count() > 0) {
      await close.click({ timeout: 5000 }).catch(async () => {
        await page.keyboard.press('Escape')
      })
    } else {
      await page.keyboard.press('Escape')
    }
    await page.getByRole('heading', { name: '新建会话默认值' })
      .waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {})
    await page.waitForTimeout(500)
  }
  await openSettings()
  console.log('settings url:', page.url())

  // The tinychat settings render as sibling sections under the settings panel;
  // locate them by their literal group headings.
  const section = page.locator('section')
  const sectionExists = await page.getByRole('heading', { name: '环境子项' }).count() > 0
    && await page.getByRole('heading', { name: '文件子项' }).count() > 0
  console.log('tinychat settings section found:', sectionExists)

  if (!sectionExists) {
    const headings = await page.locator('h1,h2,h3,h4').allTextContents()
    console.log('visible headings:', JSON.stringify(headings.slice(0, 30)))
    throw new Error('tinychat settings section not found in the Web GUI')
  }

  // Identify the checkboxes in the 环境子项 and 文件子项 groups by their labels.
  const envSection = section.filter({ has: page.getByRole('heading', { name: '环境子项' }) })
  const fileSection = section.filter({ has: page.getByRole('heading', { name: '文件子项' }) })
  const defaultsSection = section.filter({ has: page.getByRole('heading', { name: '新建会话默认值' }) })

  // Each row is a <label> wrapping the checkbox and its text, so getByLabel
  // works; fall back to the row's checkbox if the accessible name differs.
  const rowCheckbox = (scope, text) => scope.locator('label', { hasText: text }).first().locator('input[type=checkbox]')
  const envWeekday = rowCheckbox(envSection, '星期')
  const fileReadImage = rowCheckbox(fileSection, '图像读取')
  const fileWrite = rowCheckbox(fileSection, '新建')
  const cuaDefault = rowCheckbox(defaultsSection, '操作电脑')
  console.log('checkbox counts:', {
    envWeekday: await envWeekday.count(),
    fileReadImage: await fileReadImage.count(),
    fileWrite: await fileWrite.count(),
    cuaDefault: await cuaDefault.count(),
  })

  const before = await page.evaluate(async () => {
    const r = await fetch('/api/tinychat/config')
    return r.json()
  })
  const target = {
    envWeekday: !before.envOptions.weekday,
    fileReadImage: !before.fileOptions.readImage,
    fileWrite: !before.fileOptions.write,
    cua: !before.defaults.cua,
  }
  check('操作电脑 default checkbox matches the config API', await cuaDefault.isChecked(), before.defaults.cua === true)
  console.log('toggling to:', JSON.stringify(target))

  await envWeekday.setChecked(target.envWeekday)
  await page.waitForTimeout(400)
  await fileReadImage.setChecked(target.fileReadImage)
  await page.waitForTimeout(400)
  await fileWrite.setChecked(target.fileWrite)
  await page.waitForTimeout(400)
  await cuaDefault.setChecked(target.cua)
  await page.waitForTimeout(800)

  // Close the settings page the way a user would, then reopen it.
  await closeSettings()
  await openSettings()
  await page.waitForTimeout(600)

  const section2 = page.locator('section')
  if (await page.getByRole('heading', { name: '环境子项' }).count() === 0) {
    const headings = await page.locator('h1,h2,h3,h4').allTextContents()
    console.log('visible headings after reopen:', JSON.stringify(headings.slice(0, 30)))
    throw new Error('tinychat settings section not found after reopening settings')
  }
  const envSection2 = section2.filter({ has: page.getByRole('heading', { name: '环境子项' }) })
  const fileSection2 = section2.filter({ has: page.getByRole('heading', { name: '文件子项' }) })
  const defaultsSection2 = section2.filter({ has: page.getByRole('heading', { name: '新建会话默认值' }) })

  check('环境子项 / 星期 persisted', await rowCheckbox(envSection2, '星期').isChecked(), target.envWeekday)
  check('文件子项 / 图像读取 persisted', await rowCheckbox(fileSection2, '图像读取').isChecked(), target.fileReadImage)
  check('文件子项 / 新建覆盖 persisted', await rowCheckbox(fileSection2, '新建').isChecked(), target.fileWrite)
  check('新建会话默认值 / 操作电脑 persisted',
    await rowCheckbox(defaultsSection2, '操作电脑').isChecked(), target.cua)

  // Also verify through the API that the persisted values match the UI.
  const after = await page.evaluate(async () => {
    const r = await fetch('/api/tinychat/config')
    return r.json()
  })
  console.log('config after:', JSON.stringify({
    defaults: after.defaults, fileOptions: after.fileOptions, envOptions: after.envOptions,
  }))
  check('API weekday matches', after.envOptions.weekday, target.envWeekday)
  check('API readImage matches', after.fileOptions.readImage, target.fileReadImage)
  check('API write matches', after.fileOptions.write, target.fileWrite)
  check('API untouched date default survives', after.envOptions.date, before.envOptions.date)
  check('API untouched device sub-option survives', after.envOptions.device, before.envOptions.device)
  check('API cua default matches', after.defaults.cua, target.cua)

  // Restore the original config so the user's profile is unchanged.
  await page.evaluate(async (cfg) => {
    const r = await fetch('/api/tinychat/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        defaults: cfg.defaults,
        fileOptions: cfg.fileOptions,
        envOptions: cfg.envOptions,
        customPersonas: cfg.customPersonas,
      }),
    })
    if (!r.ok) throw new Error(`restore HTTP ${r.status}`)
  }, apiConfig)
  await page.waitForTimeout(500)
  const restored = await page.evaluate(async () => (await fetch('/api/tinychat/config')).json())
  check('profile restored: defaults', restored.defaults, apiConfig.defaults)
  check('profile restored: fileOptions', restored.fileOptions, apiConfig.fileOptions)
  check('profile restored: envOptions', restored.envOptions, apiConfig.envOptions)

} catch (error) {
  failures += 1
  console.error('TEST ERROR:', error?.stack ?? error)
} finally {
  await browser.close()
}

console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures} failing checks)`}\n`)
process.exit(failures === 0 ? 0 : 1)
