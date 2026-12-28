/**
 * In-process integration test of the tinychat host half.
 *
 * It builds a miniature Host out of the REAL shipped packages — `cordis`,
 * `dsh-system-prompt`, `dsh-tools`, `dsh-scope` — and reproduces the two
 * mechanisms that make the real assembly differ from a flat toy:
 *
 *  1. A **preset scope**: the profile's base installs a native root globally,
 *     the preset installs its dynamic root in the preset scope, and tool rows
 *     such as `dsh-tool-web` register into that scope. The Agent's scope is
 *     bound to it as a child, so the preset root filters those tools for the
 *     Agent exactly as in a live session.
 *  2. A **working-directory context row**: it registers a REQUIRED context named
 *     `working-directory:current` globally, and a prepended
 *     `system-prompt/assemble` listener that writes that entry *after*
 *     `next()` returns. Since DSH 0.3 the real
 *     `@deepseek-ai/dsh-working-directory-context` does this, and the Agent loop
 *     re-resolves required contexts at request admission (`refreshContext`),
 *     which is what the tests must emulate too.
 *  3. Execution-host policy rows: DSH 0.3 reports host switching through
 *     `toolExecHosts.allowHostSwitch` and DSH 0.4 through
 *     `execHostPolicy.canSwitchHosts(session)`. A selected execution host is
 *     the Agent's only machine when switching is off, so the workspace path
 *     must follow its directory in both versions.
 *
 * Assertions read what the model would actually receive: the assembled prompt,
 * the runtime-context sections after request-admission refresh, and the tool
 * schemas carried by the request.
 *
 * Run: test\run-host-tests.cmd
 */

import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
const INSTALL = process.env.DSH_INSTALL_DIR
if (INSTALL === undefined) throw new Error('DSH_INSTALL_DIR is not set')

const require = createRequire(pathToFileURL(join(INSTALL, 'package.json')))
const from = name => pathToFileURL(require.resolve(name)).href

const { Context } = await import(from('@deepseek-ai/cordis'))
const { default: SystemPrompt, renderContextSections } = await import(from('@deepseek-ai/dsh-system-prompt'))
const { default: ToolsService } = await import(from('@deepseek-ai/dsh-tools'))
const { AgentToolRegistry } = await import(from('@deepseek-ai/dsh-tools/pipeline'))
const { createScope, bindScopeParent, createScope: mintScope } = await import(from('@deepseek-ai/dsh-scope'))
const nativeRegistryPlugin = await import(from('@deepseek-ai/dsh-tool-registry-native'))
// Desktop launches do not export DSH_INSTALL_DIR to the Host process. Resolve
// everything from the launcher-owned installAnchor below, exactly as Desktop.
delete process.env.DSH_INSTALL_DIR

const PLUGIN = pathToFileURL(join(import.meta.dirname, '..', 'lib', 'index.js')).href
const TOOL_REGISTRY_PLUGIN = pathToFileURL(join(import.meta.dirname, '..', 'lib', 'tool-registry.js')).href
const { allowedTools } = await import(pathToFileURL(join(import.meta.dirname, '..', 'lib', 'config.js')).href)

/**
 * Every tool the preset rows and the profile's other bundles could register.
 * `web_search` / `web_fetch` come from the preset's `dsh-tool-web` row; the rest
 * stand in for the profile's own bundles, which the allow-list must also hide.
 */
const PRESET_TOOLS = ['web_search', 'web_fetch']
const PROFILE_TOOLS = ['read', 'read_image', 'glob', 'write', 'edit', 'pwsh', 'bash', 'research', 'weather']

let failures = 0
function check(label, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) {
    console.log(`  ok   ${label}`)
  } else {
    failures += 1
    console.log(`  FAIL ${label}\n       expected ${e}\n       actual   ${a}`)
  }
}

function checkThat(label, condition, detail = '') {
  if (condition) {
    console.log(`  ok   ${label}`)
  } else {
    failures += 1
    console.log(`  FAIL ${label}${detail === '' ? '' : `\n       ${detail}`}`)
  }
}

