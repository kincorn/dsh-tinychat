/**
 * In-process integration test of the v1.0.6 AGENTS.md switches.
 *
 * The point of these two switches is that AGENTS.md loading must remain the
 * NATIVE mechanism while still being switchable per chain. So this test mounts
 * the real shipped plugin — `@deepseek-ai/dsh-agent-instructions` resolved from
 * the running DSH installation — and checks what would actually reach the model:
 *
 *   * both switches closed  → no instruction message at all (the default);
 *   * 用户级 closed only     → only the project chain arrives;
 *   * 项目级 closed only     → only the user-global chain arrives;
 *   * both open             → both chains arrive in the native rendering;
 *   * toggling at runtime    → the next step reflects the new pair, both ways,
 *                              repeatedly (a stale `fs` provision or a leaked
 *                              baseline would show up as "switch does nothing").
 *
 * A fake `ctx.fs` supplies three instruction files (harness-home, shared
 * agents-root, project-root) because the native plugin reads content through the
 * provider rather than `node:fs`.
 *
 * Run: test\run-host-tests.cmd (this file is run by test\run-agents-tests.cmd)
 */

import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { join, resolve as resolvePath } from 'node:path'

const INSTALL = process.env.DSH_INSTALL_DIR
if (INSTALL === undefined) throw new Error('DSH_INSTALL_DIR is not set')

const require = createRequire(pathToFileURL(join(INSTALL, 'package.json')))
const from = name => pathToFileURL(require.resolve(name)).href

const { Context } = await import(from('@deepseek-ai/cordis'))
const { createScope, bindScopeParent, scopeTarget } = await import(from('@deepseek-ai/dsh-scope'))
const homePaths = await import(from('@deepseek-ai/dsh-home-paths'))
const nativeInstructions = await import(from('@deepseek-ai/dsh-agent-instructions'))
// Match Desktop: the Host has no DSH_INSTALL_DIR environment variable and
// must resolve DSH packages from profileContext.installAnchor instead.
delete process.env.DSH_INSTALL_DIR

const PLUGIN = pathToFileURL(join(import.meta.dirname, '..', 'lib', 'index.js')).href

const CWD = 'D:\\work\\demo'
const DSH_HOME = homePaths.resolveDshHome()
const AGENTS_HOME = homePaths.resolveAgentsHome()

/** The three instruction files the fake filesystem holds. */
const FILES = new Map([
  [resolvePath(join(DSH_HOME, 'AGENTS.md')), 'FILE-USER-GLOBAL'],
  [resolvePath(join(AGENTS_HOME, 'AGENTS.md')), 'FILE-AGENTS-HOME'],
  [resolvePath(join(CWD, 'AGENTS.md')), 'FILE-PROJECT'],
])

let failures = 0
function check(label, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) console.log(`  ok   ${label}`)
  else { failures += 1; console.log(`  FAIL ${label}\n       expected ${e}\n       actual   ${a}`) }
}

/** A `ctx.fs` provider over {@link FILES}, with the native plugin's surface only. */
function fakeFileSystem() {
  return {
    async resolve(path) {
      const absolute = resolvePath(String(path))
      return { targetKey: `target:${absolute}`, displayPath: absolute }
    },
    async stat(target) {
      const key = String(target?.targetKey ?? '')
      const content = FILES.get(key.slice('target:'.length))
      if (content === undefined) return undefined
      return { version: `v:${content}`, type: 'file', size: content.length }
    },
    async *streamText(target) {
      const content = FILES.get(String(target?.targetKey ?? '').slice('target:'.length))
      if (content !== undefined) yield content
    },
  }
}

/** A session stub with the durable surface the native plugin reconciles against. */
function makeSession(preset) {
  const events = []
  const surface = { nodes: [], contentGeneration: 0 }
  return {
    id: 'session-agents',
    header: { cwd: CWD, agentPreset: preset },
    ownEvents: () => [{ type: 'agent-preset/selected', data: { agentPreset: preset } }],
    surface,
    events,
    eventAt: seq => events[seq - 1],
    append(type, data) {
      const event = { type, data, seq: events.length + 1 }
      events.push(event)
      // The native plugin looks for its own baseline among the surface nodes, so
      // a committed user message must join them — that is what makes the second
      // step reuse the baseline instead of re-injecting it.
      if (type === 'user/message') surface.nodes.push(event.seq)
      return event
    },
  }
}

/** An inbox stub supporting the operations the native plugin performs. */
function makeInbox() {
  const pending = { 'next-step': [], 'next-turn': [] }
  return {
    pending,
    get nextStep() { return pending['next-step'] },
    get nextTurn() { return pending['next-turn'] },
    get hasPending() { return true },
    claim(target) {
      const claimed = [...pending['next-step']]
      pending['next-step'] = []
      if (target === 'next-turn') claimed.push(...pending['next-turn'].splice(0, 1))
      return claimed
    },
    prepend(_target, message) { pending['next-step'].unshift(message) },
    replace(id, message) {
      const index = pending['next-step'].findIndex(entry => entry.id === id)
      if (index < 0) return false
      pending['next-step'][index] = message
      return true
    },
    remove(id) {
      const index = pending['next-step'].findIndex(entry => entry.id === id)
      if (index < 0) return false
      pending['next-step'].splice(index, 1)
      return true
    },
  }
}

