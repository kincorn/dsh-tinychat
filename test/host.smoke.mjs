/**
 * In-process integration test of the tinychat host half.
 *
 * It builds a miniature Host out of the REAL shipped packages — `cordis`,
 * `dsh-system-prompt`, `dsh-tools`, `dsh-scope` — and reproduces the two
 * mechanisms that make the real assembly differ from a flat toy:
 *
 *  1. A **preset scope**: a row such as `dsh-tool-web` registers its tools into
 *     the preset's scope layer, and the Agent's scope is bound to it as a child.
 *     An allow-list installed on the agent therefore masks those preset tools,
 *     exactly as in a live session.
 *  2. A **native working-directory row**: it registers a REQUIRED context named
 *     `working-directory:current` globally, and a prepended
 *     `system-prompt/assemble` listener that writes that entry *after*
 *     `next()` returns. The real `@deepseek-ai/dsh-working-directory` does this,
 *     and the Agent loop re-resolves required contexts at request admission
 *     (`refreshContext`), which is what the tests must emulate too.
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
const { createScope, bindScopeParent, createScope: mintScope } = await import(from('@deepseek-ai/dsh-scope'))
const nativeExecutor = await import(from('@deepseek-ai/dsh-tool-executor-native'))

const PLUGIN = pathToFileURL(join(import.meta.dirname, '..', 'lib', 'index.js')).href

/**
 * Every tool the preset rows and the profile's other bundles could register.
 * `web_search` / `web_fetch` come from the preset's `dsh-tool-web` row; the rest
 * stand in for the profile's own bundles, which the allow-list must also mask.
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
function registerTool(ctx, toolName) {
  ctx.tools.register({
    name: toolName,
    description: `${toolName} tool`,
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: () => [] },
    async execute() { return 'ok' },
  })
}

/**
 * A faithful stand-in for `@deepseek-ai/dsh-working-directory`.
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
} = {}) {
  const root = new Context()
  // A logger so a failed composition is visible instead of silently rolled back.
  root.provide('logger', {
    error: message => console.error(`  [host log] ${message}`),
    warn: message => console.warn(`  [host log] ${message}`),
    info: () => {},
    debug: () => {},
  })
  await root.plugin(SystemPrompt, { personaPrefix: 'deployment persona' })
  await root.plugin(ToolsService)
  await root.plugin(nativeExecutor)

  // The preset's own rows: its persona shell plus its tool providers.
  const presetKey = { preset: 'tinychat' }
  const presetScope = createScope(root, presetKey)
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
      for (const toolName of PRESET_TOOLS) registerTool(scopeCtx, toolName)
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
  // `workingDirectory.get(session)` is how the plugin resolves the path.
  root.provide('workingDirectory', { get: () => cwd })
  await root.plugin({
    name: 'working-directory',
    inject: ['systemPrompt'],
    apply: workingDirectoryRow,
  }, cwd)

  // Profile-level bundles, registered globally, which the preset must mask.
  await root.plugin({
    name: 'profile tool rows',
    inject: ['tools'],
    apply(scopeCtx) {
      for (const toolName of PROFILE_TOOLS) registerTool(scopeCtx, toolName)
    },
  })

  const { apply } = await import(PLUGIN)
  const tinychatFiber = await root.plugin({ name: 'tinychat', apply }, config ?? {})
  if (editor !== undefined && editor.attach !== undefined) editor.attach(tinychatFiber)
  root.provide('agentPresets', presetRegistry(preset))
  root.provide('agents', agentRegistry(agent))
  if (editor !== undefined) root.provide('configEditor', editor)
  if (storage) {
    const facility = storageFacility(stored === undefined ? {} : { 'session-test': stored }, { delayMs: storageDelayMs })
    root.provide('storageDomain', facility)
  }
  await settle()
  return { root, agent, presetScope }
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
    visible: root.tools.schemas(agent).map(tool => tool.name).sort(),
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
  console.log('\n[1] first turn, persona "none", every switch off, no AGENTS.md')
  {
    const { root, agent } = await boot({ config: { defaults: { persona: 'none' } } })
    root.emit('agent/created', { agent })
    const seen = await view(root, agent)
    check('system prompt is empty', seen.prompt, '')
    check('no tool schemas reach the request', seen.tools, [])
    check('no visible tools', seen.visible, [])
    check('the native working-directory context is not injected while both dependent switches are off',
      /Current working directory/.test(seen.contextText), false)
    check('no runtime-context section survives at all', seen.contextText, '')
  }

  console.log('\n[2] web switch off while the profile default is on: the durable session state wins')
  {
    // The user closed the web switch; the profile still defaults it open.
    const { root, agent } = await boot({
      config: { defaults: { web: true, persona: 'none' } },
      stored: { web: false, files: false, bash: false, env: false, persona: 'none' },
    })
    root.emit('agent/created', { agent })
    const seen = await view(root, agent)
    check('no web tool schema on the first turn', seen.tools.filter(name => name === 'web_search' || name === 'web_fetch'), [])
    check('and nothing else either', seen.tools, [])
  }

  console.log('\n[3] web switch on: exactly the two web tools survive the mask')
  {
    const { root, agent } = await boot({
      config: { defaults: { web: true, persona: 'none' } },
      stored: { web: true, files: false, bash: false, env: false, persona: 'none' },
    })
    root.emit('agent/created', { agent })
    const seen = await view(root, agent)
    check('request tools', seen.tools, ['web_fetch', 'web_search'])
    check('profile tools stay masked', seen.tools.filter(name => PROFESSION_ONLY.has(name)), [])
  }

  console.log('\n[4] files switch on, every sub-option off: read only')
  {
    const { root, agent } = await boot({ config: { defaults: { files: true, persona: 'none' } } })
    root.emit('agent/created', { agent })
    check('request tools', (await view(root, agent)).tools, ['read'])
  }

  console.log('\n[5] files + write sub-option: read and write, never edit')
  {
    const { root, agent } = await boot({ config: { defaults: { files: true, persona: 'none' }, fileOptions: { write: true } } })
    root.emit('agent/created', { agent })
    check('request tools', (await view(root, agent)).tools, ['read', 'write'])
  }

  console.log('\n[6] files + edit sub-option: read and edit')
  {
    const { root, agent } = await boot({ config: { defaults: { files: true, persona: 'none' }, fileOptions: { edit: true } } })
    root.emit('agent/created', { agent })
    check('request tools', (await view(root, agent)).tools, ['edit', 'read'])
  }

  console.log('\n[7] files + read_image sub-option exposes read_image')
  {
    const { root, agent } = await boot({ config: { defaults: { files: true, persona: 'none' }, fileOptions: { readImage: true } } })
    root.emit('agent/created', { agent })
    check('request tools', (await view(root, agent)).tools, ['read', 'read_image'])
  }

  console.log('\n[8] bash switch on: the platform shell')
  {
    const { root, agent } = await boot({ config: { defaults: { bash: true, persona: 'none' } } })
    root.emit('agent/created', { agent })
    check('request tools', (await view(root, agent)).tools, [process.platform === 'win32' ? 'pwsh' : 'bash'])
  }

  console.log('\n[9] environment off injects nothing; on injects one dated line')
  {
    const off = await boot({ config: { defaults: { env: false, persona: 'none' }, envOptions: { date: true } } })
    off.root.emit('agent/created', { agent: off.agent })
    check('no environment text while off', (await view(off.root, off.agent)).contextText, '')

    const on = await boot({ config: { defaults: { env: true, persona: 'none' }, envOptions: { date: true } } })
    on.root.emit('agent/created', { agent: on.agent })
    const text = (await view(on.root, on.agent)).contextText
    check('a compact date line appears', /^Current date: \d{4}-\d{2}-\d{2} \S+$/.test(text), true)
    check('no location or device line without their sub-options', /Location|Device/.test(text), false)
    check('the working-directory line still stays out', /Current working directory/.test(text), false)
  }

  console.log('\n[10] persona text drives the prompt; "none" renders nothing')
  {
    const { root, agent } = await boot({ config: { defaults: { persona: 'architect' } } })
    root.emit('agent/created', { agent })
    const text = (await view(root, agent)).prompt
    const personas = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'presets', 'personas.json'), 'utf8'))
    check('architect persona is the whole prompt', text.includes(personas.architect), true)
    check('deployment persona is shadowed, not appended', text.includes('deployment persona'), false)
  }

  console.log('\n[11] the workspace path follows files/bash, appears once, and is the only path line')
  {
    const on = await boot({ config: { defaults: { files: true, bash: true, persona: 'none' } } })
    on.root.emit('agent/created', { agent: on.agent })
    const text = (await view(on.root, on.agent)).contextText
    check('exactly one workspace line', (text.match(/Workspace root:/g) ?? []).length, 1)
    check('it carries the session cwd', text.includes('D:\\\\work\\\\demo'), true)
    check('the native working-directory line never duplicates it', /Current working directory/.test(text), false)

    const off = await boot({ config: { defaults: { persona: 'none' } } })
    off.root.emit('agent/created', { agent: off.agent })
    check('no workspace line with both switches off', /Workspace root:/.test((await view(off.root, off.agent)).contextText), false)
  }

  console.log('\n[12] switching off then on again reaches the next assembly')
  {
    const server = webServer()
    const { root, agent } = await boot({ config: { defaults: { web: true, persona: 'none' } } })
    root.provide('webServer', server)
    await settle()
    root.emit('agent/created', { agent })
    check('starts with the two web tools', (await view(root, agent)).tools, ['web_fetch', 'web_search'])

    const route = server.route('/api/tinychat/state')
    const off = await callRoute(route, { method: 'POST', sessionId: 'session-test', body: { web: false } })
    check('the write is accepted', off.status, 200)
    check('off hides them on the next assembly', (await view(root, agent)).tools, [])

    await callRoute(route, { method: 'POST', sessionId: 'session-test', body: { web: true } })
    check('on exposes them again (the old restriction is not left intersecting)', (await view(root, agent)).tools, ['web_fetch', 'web_search'])

    await callRoute(route, { method: 'POST', sessionId: 'session-test', body: { files: true } })
    check('a second switch adds its tool on top', (await view(root, agent)).tools, ['read', 'web_fetch', 'web_search'])

    const read = await callRoute(route, { method: 'GET', sessionId: 'session-test' })
    check('GET reports the session state the toolbar renders', read.json?.state?.web, true)
    check('and the session is visible to the toolbar', read.json?.visible, true)
  }

  console.log('\n[13] another preset is untouched')
  {
    const { root, agent } = await boot({
      config: { defaults: { web: true, files: true, persona: 'architect' } },
      preset: 'standard',
    })
    root.emit('agent/created', { agent })
    const seen = await view(root, agent)
    const personas = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'presets', 'personas.json'), 'utf8'))
    check('no restriction installed', seen.tools, [...PRESET_TOOLS, ...PROFILE_TOOLS].sort())
    check('no tinychat prompt', seen.prompt.includes(personas.architect), false)
    check('the native working-directory context is untouched', /Current working directory/.test(seen.contextText), true)
    check('no tinychat contexts', seen.contextNames.filter(name => name.startsWith('tinychat:')), [])
  }

  console.log('\n[14] a missing storage facility still masks tools (no silent unmasking)')
  {
    const { root, agent } = await boot({ config: { defaults: { persona: 'none' } }, storage: false })
    root.emit('agent/created', { agent })
    const seen = await view(root, agent)
    check('no tools leak without durable storage', seen.tools, [])
  }

  console.log('\n[15] the agent is created before the storage domain opens (real boot order)')
  {
    const { root, agent } = await boot({
      config: { defaults: { web: true, persona: 'none' } },
      stored: { web: false, files: false, bash: false, env: false, persona: 'none' },
      storageDelayMs: 400,
    })
    // Boot returns after its own settle, but the domain opens later than that.
    root.emit('agent/created', { agent })
    const early = await view(root, agent)
    check('nothing is admitted before the record is readable', early.tools, [])
    check('and no persona is guessed either', early.prompt, '')
    await settle(600)
    const late = await view(root, agent)
    check('once the domain opens, the recorded off state keeps the web tools out',
      late.tools.filter(name => name === 'web_search' || name === 'web_fetch'), [])
    check('the recorded persona is then applied', late.prompt, JSON.parse(
      readFileSync(join(import.meta.dirname, '..', 'presets', 'personas.json'), 'utf8'),
    ).none)
  }

  console.log('\n[16] a very late domain still ends the pending state (bounded wait)')
  {
    const { root, agent } = await boot({
      config: { defaults: { web: true, persona: 'none' } },
      storageDelayMs: 5000,
    })
    root.emit('agent/created', { agent })
    check('pending hides every tool', (await view(root, agent)).tools, [])
    // STORAGE_GRACE_MS is 2000, so the bound releases the pending state first.
    await settle(2400)
    check('after the bound the profile defaults apply instead of staying empty',
      (await view(root, agent)).tools, ['web_fetch', 'web_search'])
  }

  console.log('\n[17] the exact bug shape: a first turn that carries no runtime-context snapshot')
  {
    // Regression for the observed first-turn overhead — a `<system-reminder>`
    // block holding "Current working directory", which is the native REQUIRED
    // context the preset must keep out while files and bash are off. AGENTS.md
    // itself is a separate user-role message and must still arrive.
    const { root, agent } = await boot({ config: { defaults: { persona: 'none' } } })
    root.emit('agent/created', { agent })
    const seen = await view(root, agent)
    check('no context section is rendered at all', seen.contextText, '')
    // The entry is present but EMPTY: the preset owns the name so the native
    // provider cannot put its text back during the request-admission refresh.
    check('the workspace entry resolves to empty text', (() => {
      const admitted = seen.contextNames.filter(name => name === 'working-directory:current')
      return admitted.length === 0 || seen.contextText === ''
    })(), true)

    // With files on, the same single line must be the only path statement — never
    // paired with the native one, which is what produced two path lines before.
    const filesOn = await boot({ config: { defaults: { files: true, persona: 'none' } } })
    filesOn.root.emit('agent/created', { agent: filesOn.agent })
    const filesSeen = await view(filesOn.root, filesOn.agent)
    check('exactly one path line once the refresh has run',
      (filesSeen.contextText.match(/Workspace root:/g) ?? []).length, 1)
    check('and no native "Current working directory" duplicate',
      /Current working directory/.test(filesSeen.contextText), false)
  }

  console.log('\n[18] the runtime context survives a refresh cycle (request admission)')
  {
    // `refreshContext()` runs on every attempt inside a step, not once per step:
    // the entry must stay filtered there too, which the assembled view above can
    // only prove for the first call.
    const { root, agent } = await boot({ config: { defaults: { persona: 'none' } } })
    root.emit('agent/created', { agent })
    const context = { scope: agent, agent }
    let assembly = await root.systemPrompt.assemble(context)
    for (let round = 0; round < 3; round += 1) {
      assembly = root.systemPrompt.refreshContext(assembly, context)
      const text = renderContextSections(assembly).map(section => section.text).join('\n')
      check(`round ${round + 1} stays free of runtime context`, text, '')
    }
  }

  console.log('\n[19] an early switch change is not reverted by the domain opening later')
  {
    const server = webServer()
    const { root, agent } = await boot({
      config: { defaults: { persona: 'none' } },
      stored: { web: true, files: false, bash: false, env: false, persona: 'none' },
      storageDelayMs: 300,
    })
    root.provide('webServer', server)
    await settle()
    root.emit('agent/created', { agent })
    // The user closes the web switch before the domain finishes opening. The
    // durable record still says on; the newer in-memory write must win.
    const route = server.route('/api/tinychat/state')
    await callRoute(route, { method: 'POST', sessionId: 'session-test', body: { web: false } })
    await settle(500)
    check('the closed switch survives the late adoption of the durable record',
      (await view(root, agent)).tools, [])
    const read = await callRoute(route, { method: 'GET', sessionId: 'session-test' })
    check('and the reported state agrees', read.json?.state?.web, false)
  }

  console.log('\n[20] repeated switching never stacks restrictions')
  {
    // Each `restrict()` intersects, so a mask that is installed without lifting
    // the previous one pins the session to the narrowest list it ever had. Cycle
    // the same switch several times and confirm the widest state still wins.
    const server = webServer()
    const { root, agent } = await boot({ config: { defaults: { persona: 'none' } } })
    root.provide('webServer', server)
    await settle()
    root.emit('agent/created', { agent })
    const route = server.route('/api/tinychat/state')
    for (let round = 0; round < 3; round += 1) {
      await callRoute(route, { method: 'POST', sessionId: 'session-test', body: { web: true } })
      check(`round ${round + 1}: on exposes the web tools`, (await view(root, agent)).tools, ['web_fetch', 'web_search'])
      await callRoute(route, { method: 'POST', sessionId: 'session-test', body: { web: false } })
      check(`round ${round + 1}: off hides them again`, (await view(root, agent)).tools, [])
    }
    // And the widest combination at the end still comes through intact.
    await callRoute(route, { method: 'POST', sessionId: 'session-test', body: { web: true, files: true, bash: true } })
    check('every switch opened at once yields exactly their tools',
      (await view(root, agent)).tools,
      ['pwsh', 'read'].concat(['web_fetch', 'web_search']).sort())
  }

  console.log('\n[21] settings sub-options survive sequential partial writes (persistence bug)')
  {
    // The settings page writes one key per checkbox. Each write must preserve
    // every sub-option chosen in an earlier visit/segment, including across the
    // config-editor restart that a normal config edit triggers. The old code
    // merged over a stale `rawConfig` and re-expanded defaults, so checking
    // readImage silently reset a previously checked `write` (and vice versa).
    const server = webServer()
    const initial = {
      defaults: { web: false, files: false, bash: false, env: false, persona: 'assistant' },
      fileOptions: { readImage: false, list: false, write: false, edit: false },
      envOptions: { date: true, weekday: false, location: false, device: false },
      customPersonas: [],
    }
    const editor = configEditor(initial)
    const { root } = await boot({ config: initial, editor })
    root.provide('webServer', server)
    await settle()
    const route = server.route('/api/tinychat/config')

    const readConfig = async () => (await callRoute(route, { method: 'GET' })).json

    // Simulate a user checking sub-options one at a time, in separate visits.
    const firstWrite = await callRoute(route, {
      method: 'POST', body: { fileOptions: { write: true } },
    })
    if (firstWrite.status !== 200) console.log(`       first write error: ${JSON.stringify(firstWrite.json)}`)
    check('first write accepted', firstWrite.status, 200)
    check('write is on', (await readConfig()).fileOptions.write, true)

    check('second write accepted', (await callRoute(route, {
      method: 'POST', body: { envOptions: { device: true } },
    })).status, 200)
    let seen = await readConfig()
    check('device is on', seen.envOptions.device, true)
    check('write survives a different group edit', seen.fileOptions.write, true)

    check('third write accepted', (await callRoute(route, {
      method: 'POST', body: { fileOptions: { readImage: true } },
    })).status, 200)
    seen = await readConfig()
    check('readImage is on', seen.fileOptions.readImage, true)
    check('write survives a same-group edit', seen.fileOptions.write, true)
    check('device survives a file-group edit', seen.envOptions.device, true)
    check('date default survives', seen.envOptions.date, true)

    // The editor's row config is the authoritative persisted profile override;
    // the values must be there, not just in the HTTP response.
    check('profile override keeps write', editor.entry.options.config.fileOptions.write, true)
    check('profile override keeps readImage', editor.entry.options.config.fileOptions.readImage, true)
    check('profile override keeps device', editor.entry.options.config.envOptions.device, true)
  }

  console.log('\n[22] built-in persona prompt can be overridden and reverted')
  {
    const shipped = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'presets', 'personas.json'), 'utf8'))
    const server = webServer()
    const initial = {
      defaults: { persona: 'assistant' },
      customPersonas: [],
      personaOverrides: {},
    }
    const editor = configEditor(initial)
    const { root, agent } = await boot({ config: initial, editor })
    root.emit('agent/created', { agent })
    root.provide('webServer', server)
    await settle()
    const route = server.route('/api/tinychat/config')

    // Shipped text is the default until the user edits it.
    let seen = (await callRoute(route, { method: 'GET' })).json
    check('builtinTexts carries the shipped assistant prompt', seen.builtinTexts.assistant, shipped.assistant)
    check('no override yet', seen.personaOverrides.assistant, undefined)
    check('prompt uses the shipped text', (await view(root, agent)).prompt.includes(shipped.assistant), true)

    // Editing a built-in persists an override and drives the next prompt.
    const edited = '你是一名严谨的测试助手。'
    check('override write accepted', (await callRoute(route, {
      method: 'POST', body: { personaOverrides: { assistant: edited } },
    })).status, 200)
    seen = (await callRoute(route, { method: 'GET' })).json
    check('override is visible in GET', seen.personaOverrides.assistant, edited)
    check('effective builtin text reflects the override', seen.builtinTexts.assistant, edited)
    check('edited prompt drives the model', (await view(root, agent)).prompt, edited)
    check('override is persisted in the profile row', editor.entry.options.config.personaOverrides.assistant, edited)

    // An empty string is a valid, deliberate override (empty system prompt).
    check('empty override accepted', (await callRoute(route, {
      method: 'POST', body: { personaOverrides: { assistant: '' } },
    })).status, 200)
    check('empty override yields no prompt', (await view(root, agent)).prompt, '')
    check('empty override is not treated as absent', (await callRoute(route, { method: 'GET' })).json.personaOverrides.assistant, '')

    // `null` removes the override and restores the shipped text.
    check('revert write accepted', (await callRoute(route, {
      method: 'POST', body: { personaOverrides: { assistant: null } },
    })).status, 200)
    seen = (await callRoute(route, { method: 'GET' })).json
    check('override removed', seen.personaOverrides.assistant, undefined)
    check('shipped text restored', seen.builtinTexts.assistant, shipped.assistant)
    check('prompt uses shipped text again', (await view(root, agent)).prompt.includes(shipped.assistant), true)

    // `none` stays empty even if someone writes an override for it.
    await callRoute(route, {
      method: 'POST', body: { personaOverrides: { none: 'must not appear' }, defaults: { persona: 'none' } },
    })
    await settle()
    check('none persona cannot be given a prompt', (await view(root, agent)).prompt, '')
  }

  console.log('\n[23] config API exposes the bundle version and custom personas can be added')
  {
    const server = webServer()
    const editor = configEditor({ defaults: { persona: 'none' }, customPersonas: [] })
    const { root } = await boot({ config: editor.entry.options.config, editor })
    root.provide('webServer', server)
    await settle()
    const route = server.route('/api/tinychat/config')
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'))

    const seen = (await callRoute(route, { method: 'GET' })).json
    check('version comes from the manifest', seen.version, pkg.version)
    check('roster marks built-ins', seen.personas.filter(p => p.builtin).map(p => p.id),
      ['none', 'assistant', 'architect', 'programmer'])

    const added = { id: 'custom-reviewer', name: '评审', text: '你是一名评审。' }
    check('add persona write accepted', (await callRoute(route, {
      method: 'POST', body: { customPersonas: [added] },
    })).status, 200)
    const after = (await callRoute(route, { method: 'GET' })).json
    check('new persona persisted', after.customPersonas, [added])
    check('new persona appears in the roster', after.personas.some(p => p.id === added.id && p.name === added.name), true)
    check('new persona is not built-in', after.personas.find(p => p.id === added.id).builtin, false)
  }

  console.log('\n[24] a built-in persona can be deleted and restored')
  {
    const shipped = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'presets', 'personas.json'), 'utf8'))
    const server = webServer()
    const initial = {
      defaults: { persona: 'architect' },
      customPersonas: [],
      personaOverrides: {},
      deletedPersonas: [],
    }
    const editor = configEditor(initial)
    const { root, agent } = await boot({ config: initial, editor })
    root.emit('agent/created', { agent })
    root.provide('webServer', server)
    await settle()
    const route = server.route('/api/tinychat/config')
    const readConfig = async () => (await callRoute(route, { method: 'GET' })).json

    let seen = await readConfig()
    check('the roster starts with every built-in',
      seen.personas.filter(persona => persona.builtin).map(persona => persona.id),
      ['none', 'assistant', 'architect', 'programmer'])
    check('none is not offered for deletion', seen.deletablePersonaIds.includes('none'), false)
    check('the other built-ins are', seen.deletablePersonaIds, ['assistant', 'architect', 'programmer'])
    check('the default persona resolves to its shipped prompt', (await view(root, agent)).prompt.includes(shipped.architect), true)

    // Delete the persona the session is using: it must disappear from the roster
    // and the session must stop paying for it (falling back to '').
    check('delete write accepted', (await callRoute(route, {
      method: 'POST', body: { deletedPersonas: ['architect'] },
    })).status, 200)
    seen = await readConfig()
    check('the deleted built-in leaves the roster', seen.personas.some(persona => persona.id === 'architect'), false)
    check('the deletion is reported', seen.deletedPersonas, ['architect'])
    check('the session using it falls back to no prompt', (await view(root, agent)).prompt, '')
    check('the shipped roster is still reported for a restore action',
      seen.builtinPersonas.map(persona => persona.id), ['none', 'assistant', 'architect', 'programmer'])
    check('the deletion is persisted in the profile row', editor.entry.options.config.deletedPersonas, ['architect'])

    // An override written before the deletion must survive it: deletion hides the
    // persona, it does not destroy the user's edited prompt.
    await callRoute(route, { method: 'POST', body: { personaOverrides: { programmer: '自定义程序员' } } })
    await callRoute(route, { method: 'POST', body: { deletedPersonas: ['architect', 'programmer'] } })
    seen = await readConfig()
    check('both deleted', seen.deletedPersonas, ['architect', 'programmer'])
    check('the pre-deletion override is retained', seen.personaOverrides.programmer, '自定义程序员')

    // Restoring brings the edited prompt back rather than the shipped one.
    await callRoute(route, { method: 'POST', body: { deletedPersonas: ['architect'] } })
    await callRoute(route, { method: 'POST', body: { defaults: { persona: 'programmer' } } })
    seen = await readConfig()
    check('restore brings the persona back', seen.personas.some(persona => persona.id === 'programmer'), true)
    check('and the edited prompt still drives the model', (await view(root, agent)).prompt, '自定义程序员')

    // `none` is the zero-cost floor and cannot be removed.
    check('deleting none is ignored', (await callRoute(route, {
      method: 'POST', body: { deletedPersonas: ['none'] },
    })).status, 200)
    seen = await readConfig()
    check('none stays in the roster', seen.personas.some(persona => persona.id === 'none'), true)
    check('and none survives the rejected deletion', seen.deletedPersonas.includes('none'), false)

    // Unknown ids are inert rather than persisted.
    await callRoute(route, { method: 'POST', body: { deletedPersonas: ['nope', 'architect'] } })
    check('unknown persona ids are dropped', (await readConfig()).deletedPersonas, ['architect'])
  }

  console.log('\n[25] the AGENTS.md switches are per-session state with profile defaults')
  {
    const server = webServer()
    const initial = {
      defaults: { persona: 'none' },
      agents: { userGlobal: false, project: true },
      customPersonas: [],
    }
    const editor = configEditor(initial)
    const { root, agent } = await boot({ config: initial, editor })
    root.emit('agent/created', { agent })
    root.provide('webServer', server)
    await settle()
    const configRoute = server.route('/api/tinychat/config')
    const stateRoute = server.route('/api/tinychat/state')

    const config = await callRoute(configRoute, { method: 'GET' })
    check('the profile defaults are exposed to the settings page', config.json.agents, { userGlobal: false, project: true })
    check('a new session inherits them', (await callRoute(stateRoute, { method: 'GET', sessionId: 'session-test' })).json?.state?.agentsProject, true)
    check('and the closed one stays closed', (await callRoute(stateRoute, { method: 'GET', sessionId: 'session-test' })).json?.state?.agentsUserGlobal, false)

    await callRoute(stateRoute, { method: 'POST', sessionId: 'session-test', body: { agentsUserGlobal: true } })
    check('a session can open one without touching the profile default',
      (await callRoute(stateRoute, { method: 'GET', sessionId: 'session-test' })).json?.state?.agentsUserGlobal, true)
    check('the profile default is unchanged', (await callRoute(configRoute, { method: 'GET' })).json.agents.userGlobal, false)

    check('the settings page can change the default', (await callRoute(configRoute, {
      method: 'POST', body: { agents: { userGlobal: true } },
    })).status, 200)
    check('the new default is reported', (await callRoute(configRoute, { method: 'GET' })).json.agents, { userGlobal: true, project: true })
    check('the existing session keeps its own recorded pair',
      (await callRoute(stateRoute, { method: 'GET', sessionId: 'session-test' })).json?.state?.agentsProject, true)
  }

  console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures} failing checks)`}\n`)
  process.exit(failures === 0 ? 0 : 1)
}

const PROFESSION_ONLY = new Set(['research', 'weather', 'free_search_test', 'platform_search'])

await main()