/** Register one tool of the given name in the calling context's scope. */
function toolDefinition(toolName) {
  return {
    name: toolName,
    description: `${toolName} tool`,
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: () => [] },
    async execute() { return 'ok' },
  }
}

/** Register one tool of the given name in the calling context's scope. */
function registerTool(ctx, toolName) {
  ctx.tools.register(toolDefinition(toolName))
}

/**
 * A faithful stand-in for the Host row of
 * `@deepseek-ai/dsh-working-directory-context` on DSH 0.3.
 *
 * Real behavior (verified against the shipped package): a globally registered
 * REQUIRED context `working-directory:current`, plus a prepended assemble
 * listener that runs `next()` first and only then writes that entry's text — so
 * a scoped shadow of the same name is overwritten at assembly time, and the
 * Agent loop's request-admission refresh re-adds it because it is required.
 */
function workingDirectoryRow(ctx, cwd) {
  ctx.systemPrompt.context({
    name: 'working-directory:current',
    order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'),
    required: true,
    interpolate: false,
    text: () => `Current working directory: ${JSON.stringify(cwd)}.`,
  })
  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    const assembly = await next()
    const text = `Current working directory: ${JSON.stringify(cwd)}.`
    const contribution = assembly.contexts.find(entry => entry.name === 'working-directory:current')
    if (contribution === undefined) {
      assembly.contexts.unshift({ name: 'working-directory:current', text, interpolate: false })
    } else {
      contribution.text = text
      contribution.interpolate = false
    }
    return assembly
  }, { prepend: true })
}

/**
 * The profile's durable storage facility, opened asynchronously: the real
 * `storageDomain` resolves during Host boot, so an Agent created at that moment
 * composes before the per-session record is readable unless the plugin waits.
 */
function storageFacility(records = {}, { delayMs = 20 } = {}) {
  const tables = new Map(Object.entries(records).map(([sessionId, state]) => [sessionId, { state }]))
  return {
    async open({ name }) {
      await new Promise(resolve => setTimeout(resolve, delayMs))
      return {
        name,
        table() {
          return {
            entries: () => [...tables.entries()],
            put: async (key, value) => { tables.set(key, value) },
          }
        },
        close: async () => {},
      }
    },
  }
}

/** A stand-in for `ctx.agentPresets` providing only the read this plugin performs. */
function presetRegistry(preset) {
  return {
    composedPreset: () => preset,
    presetForSession: () => preset,
  }
}

/** Let queued fibers and the async storage attachment settle. */
const settle = (ms = 120) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Build the miniature Host with this bundle's row mounted.
 *
 * Order mirrors a real boot: the preset scope and its tool rows exist first,
 * the Agent scope is bound to it as a child, and only then is the tinychat row
 * loaded and the Agent published through `agent/created`.
 */