/** Let fibers, the storage domain and the instruction queue settle. */
const settle = (ms = 120) => new Promise(resolve => setTimeout(resolve, ms))

/** A storage facility that opens asynchronously, like the real one. */
function storageFacility(records = {}, { delayMs = 20 } = {}) {
  const tables = new Map(Object.entries(records).map(([sessionId, state]) => [sessionId, { state }]))
  return {
    async open({ name }) {
      await new Promise(resolve => setTimeout(resolve, delayMs))
      return {
        name,
        table() {
          return { entries: () => [...tables.entries()], put: async (key, value) => { tables.set(key, value) } }
        },
        close: async () => {},
      }
    },
  }
}

/** A fake web-server registration surface. */
function webServer() {
  const routes = new Map()
  return {
    register({ path, handler }) {
      routes.set(path, handler)
      return () => routes.delete(path)
    },
    route(path) { return routes.get(path) },
  }
}

/** Invoke one captured HTTP route with an optional JSON body. */
async function callRoute(handler, { method = 'GET', sessionId, body } = {}) {
  const payload = body === undefined ? '' : JSON.stringify(body)
  const listeners = new Map()
  const req = {
    method,
    url: `/api/tinychat/state?sessionId=${encodeURIComponent(sessionId ?? '')}`,
    setEncoding() {},
    on(event, callback) { listeners.set(event, callback); return req },
  }
  let status = 0
  let reply = ''
  const res = { set statusCode(value) { status = value }, setHeader() {}, end(value) { reply = value } }
  const pending = handler(req, res)
  await new Promise(resolve => setImmediate(resolve))
  if (payload !== '') listeners.get('data')?.(payload)
  listeners.get('end')?.()
  await pending
  return { status, json: reply === '' ? undefined : JSON.parse(reply) }
}

/** A config editor stand-in exposing the authoritative row config. */
function configEditor(initialConfig) {
  const entry = { options: { config: structuredClone(initialConfig) } }
  return {
    entry,
    attach(fiber) { fiber.entry = entry },
    async edit(_entry, change) {
      const current = structuredClone(entry.options.config)
      const next = change(current, {})
      entry.options.config = structuredClone(next)
      return next
    },
  }
}

/**
 * Boot a miniature Host with the tinychat row and the NATIVE instruction plugin
 * available, then create one tinychat agent.
 */
async function boot({ config, stored, storageDelayMs = 20, preset = 'tinychat' } = {}) {
  const root = new Context()
  root.provide('profileContext', { installAnchor: join(INSTALL, 'package.json') })
  root.provide('logger', {
    error: message => console.error(`  [host log] ${message}`),
    warn: message => console.warn(`  [host log] ${message}`),
    info: () => {}, debug: () => {},
  })
  // The native plugin reads the turn boundary to decide whether a touched file
  // must be deferred to the step boundary; an open step is the common case.
  root.provide('agents', {
    turnBoundaryOf: () => ({ openTurnStartSeq: 1, lastStepBoundary: { kind: 'start', seq: 5 } }),
    get: id => (id === agent.session.id ? agent : undefined),
    list: () => [agent],
  })
  root.provide('workingDirectory', {
    ensure: async () => CWD,
    get: () => CWD,
    host: () => undefined,
  })
  root.provide('fs', fakeFileSystem())

  const presetKey = { preset }
  const agent = { id: 'agent-object', ctx: undefined, session: undefined }
  bindScopeParent(agent, presetKey)
  agent.ctx = createScope(root, agent, {}).ctx
  agent.session = makeSession(preset)
  agent.inbox = makeInbox()

  const { apply } = await import(PLUGIN)
  const fiber = await root.plugin({ name: 'tinychat', apply }, config ?? {})
  const editor = configEditor(config ?? {})
  editor.attach(fiber)
  root.provide('configEditor', editor)
  root.provide('agentPresets', { composedPreset: () => preset, presetForSession: () => preset })
  root.provide('storageDomain', storageFacility(
    stored === undefined ? {} : { [agent.session.id]: stored },
    { delayMs: storageDelayMs },
  ))
  await settle()
  return { root, agent, editor }
}

/**
 * Run one step the way the Agent loop does and collect what the model receives.
 *
 * A real user message is queued for the step on purpose: with an empty claim the
 * native plugin deliberately keeps its baseline pending in the inbox instead of
 * entering the step, and a step that never proceeds cannot show whether the
 * baseline is re-injected. Both delivery channels are still read, because an
 * injection that appeared only in the inbox would be just as wrong.
 */
