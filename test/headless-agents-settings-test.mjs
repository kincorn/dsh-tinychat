// AGENTS.md is configured in Settings only; no per-session toolbar buttons.
import { loadChromium, resolveChromium } from './chromium.mjs'

const { chromium } = loadChromium()
const BASE = process.env.DSH_WEB_TEST_BASE ?? 'http://127.0.0.1:50311'
const TOKEN = process.env.DSH_WEB_TEST_TOKEN ?? ''
const ENTRY = TOKEN === '' ? BASE : `${BASE}/?token=${TOKEN}`
let failures = 0
const check = (label, actual, expected) => {
  const a = JSON.stringify(actual)
  if (a === JSON.stringify(expected)) console.log(`  ok   ${label}`)
  else { failures += 1; console.log(`  FAIL ${label}: expected ${JSON.stringify(expected)}, got ${a}`) }
}

const browser = await chromium.launch({ executablePath: resolveChromium(chromium), headless: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
const getConfig = () => page.evaluate(async () => (await fetch('/api/tinychat/config')).json())
const postConfig = patch => page.evaluate(async (body) => {
  const response = await fetch('/api/tinychat/config', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
}, patch)

async function openSettings() {
  await page.getByRole('button', { name: '账号菜单' }).first().click({ timeout: 8000 })
  await page.waitForTimeout(300)
  await page.getByRole('menuitem', { name: /设置/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: /微聊模式/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(500)
}
async function closeSettings() {
  await page.getByRole('button', { name: '关闭' }).first().click({ timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(300)
}
async function openAgentPresets() {
  await page.getByRole('button', { name: '账号菜单' }).first().click({ timeout: 8000 })
  await page.waitForTimeout(300)
  await page.getByRole('menuitem', { name: /设置/ }).first().click({ timeout: 8000 })
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: 'Agent 预设' }).first().click({ timeout: 8000 })
  await page.waitForTimeout(600)
}

try {
  await page.goto(ENTRY, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(2200)
  const continueButton = page.getByRole('button', { name: '继续' })
  if (await continueButton.count() > 0) { await continueButton.first().click().catch(() => {}); await page.waitForTimeout(300) }

  const original = await getConfig()
  await postConfig({ agents: { userGlobal: false, project: false } })
  await openSettings()

  const section = page.getByRole('heading', { name: 'AGENTS.md', exact: true }).locator('xpath=..')
  const checkbox = key => section.locator('label', { hasText: key === 'userGlobal' ? '用户级 AGENTS.md' : '项目级 AGENTS.md' })
    .first().locator('input[type=checkbox]')
  check('用户级默认关闭', await checkbox('userGlobal').isChecked(), false)
  check('项目级默认关闭', await checkbox('project').isChecked(), false)
  check('说明为设置页配置而非工具栏', (await section.innerText()).includes('对所有微聊模式会话生效'), true)

  await checkbox('userGlobal').setChecked(true)
  await page.waitForTimeout(500)
  check('用户级开关写入配置', (await getConfig()).agents.userGlobal, true)
  check('局部写入不变项目级', (await getConfig()).agents.project, false)
  await checkbox('project').setChecked(true)
  await page.waitForTimeout(500)
  check('项目级开关写入配置', (await getConfig()).agents.project, true)

  await closeSettings()
  await openSettings()
  const reopened = page.getByRole('heading', { name: 'AGENTS.md', exact: true }).locator('xpath=..')
  const reopenedUser = reopened.locator('label', { hasText: '用户级 AGENTS.md' }).first().locator('input[type=checkbox]')
  const reopenedProject = reopened.locator('label', { hasText: '项目级 AGENTS.md' }).first().locator('input[type=checkbox]')
  check('重开后配置仍持久化', [await reopenedUser.isChecked(), await reopenedProject.isChecked()], [true, true])

  await closeSettings()
  await openAgentPresets()
  const presetCard = page.locator('[data-agent-preset-id="tinychat"]')
  const presetText = await presetCard.innerText()
  check('Agent 预设页显示 tinychat 卡片', await presetCard.count(), 1)
  check('卡片包含模式说明', presetText.includes('模式说明'), true)
  check('卡片包含如何使用', presetText.includes('如何使用'), true)
  check('卡片不再显示加载失败', presetText.includes('加载失败'), false)
  await closeSettings()

  await postConfig({ agents: original.agents })
  check('恢复原始 AGENTS.md 配置', (await getConfig()).agents, original.agents)
} catch (error) {
  failures += 1
  console.error('TEST ERROR:', error?.stack ?? error)
} finally {
  await browser.close()
}
console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures} failing checks)`}\n`)
process.exit(failures === 0 ? 0 : 1)
