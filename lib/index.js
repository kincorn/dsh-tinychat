import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BUILTIN_ROSTER, DELETABLE_BUILTIN_IDS, PRESET_ID, PENDING_SIGNATURE, allowedTools, effectivePersona,
  isRecord, mergeState, normalizeConfig, normalizeDeleted, personaRoster, personaText, sessionState, signatureOf,
} from './config.js'
import { InstructionMounts } from './instructions.js'
import { FALLBACK_LOCALE, isValidLocaleId, loadLocalePacks, readPreferredLocale } from './i18n.js'
import { hasEnabledPresetDeclaration, tinychatPresetDefinition } from './preset.js'
import { registerAgentPrompt } from './prompt.js'
import { SessionStateStore } from './state-store.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PACKAGE_PATH = join(HERE, '..', 'package.json')
const LOCALE_DIR = join(HERE, '..', 'locale')
const BUNDLE_VERSION = loadVersion()

function loadVersion() {
  try {
    const pkg = JSON.parse(readFileSync(PACKAGE_PATH, 'utf8'))
    return typeof pkg.version === 'string' && pkg.version !== '' ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

export const name = 'tinychat'

function presetOf(agent, agentPresets) {
  try {
    const events = agent?.session?.ownEvents?.() ?? []
    for (let index = events.length - 1; index >= 0; index -= 1) {
      if (events[index]?.type !== 'agent-preset/selected') continue
      const selected = events[index]?.data?.agentPreset
      if (typeof selected === 'string' && selected !== '') return selected
    }
  } catch {
    // Try the registry and header below.
  }
  try {
    const composed = agentPresets?.composedPreset?.(agent?.ctx)
    if (typeof composed === 'string' && composed !== '') return composed
  } catch {
    // Try the recorded header below.
  }
  const recorded = agent?.session?.header?.agentPreset
  return typeof recorded === 'string' && recorded !== '' ? recorded : undefined
}

export function apply(ctx, rawConfig) {
  let config = normalizeConfig(rawConfig)
  let localePacks = loadLocalePacks(LOCALE_DIR)
  let activeLocale = readPreferredLocale(ctx)
  let presetRevision = 0
  const store = new SessionStateStore(ctx)
  const instructions = new InstructionMounts(ctx)
  const bindings = new Map()
  const inside = new WeakSet()
  const NO_TOOLS = new Set()

  /**
   * DSH's preset surfaces cache the roster and refresh it when the
   * `agent-preset-registry` settings document is invalidated. Re-emitting that
   * forwarded invalidation after the live locale (and therefore the roster's
   * localized `name`/`description`) changed lets the cards and pickers update
   * without a page reload.
   */
  const announcePresetText = () => {
    presetRevision += 1
    try {
      ctx.emit('settings/document-updated', 'agent-preset-registry', presetRevision)
    } catch (error) {
      ctx.logger?.warn?.(`tinychat: could not announce preset text change: ${error?.message ?? error}`)
    }
  }

  const setActiveLocale = (locale) => {
    if (!isValidLocaleId(locale)) return
    if (typeof activeLocale === 'string' && activeLocale.toLowerCase() === locale.toLowerCase()) return
    activeLocale = locale
    announcePresetText()
  }

  const syncLocaleFromSettings = () => {
    const preference = readPreferredLocale(ctx)
    if (preference !== undefined) setActiveLocale(preference)
  }

  // Language choices persist through DSH settings. A change from any client
  // reaches us here, so the roster refreshes along with the UI.
  ctx.on('settings/document-updated', (ns) => {
    if (ns === 'locale') syncLocaleFromSettings()
  })
  ctx.inject(['settings'], () => { syncLocaleFromSettings() })

  ctx.inject(['storageDomain'], (storageCtx) => { void store.attach(storageCtx.storageDomain) })
  store.armDeadline()

  const stateOf = session => sessionState(config, store.get(String(session?.id)))
  const readableStateOf = session => (store.settled ? stateOf(session) : undefined)
  const isTinychat = agent => agent !== undefined && presetOf(agent, ctx.get('agentPresets')) === PRESET_ID

  // Snapshot the new-session defaults when the session is first composed, so
  // later profile edits only affect sessions created after the edit. Existing
  // durable records are authoritative and never overwritten here.
  function seedState(session) {
    if (!store.settled) return
    const sessionId = String(session.id)
    if (store.get(sessionId) === undefined) store.set(sessionId, stateOf(session))
  }

  ctx.provide('tinychatPolicy', {
    allowedToolsFor(scope) {
      if (scope === null || typeof scope !== 'object') return undefined
      if (scope.session === undefined || scope.ctx === undefined) return undefined
      if (!isTinychat(scope)) return undefined
      return store.settled ? new Set(allowedTools(stateOf(scope.session))) : NO_TOOLS
    },
  })

  // Register the Agent preset from the Host row instead of a static YAML row,
  // so its `name`/`description` can follow the live locale on every roster
  // read. The registry owns its durable generations; this effect unregisters
  // the definition when the plugin unloads.
  ctx.inject(['agentPresets'], (scope) => {
    const registry = scope.get('agentPresets')
    if (typeof registry?.register !== 'function') return
    if (hasEnabledPresetDeclaration(ctx)) {
      ctx.logger?.warn?.('tinychat: a legacy preset-tinychat declaration is still active; remove that row to enable localized preset card text')
      return
    }
    let disposed = false
    let unregister
    scope.effect(() => async () => {
      disposed = true
      const dispose = unregister
      unregister = undefined
      if (dispose === undefined) return
      try {
        await dispose()
      } catch (error) {
        ctx.logger?.warn?.(`tinychat: could not unregister the agent preset: ${error?.message ?? error}`)
      }
    }, 'tinychat: agent preset')
    let registration
    try {
      registration = registry.register(tinychatPresetDefinition({
        currentLocale: () => activeLocale ?? FALLBACK_LOCALE,
        currentPacks: () => localePacks,
      }))
    } catch (error) {
      ctx.logger?.error?.(`tinychat: could not register the agent preset: ${error?.message ?? error}`)
      return
    }
    Promise.resolve(registration).then((dispose) => {
      if (typeof dispose !== 'function') return
      if (disposed) {
        try { dispose() } catch { /* scope already unwound */ }
        return
      }
      unregister = dispose
    }, (error) => {
      ctx.logger?.error?.(`tinychat: agent preset registration failed: ${error?.message ?? error}`)
    })
  })

  const syncInstructions = (agent) => { instructions.sync(agent, config.agents) }

  function install(agent) {
    const session = agent.session
    const key = String(session.id)
    const record = { fiber: undefined, signature: PENDING_SIGNATURE, agent }
    bindings.set(key, record)
    const fiber = agent.ctx.inject(['tools', 'systemPrompt'], (scope) => {
      try {
        registerAgentPrompt(scope, agent, { ctx, readableStateOf, getConfig: () => config })
      } catch (error) {
        ctx.logger?.error?.(`tinychat: composition failed for ${session.id}: ${error?.stack ?? error}`)
        throw error
      }
    })
    record.fiber = fiber
    fiber.catch?.((error) => {
      if (bindings.get(key) === record) bindings.delete(key)
      ctx.logger?.error?.(`tinychat: composition did not activate for ${session.id}: ${error?.message ?? error}`)
    })
  }

  function compose(agent) {
    const session = agent?.session
    if (session === undefined) return
    const pending = !store.settled
    const state = pending ? undefined : stateOf(session)
    const signature = pending ? PENDING_SIGNATURE : signatureOf(state)
    const key = String(session.id)
    const binding = bindings.get(key)
    if (binding !== undefined && binding.signature === signature && binding.fiber !== undefined) return
    if (binding === undefined) install(agent)
    seedState(session)
    syncInstructions(agent)
    const current = bindings.get(key)
    if (current !== undefined) current.signature = signature
  }

  function release(sessionId) {
    const key = String(sessionId)
    instructions.release(key)
    const binding = bindings.get(key)
    if (binding === undefined) return
    bindings.delete(key)
    try {
      binding.fiber?.dispose?.()
    } catch (error) {
      ctx.logger?.warn?.(`tinychat: could not unwind ${key}: ${error?.message ?? error}`)
    }
  }

  function recompose(sessionId) {
    const key = String(sessionId)
    const agent = bindings.get(key)?.agent ?? ctx.get('agents')?.get?.(key)
    if (agent === undefined) return
    if (!isTinychat(agent)) {
      release(key)
      return
    }
    const binding = bindings.get(key)
    if (binding !== undefined) {
      const state = store.settled ? stateOf(agent.session) : undefined
      binding.signature = state === undefined ? PENDING_SIGNATURE : signatureOf(state)
      syncInstructions(agent)
      return
    }
    const previous = inside.has(agent)
    inside.add(agent)
    try {
      compose(agent)
    } finally {
      if (!previous) inside.delete(agent)
    }
  }

  function recomposeAll() {
    for (const [sessionId, binding] of [...bindings]) {
      const agent = binding.agent
      if (agent === undefined || inside.has(agent)) continue
      inside.add(agent)
      try {
        seedState(agent.session)
        binding.signature = signatureOf(stateOf(agent.session))
        syncInstructions(agent)
      } catch (error) {
        ctx.logger?.warn?.(`tinychat: recompose failed for ${sessionId}: ${error?.message ?? error}`)
      } finally {
        inside.delete(agent)
      }
    }
  }

  store.whenReady(recomposeAll)
  store.onAttached(recomposeAll)

  function writeState(session, patch) {
    const sessionId = String(session.id)
    store.set(sessionId, mergeState(stateOf(session), patch))
    recompose(sessionId)
  }

  async function saveConfig(patch) {
    const editor = ctx.get('configEditor')
    const entry = ctx.fiber?.entry
    if (editor === undefined || entry === undefined) {
      throw new Error('profile configuration is unavailable in this launch')
    }
    let persisted
    await editor.edit(entry, (current) => {
      const next = { ...current }
      if (isRecord(patch.defaults)) next.defaults = { ...(isRecord(current.defaults) ? current.defaults : {}), ...patch.defaults }
      if (isRecord(patch.fileOptions)) next.fileOptions = { ...(isRecord(current.fileOptions) ? current.fileOptions : {}), ...patch.fileOptions }
      if (isRecord(patch.envOptions)) next.envOptions = { ...(isRecord(current.envOptions) ? current.envOptions : {}), ...patch.envOptions }
      if (isRecord(patch.agents)) next.agents = { ...(isRecord(current.agents) ? current.agents : {}), ...patch.agents }
      if (patch.customPersonas !== undefined) next.customPersonas = patch.customPersonas
      if (patch.deletedPersonas !== undefined) next.deletedPersonas = normalizeDeleted(patch.deletedPersonas)
      if (isRecord(patch.personaOverrides)) {
        const overrides = { ...(isRecord(current.personaOverrides) ? current.personaOverrides : {}) }
        for (const [id, text] of Object.entries(patch.personaOverrides)) {
          if (text === null || text === undefined) delete overrides[id]
          else if (typeof text === 'string') overrides[id] = text
        }
        next.personaOverrides = overrides
      }
      persisted = next
      return next
    })
    config = normalizeConfig(persisted ?? config)
    for (const sessionId of [...bindings.keys()]) recompose(sessionId)
  }

  ctx.on('agent/created', ({ agent }) => { if (isTinychat(agent)) compose(agent) })
  ctx.on('agent/disposed', ({ agent }) => {
    if (agent?.session?.id !== undefined) release(agent.session.id)
  })
  ctx.on('agent-preset/selected', (sessionId, agentPreset) => {
    if (agentPreset !== PRESET_ID) {
      release(sessionId)
      return
    }
    const agent = ctx.get('agents')?.get?.(String(sessionId))
    if (agent !== undefined && isTinychat(agent)) compose(agent)
  })

  for (const agent of ctx.get('agents')?.list?.() ?? []) {
    if (isTinychat(agent)) compose(agent)
  }

  ctx.inject(['webServer'], (webCtx) => {
    const webServer = webCtx.webServer
    const sendJson = (res, value, status = 200) => {
      res.statusCode = status
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.end(JSON.stringify(value))
    }
    const readBody = req => new Promise((resolve, reject) => {
      let body = ''
      req.setEncoding('utf8')
      req.on('data', (chunk) => { body += chunk })
      req.on('end', () => {
        if (body === '') return resolve({})
        try {
          resolve(JSON.parse(body))
        } catch {
          reject(new Error('invalid JSON body'))
        }
      })
      req.on('error', reject)
    })
    const agentFor = (req) => {
      const sessionId = new URL(String(req.url), 'http://localhost').searchParams.get('sessionId')
      return sessionId === null || sessionId === '' ? undefined : ctx.get('agents')?.get?.(sessionId)
    }

    const stateHandler = async (req, res) => {
      try {
        const agent = agentFor(req)
        if (req.method === 'GET') {
          return sendJson(res, {
            visible: agent !== undefined && isTinychat(agent),
            state: agent === undefined ? null : stateOf(agent.session),
            personas: personaRoster(config),
          })
        }
        if (req.method === 'POST') {
          if (agent === undefined) return sendJson(res, { error: 'unknown session' }, 404)
          if (!isTinychat(agent)) return sendJson(res, { error: 'not a tinychat session' }, 409)
          const patch = await readBody(req)
          if (!isRecord(patch)) return sendJson(res, { error: 'invalid body' }, 400)
          writeState(agent.session, patch)
          return sendJson(res, { ok: true, state: stateOf(agent.session) })
        }
        return sendJson(res, { error: 'method not allowed' }, 405)
      } catch (error) {
        return sendJson(res, { error: error?.message ?? String(error) }, 400)
      }
    }

    const configHandler = async (req, res) => {
      try {
        if (req.method === 'GET') {
          return sendJson(res, {
            defaults: config.defaults,
            fileOptions: config.fileOptions,
            envOptions: config.envOptions,
            agents: config.agents,
            customPersonas: config.customPersonas,
            personaOverrides: config.personaOverrides,
            deletedPersonas: config.deletedPersonas,
            personas: personaRoster(config),
            builtinPersonas: BUILTIN_ROSTER,
            deletablePersonaIds: DELETABLE_BUILTIN_IDS,
            builtinTexts: Object.fromEntries(
              BUILTIN_ROSTER.map(persona => [persona.id, personaText(persona.id, config)]),
            ),
            version: BUNDLE_VERSION,
          })
        }
        if (req.method === 'POST') {
          const patch = await readBody(req)
          if (!isRecord(patch)) return sendJson(res, { error: 'invalid body' }, 400)
          await saveConfig(patch)
          return sendJson(res, { ok: true })
        }
        return sendJson(res, { error: 'method not allowed' }, 405)
      } catch (error) {
        return sendJson(res, { error: error?.message ?? String(error) }, 400)
      }
    }

    // The browser fetches the same per-language packs the Host reads for the
    // preset metadata. Re-reading on every request lets a newly translated
    // file be picked up by the next page load without touching code.
    const localesHandler = (req, res) => {
      if (req.method !== 'GET') return sendJson(res, { error: 'method not allowed' }, 405)
      try {
        localePacks = loadLocalePacks(LOCALE_DIR)
        return sendJson(res, {
          locales: localePacks.map(pack => ({
            id: pack.id,
            label: pack.label,
            ...(pack.fallback === undefined ? {} : { fallback: pack.fallback }),
            ui: pack.ui,
          })),
        })
      } catch (error) {
        return sendJson(res, { error: error?.message ?? String(error) }, 400)
      }
    }

    // The browser's active locale can be provisional (browser-derived) and
    // therefore absent from Host settings. Every client reports it on load and
    // on each switch, which also refreshes the preset roster in the process.
    const localeHandler = async (req, res) => {
      try {
        if (req.method !== 'POST') return sendJson(res, { error: 'method not allowed' }, 405)
        const patch = await readBody(req)
        if (!isRecord(patch) || !isValidLocaleId(patch.locale)) {
          return sendJson(res, { error: 'invalid locale' }, 400)
        }
        localePacks = loadLocalePacks(LOCALE_DIR)
        setActiveLocale(patch.locale)
        return sendJson(res, { ok: true })
      } catch (error) {
        return sendJson(res, { error: error?.message ?? String(error) }, 400)
      }
    }

    webCtx.effect(() => webServer.register({ kind: 'exact', path: '/api/tinychat/state', handler: stateHandler }))
    webCtx.effect(() => webServer.register({ kind: 'exact', path: '/api/tinychat/config', handler: configHandler }))
    webCtx.effect(() => webServer.register({ kind: 'exact', path: '/api/tinychat/locales', handler: localesHandler }))
    webCtx.effect(() => webServer.register({ kind: 'exact', path: '/api/tinychat/locale', handler: localeHandler }))
  })

  ctx.effect(() => () => {
    for (const binding of bindings.values()) {
      try {
        binding.fiber?.dispose?.()
      } catch {
        // Best effort during Host unload.
      }
    }
    bindings.clear()
    instructions.disposeAll()
  }, 'tinychat: agent compositions')
}