async function boot({
  config,
  preset = 'tinychat',
  cwd = 'D:\\work\\demo',
  stored = undefined,
  storage = true,
  storageDelayMs = 20,
  editor = undefined,
  dynamicWebTools = false,
  selectedHost = undefined,
  canSwitchHosts = true,
  hostPolicy = 'exec',
  omit = [],
} = {}) {
  const omitted = new Set(omit)
  const root = new Context()
  // The profile launcher publishes this fact in real Web and Desktop hosts.
  // It is the only locator the tinychat runtime needs for DSH's own modules.
  root.provide('profileContext', { installAnchor: join(INSTALL, 'package.json') })
  // A logger so a failed composition is visible instead of silently rolled back.
  root.provide('logger', {
    error: message => console.error(`  [host log] ${message}`),
    warn: message => console.warn(`  [host log] ${message}`),
    info: () => {},
    debug: () => {},
  })
  // DSH 0.3's SystemPrompt awaits its section-admission projection during
  // activation. These assertions inspect assemblies without committing a
  // Session, so the registration only needs to exist; it is never queried.
  root.provide('sessionProjections', {
    async register() {
      return { stateOf: () => undefined }
    },
  })
  await root.plugin(SystemPrompt, { personaPrefix: 'deployment persona' })
  await root.plugin(ToolsService)
  // The profile's base bundle installs a native root globally. The tinychat
  // preset declares its own dynamic root in this scope (mounted below).
  await root.plugin(nativeRegistryPlugin)

  // The preset's own rows: its persona shell plus its tool providers.
  const presetKey = { preset: 'tinychat' }
  const presetScope = createScope(root, presetKey)
  // DSH 0.3's tool-web registers its tools in an AgentToolRegistry and calls
  // `set(agent, names)` asynchronously once that Agent's model route is ready.
  // With `dynamicWebTools`, mirror that delivery (including its lack of a
  // tools/change event) to prove the allow-list admits registered-but-not-yet-
  // offered tools in advance.
  const dynamicWebToolsRegistry = dynamicWebTools ? new AgentToolRegistry() : undefined
  for (const toolName of PRESET_TOOLS) {
    if (omitted.has(toolName)) continue
    if (dynamicWebToolsRegistry !== undefined) {
      dynamicWebToolsRegistry.register(toolDefinition(toolName))
    }
  }
  await presetScope.ctx.plugin({
    name: 'preset rows',
    inject: ['systemPrompt', 'tools'],
    apply(scopeCtx) {
      scopeCtx.systemPrompt.section({
        name: 'deployment:persona-prefix',
        order: scopeCtx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
        complete: true,
        text: '',
      })
      if (dynamicWebToolsRegistry !== undefined) {
        scopeCtx.tools.include(dynamicWebToolsRegistry)
      } else {
        for (const toolName of PRESET_TOOLS) {
          if (!omitted.has(toolName)) registerTool(scopeCtx, toolName)
        }
      }
    },
  })

  // The Agent: a child scope of the preset, carrying the session header.
  // The Agent object IS the scope key — that is how `@deepseek-ai/dsh-agent`
  // mints it, and `systemPrompt.assemble({ scope: agent })` resolves scoped
  // layers through exactly that identity.
  const agent = {
    id: 'session-test',
    ctx: undefined,
    session: undefined,
    inject() {},
  }
  bindScopeParent(agent, presetKey)
  const agentScope = mintScope(root, agent)
  agent.ctx = agentScope.ctx
  agent.session = {
    id: 'session-test',
    header: { cwd, agentPreset: preset },
    ownEvents: () => (preset === 'tinychat' ? [{ type: 'agent-preset/selected', data: { agentPreset: preset } }] : []),
    append() {},
  }
  // DSH 0.3's built-in computer-use provider registers cua_run_code in the
  // Agent's OWN scope (a same-key child scope). This is deliberately present
  // for every boot so the tests prove the preset root — not merely a
  // tools.restrict() mask — hides it, while a foreign preset still sees it.
  agent.ctx.inject(['tools'], (scoped) => {
    scoped.tools.register(toolDefinition('cua_run_code'))
  })
  // `workingDirectory.get(session)` is the Session's local directory;
  // `host(session)` is the selected execution host (none locally).
  root.provide('workingDirectory', { get: () => cwd, host: () => selectedHost })
  if (hostPolicy === 'exec') {
    root.provide('execHostPolicy', { canSwitchHosts: () => canSwitchHosts })
  } else if (hostPolicy === 'legacy') {
    root.provide('toolExecHosts', { allowHostSwitch: canSwitchHosts })
  }
  await root.plugin({
    name: 'working-directory',
    inject: ['systemPrompt'],
    apply: workingDirectoryRow,
  }, cwd)

  // Profile-level bundles, registered globally, which the preset root must filter.
  await root.plugin({
    name: 'profile tool rows',
    inject: ['tools'],
    apply(scopeCtx) {
      for (const toolName of PROFILE_TOOLS) {
        if (!omitted.has(toolName)) registerTool(scopeCtx, toolName)
      }
    },
  })

  const { apply } = await import(PLUGIN)
  const tinychatFiber = await root.plugin({ name: 'tinychat', apply }, config ?? {})
  if (editor !== undefined && editor.attach !== undefined) editor.attach(tinychatFiber)
  // The dynamic root injects the tinychatPolicy service provided by the Host
  // row above and selects itself for the preset scope.
  const toolRegistryPlugin = await import(TOOL_REGISTRY_PLUGIN)
  await presetScope.ctx.plugin(toolRegistryPlugin)
  root.provide('agentPresets', presetRegistry(preset))
  root.provide('agents', agentRegistry(agent))
  if (editor !== undefined) root.provide('configEditor', editor)
  if (storage) {
    const facility = storageFacility(stored === undefined ? {} : { 'session-test': stored }, { delayMs: storageDelayMs })
    root.provide('storageDomain', facility)
  }
  await settle()
  /** Mimic the per-Agent readiness callback of dsh-tool-web / dsh-tool-fetch. */
  const readyDynamicWebTools = async () => {
    dynamicWebToolsRegistry?.set(agent, PRESET_TOOLS.filter(name => !omitted.has(name)))
  }
  return { root, agent, presetScope, readyDynamicWebTools }
}

