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
function makeSession() {
  const events = []
  const surface = { nodes: [], contentGeneration: 0 }
  return {
    id: 'session-agents',
    header: { cwd: CWD, agentPreset: 'tinychat' },
    ownEvents: () => [{ type: 'agent-preset/selected', data: { agentPreset: 'tinychat' } }],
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
  root.provide('workingDirectory', { ensure: async () => CWD, get: () => CWD })
  root.provide('fs', fakeFileSystem())

  const presetKey = { preset }
  const agent = { id: 'agent-object', ctx: undefined, session: undefined }
  bindScopeParent(agent, presetKey)
  agent.ctx = createScope(root, agent, {}).ctx
  agent.session = makeSession()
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
  console.log('\n[1] the native plugin itself is reachable (so the switches gate something)')
  {
    check('the shipped plugin exposes apply()', typeof nativeInstructions.apply, 'function')
    check('and its row name is unchanged', nativeInstructions.name, 'agent-instructions')
  }

  console.log('\n[2] both switches closed (the shipped default): nothing is injected')
  {
    const { root, agent } = await boot({ config: { defaults: { persona: 'none' } } })
    const text = (await oneStep(root, agent)).join('\n')
    check('no instruction message arrives', text, '')
    check('and none of the three files leaks in', present(text), { global: false, agentsGlobal: false, project: false })
  }

  console.log('\n[3] both switches open: both chains arrive, rendered by the native plugin')
  {
    const { root, agent } = await boot({
      config: { agents: { userGlobal: true, project: true }, defaults: { persona: 'none' } },
    })
    const blocks = await oneStep(root, agent)
    const text = blocks.join('\n')
    check('exactly one durable instruction message', blocks.length, 1)
    check('the message is wrapped in the native <system-reminder> frame', /<system-reminder>/.test(text), true)
    check('the harness-home file is included', present(text).global, true)
    check('the shared agents-root file is included', present(text).agentsGlobal, true)
    check('the project file is included', present(text).project, true)
    check('the baseline is not re-injected on the next step', (await oneStep(root, agent)).length, 0)
  }

  console.log('\n[4] only 用户级 open: the project chain stays out')
  {
    const { root, agent } = await boot({
      config: { agents: { userGlobal: true, project: false }, defaults: { persona: 'none' } },
    })
    const text = (await oneStep(root, agent)).join('\n')
    check('the user-global files arrive', present(text).global && present(text).agentsGlobal, true)
    check('no project instruction arrives', text.includes('FILE-PROJECT'), false)
  }

  console.log('\n[5] only 项目级 open: both user-global files stay out')
  {
    const { root, agent } = await boot({
      config: { agents: { userGlobal: false, project: true }, defaults: { persona: 'none' } },
    })
    const text = (await oneStep(root, agent)).join('\n')
    check('the project file arrives', text.includes('FILE-PROJECT'), true)
    check('the harness-home file is blocked', text.includes('FILE-USER-GLOBAL'), false)
    check('the shared agents-root file is blocked', text.includes('FILE-AGENTS-HOME'), false)
  }

  console.log('\n[6] runtime toggling through the session route reaches the next step')
  {
    const server = webServer()
    const { root, agent } = await boot({ config: { defaults: { persona: 'none' } } })
    root.provide('webServer', server)
    await settle()
    const route = server.route('/api/tinychat/state')

    check('starts silent', (await oneStep(root, agent)).join('\n'), '')

    check('turn on 用户级', (await callRoute(route, {
      method: 'POST', sessionId: agent.session.id, body: { agentsUserGlobal: true },
    })).status, 200)
    let text = (await oneStep(root, agent)).join('\n')
    check('the user-global file now arrives', present(text).global, true)
    check('the project file still does not', text.includes('FILE-PROJECT'), false)

    check('turn on 项目级 as well', (await callRoute(route, {
      method: 'POST', sessionId: agent.session.id, body: { agentsProject: true },
    })).status, 200)
    text = (await oneStep(root, agent)).join('\n')
    check('the project file now arrives too', text.includes('FILE-PROJECT'), true)

    check('turn both off', (await callRoute(route, {
      method: 'POST', sessionId: agent.session.id, body: { agentsUserGlobal: false, agentsProject: false },
    })).status, 200)
    check('nothing is injected again', (await oneStep(root, agent)).join('\n'), '')

    // Re-enabling must work as reliably as the first enable: a leftover `fs`
    // provision or a leaked baseline would make this pass inject nothing.
    check('turn 项目级 back on', (await callRoute(route, {
      method: 'POST', sessionId: agent.session.id, body: { agentsProject: true },
    })).status, 200)
    text = (await oneStep(root, agent)).join('\n')
    check('the project file arrives again after a full off/on cycle', text.includes('FILE-PROJECT'), true)
    check('and the closed user-global chain stays out', present(text).global, false)

    const read = await callRoute(route, { method: 'GET', sessionId: agent.session.id })
    check('the state reports both switches', [read.json?.state?.agentsUserGlobal, read.json?.state?.agentsProject], [false, true])
  }

  console.log('\n[7] a recorded off state outranks an open profile default')
  {
    const { root, agent } = await boot({
      config: { agents: { userGlobal: true, project: true }, defaults: { persona: 'none' } },
      stored: { web: false, files: false, bash: false, env: false, persona: 'none', agentsUserGlobal: false, agentsProject: false },
      storageDelayMs: 60,
    })
    check('the durable record keeps both chains closed', (await oneStep(root, agent)).join('\n'), '')
  }

  console.log('\n[8] another preset sees neither the switches nor a blocked chain')
  {
    const { root, agent } = await boot({
      config: { agents: { userGlobal: false, project: false } },
      preset: 'standard',
    })
    // With no tinychat composition there is no mount at all, so the native
    // plugin is not present and nothing is injected either way; the assertion is
    // that the preset did not become an AGENTS.md injector behind the user's back.
    check('no instruction message for a foreign preset', (await oneStep(root, agent)).join('\n'), '')
  }

  console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures} failing checks)`}\n`)
  process.exit(failures === 0 ? 0 : 1)
}

await main()
