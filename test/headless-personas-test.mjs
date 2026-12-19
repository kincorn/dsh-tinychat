/**
 * Headless-browser verification of v1.0.4 persona management + version display.
 *
 * Start: dsh --profile web --no-open --port 50311
 * Pass the startup token via DSH_WEB_TEST_TOKEN (BASE / Chromium overridable
 * via DSH_WEB_TEST_BASE / DSH_CHROMIUM).
 *
 * Assertions:
 *   1. Settings → 微聊模式 shows the bundle version (`微聊模式 v<version>`).
 *   2. Every built-in persona has an 编辑 button; editing one changes only its
 *      prompt, shows the 已修改 badge, and the change is visible via the API.
 *   3. 还原默认 removes the override and restores the shipped text.
 *   4. A new persona can be added through the inline form (no window.prompt),
 *      appears in the roster, and can be deleted again.
 *   5. All changes are restored to the original config at the end.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadChromium, resolveChromium } from './chromium.mjs'

const { chromium } = loadChromium()

const BASE = process.env.DSH_WEB_TEST_BASE ?? 'http://127.0.0.1:50311'
const TOKEN = process.env.DSH_WEB_TEST_TOKEN ?? ''
const ENTRY = TOKEN === '' ? BASE : `${BASE}/?token=${TOKEN}`
const EXECUTABLE = resolveChromium(chromium)
const PKG_VERSION = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')).version

let failures = 0
function check(label, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) console.log(`  ok   ${label}`)
  else { failures += 1; console.log(`  FAIL ${label}: expected ${e}, got ${a}`) }
}
function checkTrue(label, value) {
  if (value) console.log(`  ok   ${label}`)
  else { failures += 1; console.log(`  FAIL ${label}: expected truthy`) }
}

process.on('unhandledRejection', (e) => { console.error('UNHANDLED:', e?.message ?? e); process.exit(2) })

const browser = await chromium.launch({ executablePath: EXECUTABLE, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
page.on('console', msg => { if (msg.type() === 'error') console.log(`  [browser console] ${msg.text().slice(0, 200)}`) })
let dialogCount = 0
page.on('dialog', async d => { dialogCount += 1; await d.dismiss().catch(() => {}) })

const getConfig = () => page.evaluate(async () => (await fetch('/api/tinychat/config', { headers: { accept: 'application/json' } })).json())
const postConfig = (patch) => page.evaluate(async (p) => {
  const r = await fetch('/api/tinychat/config', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p),
  })
  if (!r.ok) throw new Error(`POST HTTP ${r.status}`)
}, patch)

async function openSettings() {
  await page.getByRole('button', { name: '账号菜单' }).first().click({ timeout: 8000 })
  await page.waitForTimeout(300)
  await page.getByRole('menuitem', { name: /设置/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: /微聊模式/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(500)
}

async function closeSettings() {
  await page.getByRole('button', { name: '关闭' }).first().click({ timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(400)
}

try {
  await page.goto(ENTRY, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(2500)
  const cont = page.getByRole('button', { name: '继续' })
  if (await cont.count() > 0) { await cont.first().click().catch(() => {}); await page.waitForTimeout(400) }

  const original = await getConfig()
  console.log('original config loaded, version:', original.version)

  await openSettings()

  // 1. Version display.
  checkTrue(`settings shows 插件版本：微聊模式 v${PKG_VERSION}`, (await page.locator('body').innerText()).includes(`插件版本：微聊模式 v${PKG_VERSION}`))
  check('package version is 1.2.0', PKG_VERSION, '1.2.0')

  // 2. Built-in personas each have an 编辑 button. Scope to the management
  // section so the <option> elements in the selects are not matched.
  const bodyText = await page.locator('body').innerText()
  checkTrue('built-in section heading present', bodyText.includes('内置人设'))
  checkTrue('custom section heading present', bodyText.includes('自定义人设'))
  const manageSection = page.getByRole('heading', { name: '人设管理' }).locator('xpath=..')
  // `none` is fixed to an empty prompt and has no edit button; the other three do.
  check('three built-in 编辑 buttons (none excluded)', await manageSection.getByRole('button', { name: '编辑' }).count(), 3)
  checkTrue('none is marked fixed-empty', (await manageSection.innerText()).includes('固定为空'))

  // Find the 编辑 button in the 助理 row within the management section.
  const assistantRow = manageSection.locator('div').filter({ has: page.getByText('助理', { exact: true }) }).first()
  checkTrue('assistant row has an 编辑 button', await assistantRow.getByRole('button', { name: '编辑' }).count() > 0)

  // Edit the assistant persona.
  await assistantRow.getByRole('button', { name: '编辑' }).click()
  await page.waitForTimeout(300)
  const textarea = page.locator('#tinychat-builtin-assistant-text')
  checkTrue('inline editor has no name field for built-in', await page.locator('#tinychat-builtin-assistant-name').count() === 0)
  checkTrue('inline editor has prompt textarea', await textarea.count() === 1)
  check('editor is prefilled with the current prompt', await textarea.inputValue(), (await getConfig()).builtinTexts.assistant)
  const editedPrompt = '你是一名由无头测试编辑的助手。'
  await textarea.fill(editedPrompt)
  await page.getByRole('button', { name: '保存' }).click()
  await page.waitForTimeout(700)

  let after = await getConfig()
  check('override persisted via API', after.personaOverrides.assistant, editedPrompt)
  check('effective builtin text via API', after.builtinTexts.assistant, editedPrompt)
  checkTrue('已修改 badge visible', (await page.locator('body').innerText()).includes('已修改'))
  check('no native dialog used', dialogCount, 0)

  // 2b. Regression: close settings, reopen, and confirm the edit survived and
  // the editor is prefilled with it (the reported non-persistence bug).
  await closeSettings()
  await openSettings()
  const manageSection2 = page.getByRole('heading', { name: '人设管理' }).locator('xpath=..')
  const assistantRowReopen = manageSection2.locator('div').filter({ has: page.getByText('助理', { exact: true }) }).first()
  await assistantRowReopen.getByRole('button', { name: '编辑' }).click()
  await page.waitForTimeout(300)
  check('edit survives close/reopen in editor', await page.locator('#tinychat-builtin-assistant-text').inputValue(), editedPrompt)
  // Close the editor without changing anything, then continue.
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.waitForTimeout(200)

  // 3. Revert to default.
  const assistantRow2 = manageSection2.locator('div').filter({ has: page.getByText('助理', { exact: true }) }).first()
  await assistantRow2.getByRole('button', { name: '编辑' }).click()
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: '还原默认' }).click()
  await page.waitForTimeout(700)
  after = await getConfig()
  check('override removed after revert', after.personaOverrides.assistant, undefined)
  checkTrue('shipped text restored', after.builtinTexts.assistant.includes('你是一个通用助手'))

  // 4. Add a new persona via the inline form.
  await manageSection2.getByRole('button', { name: '新增人设' }).first().click()
  await page.waitForTimeout(300)
  checkTrue('add form has name field', await page.locator('#tinychat-add-name').count() === 1)
  await page.locator('#tinychat-add-name').fill('测试助手')
  await page.locator('#tinychat-add-text').fill('你是测试助手。')
  await page.getByRole('button', { name: '保存' }).click()
  await page.waitForTimeout(700)
  after = await getConfig()
  const added = after.customPersonas.find(p => p.name === '测试助手')
  checkTrue('new persona persisted', added !== undefined)
  check('new persona text', added?.text, '你是测试助手。')
  checkTrue('new persona in roster', after.personas.some(p => p.id === added?.id && p.name === '测试助手'))

  // Delete the persona again.
  const addedRow = manageSection2.locator('div').filter({ has: page.getByText('测试助手', { exact: true }) }).first()
  await addedRow.getByRole('button', { name: '删除' }).click()
  await page.waitForTimeout(700)
  after = await getConfig()
  check('new persona deleted', after.customPersonas.some(p => p.name === '测试助手'), false)

  // 5. Restore original config. The Host merges overrides by key, so clear
  // any override not present in the original with an explicit `null`.
  await closeSettings()
  const restoreOverrides = { ...(original.personaOverrides ?? {}) }
  for (const id of ['none', 'assistant', 'architect', 'programmer']) {
    if (!(id in restoreOverrides)) restoreOverrides[id] = null
  }
  await postConfig({
    defaults: original.defaults,
    fileOptions: original.fileOptions,
    envOptions: original.envOptions,
    customPersonas: original.customPersonas,
    personaOverrides: restoreOverrides,
  })
  await page.waitForTimeout(400)
  const restored = await getConfig()
  check('restored overrides', restored.personaOverrides, original.personaOverrides ?? {})
  check('restored custom personas', restored.customPersonas, original.customPersonas)
  check('restored defaults', restored.defaults, original.defaults)

  console.log('\nPASS')
} catch (error) {
  failures += 1
  console.error('TEST ERROR:', error?.stack ?? error)
} finally {
  await browser.close()
}

console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures} failing checks)`}\n`)
process.exit(failures === 0 ? 0 : 1)