/**
 * What the model receives for this agent.
 *
 * Mirrors the Agent loop: assemble once per step, then refresh required
 * runtime contexts at request admission and render the snapshot sections.
 */
async function view(root, agent) {
  await settle()
  const context = { scope: agent, agent }
  const assembly = await root.systemPrompt.assemble(context)
  const refreshed = root.systemPrompt.refreshContext(assembly, context)
  const sections = renderContextSections(refreshed)
  return {
    prompt: assembly.sections.filter(section => section.text !== '').map(section => section.text).join('\n\n'),
    tools: assembly.tools.map(tool => tool.name).sort(),
    visible: root.tools.getAll(agent).map(tool => tool.name).sort(),
    contextNames: refreshed.contexts.map(entry => entry.name),
    contextText: sections.map(section => section.text).join('\n'),
  }
}

/** Create a fake web-server registration surface, so the HTTP routes can be exercised. */
function webServer() {
  const routes = new Map()
  return {
    register({ kind, path, handler }) {
      routes.set(path, handler)
      return () => routes.delete(path)
    },
    route(path) {
      return routes.get(path)
    },
  }
}

/**
 * Invoke one captured HTTP route with an optional JSON request body.
 *
 * `readBody()` in the Host half registers `data` and `end` handlers and parses
 * what they accumulate, so the fake request emits both synchronously.
 */
async function callRoute(handler, { method = 'GET', sessionId, body } = {}) {
  const payload = body === undefined ? '' : JSON.stringify(body)
  const listeners = new Map()
  const req = {
    method,
    url: `/api/tinychat/state?sessionId=${encodeURIComponent(sessionId)}`,
    setEncoding() {},
    on(event, callback) {
      listeners.set(event, callback)
      return req
    },
  }
  let status = 0
  let reply = ''
  const res = {
    set statusCode(value) { status = value },
    setHeader() {},
    end(value) { reply = value },
  }
  // The handler attaches both listeners synchronously, so the body can be fed on
  // the next macrotask without racing it.
  const pending = handler(req, res)
  await new Promise(resolve => setImmediate(resolve))
  if (payload !== '') listeners.get('data')?.(payload)
  listeners.get('end')?.()
  await pending
  return { status, json: reply === '' ? undefined : JSON.parse(reply) }
}

/** A stand-in for `ctx.agents` exposing only the lookup the HTTP routes perform. */
function agentRegistry(agent) {
  return { get: id => (id === agent.session.id ? agent : undefined), list: () => [agent] }
}

/**
 * A stand-in for `ctx.configEditor` that mirrors the real editor's two relevant
 * behaviors: `change(current)` sees the authoritative row config, and an
 * ordinary field edit resolves it on the fiber (a real launch restarts the row,
 * so the plugin's boot-time closure becomes stale). The shim keeps the row's
 * options object updated in place so a simulated restart can read it.
 */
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

