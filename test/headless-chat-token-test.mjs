// End-to-end dialogue test: the first all-off tinychat turn must stay tiny.
// Requires a configured model route in the test web profile.
import { loadChromium, resolveChromium } from './chromium.mjs'

const { chromium } = loadChromium()
const BASE = process.env.DSH_WEB_TEST_BASE ?? 'http://127.0.0.1:50311'
const TOKEN = process.env.DSH_WEB_TEST_TOKEN ?? ''
const ENTRY = TOKEN === '' ? BASE : `${BASE}/?token=${TOKEN}`
const TOKEN_BUDGET = Number(process.env.DSH_CHAT_TOKEN_LIMIT ?? 64)
let failures = 0
const check = (label, actual, expected) => {
  const a = JSON.stringify(actual)
  if (a === JSON.stringify(expected)) console.log(`  ok   ${label}`)
  else { failures += 1; console.log(`  FAIL ${label}: expected ${JSON.stringify(expected)}, got ${a}`) }
}

const browser = await chromium.launch({ executablePath: resolveChromium(chromium), headless: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
const getConfig = () => page.evaluate(async () => (await fetch('/api/tinychat/config')).json())
const postJson = (path, body) => page.evaluate(async ({ path, body }) => {
  const response = await fetch(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`POST ${path}: HTTP ${response.status}`)
}, { path, body })

try {
  await page.goto(ENTRY, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(2200)
  const continueButton = page.getByRole('button', { name: '继续' })
  if (await continueButton.count() > 0) { await continueButton.first().click().catch(() => {}); await page.waitForTimeout(300) }
  const original = await getConfig()
  await postJson('/api/tinychat/config', { agents: { userGlobal: false, project: false } })

  await page.keyboard.press('Control+Alt+n')
  await page.waitForTimeout(1200)
  let trigger = page.getByRole('button', { name: /标准模式/ }).first()
  if (await trigger.count() === 0) trigger = page.getByRole('button', { name: /微聊模式/ }).first()
  await trigger.click({ timeout: 8000 })
  await page.waitForTimeout(300)
  await page.getByRole('menuitem', { name: /微聊模式/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(1200)

  const stateUrls = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(item => item.name)
    .filter(name => name.includes('/api/tinychat/state?sessionId=')))
  const sessionId = new URL(stateUrls.at(-1)).searchParams.get('sessionId')
  await postJson(`/api/tinychat/state?sessionId=${encodeURIComponent(sessionId)}`, {
    web: false, files: false, bash: false, env: false, cua: false, persona: 'none',
    fileOptions: { readImage: false, list: false, write: false, edit: false },
    envOptions: { date: true, weekday: false, location: false, device: false },
  })

  const box = page.locator('[contenteditable="true"]').first()
  await box.click()
  await box.fill('只回答：OK')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => {
    const text = document.body.innerText
    return text.includes('已完成') && /用量\s+[\d.,]+/.test(text)
  }, null, { timeout: 90000 })
  await page.waitForTimeout(800)

  const body = await page.locator('body').innerText()
  const match = body.match(/用量\s+([\d.,]+)\s*([KkMm]?)\s*tok/i)
  const tokens = match === null ? null : Number(match[1].replaceAll(',', '')) * (match[2].toLowerCase() === 'm' ? 1e6 : match[2].toLowerCase() === 'k' ? 1e3 : 1)
  console.log(`  token usage: ${tokens ?? 'unknown'} (budget ${TOKEN_BUDGET})`)
  check('全关首轮有回复且显示 token 用量', match !== null, true)
  check(`全关首轮 token 用量不超过 ${TOKEN_BUDGET}`, tokens !== null && tokens <= TOKEN_BUDGET, true)

  // The completed turn above finalized that session, so the next shortcut
  // creates a genuinely new one. It must inherit the configured default and
  // keep its snapshotted choice when the profile default changes again.
  await postJson('/api/tinychat/config', { defaults: { cua: true } })
  await page.keyboard.press('Control+Alt+n')
  await page.waitForTimeout(1200)
  let nextTrigger = page.getByRole('button', { name: /标准模式/ }).first()
  if (await nextTrigger.count() === 0) nextTrigger = page.getByRole('button', { name: /微聊模式/ }).first()
  await nextTrigger.click({ timeout: 8000 })
  await page.waitForTimeout(300)
  await page.getByRole('menuitem', { name: /微聊模式/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(1100)
  const newStateUrls = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(item => item.name)
    .filter(name => name.includes('/api/tinychat/state?sessionId=')))
  const newSessionId = new URL(newStateUrls.at(-1)).searchParams.get('sessionId')
  check('new session has its own id', newSessionId !== sessionId, true)
  const cuaSwitch = page.getByRole('switch', { name: '操作电脑' })
  check('new session inherits the 操作电脑 default', await cuaSwitch.getAttribute('aria-checked'), 'true')
  await postJson('/api/tinychat/config', { defaults: { cua: original.defaults.cua === true } })
  await page.waitForTimeout(400)
  const newState = await page.evaluate(async (id) => {
    const response = await fetch(`/api/tinychat/state?sessionId=${encodeURIComponent(id)}`)
    return response.json()
  }, newSessionId)
  check('existing session keeps its snapshotted 操作电脑 state', newState.state.cua, true)
  await postJson(`/api/tinychat/state?sessionId=${encodeURIComponent(newSessionId)}`, { cua: false })

  await postJson('/api/tinychat/config', { agents: original.agents })
  // Leave the second new session in standard mode.
  const presetTrigger = page.getByRole('button', { name: /微聊模式/ }).first()
  if (await presetTrigger.count() > 0) {
    await presetTrigger.click({ timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(250)
    await page.getByRole('menuitem', { name: /标准模式/ }).first().click({ timeout: 5000 }).catch(() => {})
  }
} catch (error) {
  failures += 1
  console.error('TEST ERROR:', error?.stack ?? error)
} finally {
  await browser.close()
}
console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures} failing checks)`}\n`)
process.exit(failures === 0 ? 0 : 1)