async function oneStep(root, agent) {
  await settle()
  agent.inbox.pending['next-turn'].push({
    id: `user-${agent.session.events.length}`,
    role: 'user',
    content: [{ type: 'text', text: 'hello' }],
    source: { kind: 'user' },
  })
  const carrier = scopeTarget(agent, agent)
  const claimed = agent.inbox.claim('next-turn')
  const payload = {
    agent,
    messages: claimed,
    turn: 1,
    step: 1,
    signal: new AbortController().signal,
    modelSelection: {},
  }
  const decision = await root.waterfall(carrier, 'agent/pre-step', payload, async () => ({
    kind: 'enter',
    messages: claimed,
  }))
  if (decision.kind === 'reject') return []
  const fromDecision = decision.messages.filter(message => message.source?.kind === 'agent-instructions')
  const fromInbox = agent.inbox.nextStep.filter(message => message.source?.kind === 'agent-instructions')
  // Record the decision's messages the way the loop does, so the native plugin's
  // baseline-reuse path sees them in the surface on the next step.
  for (const message of decision.messages) agent.session.append('user/message', message)
  return [...fromDecision, ...fromInbox].map(message => message.content.map(part => part.text ?? '').join('\n'))
}

/** @returns which of the three instruction files a step's text mentions. */
function present(text) {
  return {
    global: text.includes('FILE-USER-GLOBAL'),
    agentsGlobal: text.includes('FILE-AGENTS-HOME'),
    project: text.includes('FILE-PROJECT'),
  }
}

async function main() {
  console.log('\n[1] 默认关闭：不注入任何 AGENTS.md')
  {
    check('原生指令插件可用', typeof nativeInstructions.apply, 'function')
    const { root, agent } = await boot({ config: { defaults: { persona: 'none' } } })
    const text = (await oneStep(root, agent)).join('\n')
    check('无指令消息', text, '')
    check('三个候选文件都未泄漏', present(text), { global: false, agentsGlobal: false, project: false })
  }

  console.log('\n[2] 全开：两条链由原生插件合并渲染，且不重复注入')
  {
    const { root, agent } = await boot({
      config: { agents: { userGlobal: true, project: true }, defaults: { persona: 'none' } },
    })
    const blocks = await oneStep(root, agent)
    const text = blocks.join('\n')
    check('恰好一条持久指令消息', blocks.length, 1)
    check('保留原生 system-reminder 包装', /<system-reminder>/.test(text), true)
    check('用户级与项目级内容均到达', present(text), { global: true, agentsGlobal: true, project: true })
    check('下一步不重复注入基线', (await oneStep(root, agent)).length, 0)
  }

  console.log('\n[3] 只开用户级 / 只开项目级时另一条链保持关闭')
  {
    const userOnly = await boot({ config: { agents: { userGlobal: true, project: false }, defaults: { persona: 'none' } } })
    const userText = (await oneStep(userOnly.root, userOnly.agent)).join('\n')
    check('仅用户级：全局文件到达', present(userText).global && present(userText).agentsGlobal, true)
    check('仅用户级：项目文件不到达', userText.includes('FILE-PROJECT'), false)

    const projectOnly = await boot({ config: { agents: { userGlobal: false, project: true }, defaults: { persona: 'none' } } })
    const projectText = (await oneStep(projectOnly.root, projectOnly.agent)).join('\n')
    check('仅项目级：项目文件到达', projectText.includes('FILE-PROJECT'), true)
    check('仅项目级：用户级文件被屏蔽', projectText.includes('FILE-USER-GLOBAL') || projectText.includes('FILE-AGENTS-HOME'), false)
  }

  console.log('\n[4] 设置页保存 AGENTS.md 配置后，对已有会话下一轮生效')
  {
    const server = webServer()
    const { root, agent } = await boot({ config: { defaults: { persona: 'none' } } })
    root.provide('webServer', server)
    await settle()
    const route = server.route('/api/tinychat/config')

    check('初始静默', (await oneStep(root, agent)).join('\n'), '')
    check('开启用户级配置写入成功', (await callRoute(route, {
      method: 'POST', body: { agents: { userGlobal: true } },
    })).status, 200)
    let text = (await oneStep(root, agent)).join('\n')
    check('用户级文件在已有会话出现', present(text).global, true)
    check('项目级仍关闭', text.includes('FILE-PROJECT'), false)

    await callRoute(route, { method: 'POST', body: { agents: { project: true } } })
    text = (await oneStep(root, agent)).join('\n')
    check('项目级文件随后出现', text.includes('FILE-PROJECT'), true)

    await callRoute(route, { method: 'POST', body: { agents: { userGlobal: false, project: false } } })
    check('全部关闭后不再注入', (await oneStep(root, agent)).join('\n'), '')
  }

  console.log('\n[5] 其他预设不挂载本插件的 AGENTS.md 加载器')
  {
    const { root, agent } = await boot({ config: { agents: { userGlobal: true, project: true } }, preset: 'standard' })
    check('非 tinychat 会话无新注入', (await oneStep(root, agent)).join('\n'), '')
  }

  console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures} failing checks)`}\n`)
  process.exit(failures === 0 ? 0 : 1)
}

await main()