async function main() {
  console.log('\n[1] 首轮零额外上下文')
  {
    const { root, agent } = await boot({ config: { defaults: { persona: 'none' } } })
    root.emit('agent/created', { agent })
    const seen = await view(root, agent)
    check('system prompt is empty', seen.prompt, '')
    check('no tools are declared', seen.tools, [])
    check('no tools are visible (including cua_run_code)', seen.visible, [])
    check('no runtime context is injected', seen.contextText, '')
  }

  console.log('\n[2] 联网开关与异步每 Agent 工具')
  {
    const { root, agent, readyDynamicWebTools } = await boot({
      config: { defaults: { web: true, persona: 'none' } },
      dynamicWebTools: true,
    })
    root.emit('agent/created', { agent })
    check('before provider readiness no web tool is offered', (await view(root, agent)).tools, [])
    await readyDynamicWebTools()
    check('after readiness exactly web tools appear', (await view(root, agent)).tools, ['web_fetch', 'web_search'])
  }

  console.log('\n[3] 文件开关与子项')
  {
    const readOnly = await boot({ config: { defaults: { files: true, persona: 'none' } } })
    readOnly.root.emit('agent/created', { agent: readOnly.agent })
    check('files on with sub-options off -> read only', (await view(readOnly.root, readOnly.agent)).tools, ['read'])

    const extended = await boot({
      config: {
        defaults: { files: true, persona: 'none' },
        fileOptions: { readImage: true, list: true, write: true, edit: true },
      },
    })
    extended.root.emit('agent/created', { agent: extended.agent })
    check('all file sub-options enabled', (await view(extended.root, extended.agent)).tools,
      ['edit', 'glob', 'read', 'read_image', 'write'])
  }

  console.log('\n[4] Bash 与工作区路径')
  {
    const { root, agent } = await boot({ config: { defaults: { bash: true, persona: 'none' } } })
    root.emit('agent/created', { agent })
    const seen = await view(root, agent)
    check('platform shell is offered', seen.tools, [process.platform === 'win32' ? 'pwsh' : 'bash'])
    check('workspace root is injected once', (seen.contextText.match(/Workspace root:/g) ?? []).length, 1)
    check('native directory line is suppressed', /Current working directory/.test(seen.contextText), false)

    const remoteCwd = '\\\\fileserver\\share\\project'
    const remote = await boot({
      config: { defaults: { bash: true, persona: 'none' } },
      selectedHost: { id: 'ssh-files', cwd: remoteCwd },
      canSwitchHosts: false,
    })
    remote.root.emit('agent/created', { agent: remote.agent })
    const remoteSeen = await view(remote.root, remote.agent)
    check('a sole allowed execution host supplies the workspace root',
      remoteSeen.contextText.includes(`Workspace root: ${JSON.stringify(remoteCwd)}.`), true)
    check('the local workspace root is not injected as well', remoteSeen.contextText.includes('D:\\\\work\\\\demo'), false)

    const legacyRemote = await boot({
      config: { defaults: { bash: true, persona: 'none' } },
      selectedHost: { id: 'ssh-legacy', cwd: remoteCwd },
      canSwitchHosts: false,
      hostPolicy: 'legacy',
    })
    legacyRemote.root.emit('agent/created', { agent: legacyRemote.agent })
    const legacySeen = await view(legacyRemote.root, legacyRemote.agent)
    check('the DSH 0.3 toolExecHosts policy also selects the sole host cwd',
      legacySeen.contextText.includes(`Workspace root: ${JSON.stringify(remoteCwd)}.`), true)
  }

  console.log('\n[5] 环境开关')
  {
    const off = await boot({ config: { defaults: { env: false, persona: 'none' } } })
    off.root.emit('agent/created', { agent: off.agent })
    check('environment off injects nothing', (await view(off.root, off.agent)).contextText, '')

    const on = await boot({
      config: {
        defaults: { env: true, persona: 'none' },
        envOptions: { date: true, weekday: true, location: true, device: true },
      },
    })
    on.root.emit('agent/created', { agent: on.agent })
    const text = (await view(on.root, on.agent)).contextText
    check('date and weekday line', /Current date: \d{4}-\d{2}-\d{2} \(\w+\) \S+/.test(text), true)
    check('location placeholder is included', text.includes('Location: not known to the harness'), true)
    check('device line is included', text.includes('Device: '), true)
    check('working directory line stays out', /Current working directory/.test(text), false)
  }

  console.log('\n[6] 人设覆盖与删除回退')
  {
    const personas = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'presets', 'personas.json'), 'utf8'))
    const server = webServer()
    const initial = { defaults: { persona: 'architect' }, customPersonas: [], personaOverrides: {}, deletedPersonas: [] }
    const editor = configEditor(initial)
    const { root, agent } = await boot({ config: initial, editor })
    root.provide('webServer', server)
    root.emit('agent/created', { agent })
    await settle()
    const route = server.route('/api/tinychat/config')

    check('architect persona is the complete system prompt',
      (await view(root, agent)).prompt.includes(personas.architect), true)
    check('override write accepted',
      (await callRoute(route, { method: 'POST', body: { personaOverrides: { architect: '自定义架构师' } } })).status, 200)
    check('override drives the next assembly', (await view(root, agent)).prompt, '自定义架构师')
    await callRoute(route, { method: 'POST', body: { deletedPersonas: ['architect'] } })
    check('deleted persona falls back to no prompt', (await view(root, agent)).prompt, '')
    check('override survives deletion', editor.entry.options.config.personaOverrides.architect, '自定义架构师')
  }

  console.log('\n[7] 会话记录优先，存储就绪前不暴露工具')
  {
    const server = webServer()
    const stored = {
      web: false, files: false, bash: false, env: false, persona: 'none',
      fileOptions: { readImage: false, list: false, write: false, edit: false },
      envOptions: { date: true, weekday: false, location: false, device: false },
    }
    const { root, agent } = await boot({
      config: { defaults: { web: true, persona: 'none' } },
      stored,
      storageDelayMs: 300,
    })
    root.provide('webServer', server)
    root.emit('agent/created', { agent })
    check('no tools before the record is readable', (await view(root, agent)).tools, [])
    await settle(500)
    check('recorded off state keeps web tools out', (await view(root, agent)).tools, [])
    const route = server.route('/api/tinychat/state')
    await callRoute(route, { method: 'POST', sessionId: 'session-test', body: { web: true } })
    check('web on exposes exactly web tools', (await view(root, agent)).tools, ['web_fetch', 'web_search'])
    await callRoute(route, { method: 'POST', sessionId: 'session-test', body: { web: false } })
    check('web off hides them again', (await view(root, agent)).tools, [])
  }

  console.log('\n[8] 其他预设不受影响')
  {
    const { root, agent } = await boot({ config: { defaults: { web: true, files: true, persona: 'architect' } }, preset: 'standard' })
    root.emit('agent/created', { agent })
    const seen = await view(root, agent)
    const personas = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'presets', 'personas.json'), 'utf8'))
    check('all tools remain visible', seen.tools, [...PRESET_TOOLS, ...PROFILE_TOOLS, 'cua_run_code'].sort())
    check('no tinychat persona is applied', seen.prompt.includes(personas.architect), false)
    check('native working-directory context is untouched', /Current working directory/.test(seen.contextText), true)
    check('no tinychat runtime context is added', seen.contextNames.filter(name => name.startsWith('tinychat:')), [])
  }

  console.log('\n[9] 设置局部写入保持其他配置')
  {
    const server = webServer()
    const initial = {
      defaults: { web: false, files: false, bash: false, env: false, persona: 'assistant' },
      fileOptions: { readImage: false, list: false, write: false, edit: false },
      envOptions: { date: true, weekday: false, location: false, device: false },
      agents: { userGlobal: false, project: false },
      customPersonas: [], personaOverrides: {}, deletedPersonas: [],
    }
    const editor = configEditor(initial)
    const { root } = await boot({ config: initial, editor })
    root.provide('webServer', server)
    await settle()
    const route = server.route('/api/tinychat/config')
    await callRoute(route, { method: 'POST', body: { fileOptions: { write: true } } })
    await callRoute(route, { method: 'POST', body: { envOptions: { device: true } } })
    await callRoute(route, { method: 'POST', body: { agents: { project: true } } })
    const seen = (await callRoute(route, { method: 'GET' })).json
    check('file write persisted', seen.fileOptions.write, true)
    check('env device persisted', seen.envOptions.device, true)
    check('date default survives', seen.envOptions.date, true)
    check('agent project persisted', seen.agents.project, true)
    check('agent userGlobal untouched', seen.agents.userGlobal, false)
    const row = editor.entry.options.config
    check('profile row keeps partial groups merged', [row.fileOptions.write, row.envOptions.device, row.agents.project], [true, true, true])
  }

  console.log('\n[10] 操作电脑开关、新会话默认值与旧记录迁移')
  {
    const server = webServer()
    const initial = {
      defaults: { web: false, files: false, bash: false, env: false, cua: false, persona: 'none' },
      fileOptions: { readImage: false, list: false, write: false, edit: false },
      envOptions: { date: true, weekday: false, location: false, device: false },
      agents: { userGlobal: false, project: false },
      customPersonas: [], personaOverrides: {}, deletedPersonas: [],
    }
    const editor = configEditor(initial)
    const { root, agent } = await boot({ config: initial, editor })
    root.provide('webServer', server)
    root.emit('agent/created', { agent })
    await settle()
    check('computer use defaults off', (await view(root, agent)).tools, [])
    check('raw and program CUA names are both allowed when on',
      allowedTools({ web: false, bash: false, cua: true, files: false, fileOptions: {}, envOptions: {} }).sort(),
      ['cua', 'cua_run_code'])

    const stateRoute = server.route('/api/tinychat/state')
    await callRoute(stateRoute, { method: 'POST', sessionId: 'session-test', body: { cua: true } })
    const on = await view(root, agent)
    check('session switch on exposes only cua_run_code', on.tools, ['cua_run_code'])
    check('visible tool list agrees', on.visible, ['cua_run_code'])
    await callRoute(stateRoute, { method: 'POST', sessionId: 'session-test', body: { cua: false } })
    check('session switch off hides it again', (await view(root, agent)).tools, [])

    const enabledConfig = {
      ...initial,
      defaults: { ...initial.defaults, cua: true },
    }
    const enabledEditor = configEditor(enabledConfig)
    const enabledServer = webServer()
    const enabled = await boot({ config: enabledConfig, editor: enabledEditor })
    enabled.root.provide('webServer', enabledServer)
    enabled.root.emit('agent/created', { agent: enabled.agent })
    check('a new session inherits an enabled default', (await view(enabled.root, enabled.agent)).tools, ['cua_run_code'])
    await callRoute(enabledServer.route('/api/tinychat/config'), {
      method: 'POST', body: { defaults: { cua: false } },
    })
    check('the session keeps its snapshotted default after later profile edits',
      (await view(enabled.root, enabled.agent)).tools, ['cua_run_code'])

    const afterOff = await boot({ config: { defaults: { cua: false, persona: 'none' } } })
    afterOff.root.emit('agent/created', { agent: afterOff.agent })
    check('a session created after the edit starts off', (await view(afterOff.root, afterOff.agent)).tools, [])

    const legacyStored = {
      web: false, files: false, bash: false, env: false, persona: 'none',
      fileOptions: { readImage: false, list: false, write: false, edit: false },
      envOptions: { date: true, weekday: false, location: false, device: false },
    }
    const legacy = await boot({
      config: { defaults: { cua: true, persona: 'none' } },
      stored: legacyStored,
    })
    legacy.root.emit('agent/created', { agent: legacy.agent })
    check('a record from before the switch existed stays off', (await view(legacy.root, legacy.agent)).tools, [])
  }

  console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures} failing checks)`}\n`)
  process.exit(failures === 0 ? 0 : 1)
}

await main()
