/**
 * Host half of the tinychat preset bundle.
 *
 * Responsibilities (see `doc/设计方案.md`):
 *  - Own the per-session switch state (web / files / bash / env) and the persona
 *    choice, persisted per session through the profile's storage domain so a
 *    session restores them across a restart.
 *  - Contribute the persona, the environment line, the workspace line, and the
 *    dynamic tool whitelist through one agent-scoped Fiber, rebuilt whenever the
 *    switches change. A change therefore reaches the model on the next request
 *    and never rewrites an earlier one.
 *  - Serve the browser half's reads and writes through two exact HTTP routes.
 *  - Leave AGENTS.md injection entirely to the native
 *    `@deepseek-ai/dsh-agent-instructions` row that the preset declares.
 *
 * Every registration here is scoped to agents whose committed preset is
 * `tinychat`. Other presets see no prompt contribution, no restriction, and no
 * filtered context.
 *
 * @module @local/dsh-tinychat
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PERSONAS_PATH = join(HERE, '..', 'presets', 'personas.json')
const PACKAGE_PATH = join(HERE, '..', 'package.json')

/** Preset id this bundle serves. */
const PRESET_ID = 'tinychat'

/** Bundle version, shown in the settings page. */
const BUNDLE_VERSION = loadVersion()

/**
 * @returns the bundle's own version, or 'unknown' when the manifest is unreadable.
 * Reading the manifest we ship next to this file is the single source of truth:
 * no hard-coded copy, and no dependency on the browser module loader.
 */
function loadVersion() {
  try {
    const pkg = JSON.parse(readFileSync(PACKAGE_PATH, 'utf8'))
    return typeof pkg.version === 'string' && pkg.version !== '' ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

/** Cordis plugin name used by Loader diagnostics. */
export const name = 'tinychat'

/** The durable storage unit holding one record per session. */
const DOMAIN_NAME = 'tinychat'
const DOMAIN_TABLE = 'states'
const DOMAIN_VERSION = 1

/** The native required working-directory context this bundle shadows and filters. */
const WORKING_DIRECTORY_CONTEXT = 'working-directory:current'

/** Our own environment context name. */
const ENVIRONMENT_CONTEXT = 'tinychat:environment'

/**
 * How long a fresh composition may run without the durable storage domain.
 *
 * The per-session record is the authority for the switches; profile defaults are
 * only a seed for sessions that have none. The domain opens asynchronously during
 * Host boot, so an Agent created at that moment would otherwise compose from the
 * profile defaults — which is exactly how a closed web switch came back as two
 * web tools on the first turn. While the wait is running the composition admits
 * no tool at all; once it expires the session is treated as having no record, and
 * a domain that opens later recomposes everything.
 */
const STORAGE_GRACE_MS = 2000

/** Prompt-context order for our environment line, just after the working directory. */
const CONTEXT_ORDER_ENVIRONMENT = 105

/** Built-in persona texts (ids: none / assistant / architect / programmer). */
const BUILTIN_PERSONAS = loadPersonas()

/**
 * Composition signature used while the durable per-session record is still
 * unreadable. It is distinct from every real signature, so the composition made
 * after the domain opens always replaces the pending one.
 */
const PENDING_SIGNATURE = 'pending-storage'

/** Switch keys, in toolbar order. */
const SWITCHES = ['web', 'files', 'bash', 'env']

/** File sub-options, in settings-page order. */
const FILE_OPTIONS = ['readImage', 'list', 'write', 'edit']

/** Environment sub-options. */
const ENV_OPTIONS = ['date', 'weekday', 'location', 'device']

/** Tools each switch exposes when on. `read` is the fixed anchor of `files`. */
const TOOLS_FOR_SWITCH = {
  web: ['web_search', 'web_fetch'],
  files: ['read'],
  bash: [process.platform === 'win32' ? 'pwsh' : 'bash'],
}

/** Tools each file sub-option appends. `list` maps to the shipped search package's `glob`. */
const TOOLS_FOR_FILE_OPTION = {
  readImage: ['read_image'],
  list: ['glob'],
  write: ['write'],
  edit: ['edit'],
}

/** The built-in persona roster shown in the toolbar and settings page. */
const BUILTIN_ROSTER = [
  { id: 'none', name: '无', builtin: true },
  { id: 'assistant', name: '助理', builtin: true },
  { id: 'architect', name: '架构师', builtin: true },
  { id: 'programmer', name: '程序员', builtin: true },
]

/** @returns {Record<string, string>} the built-in persona texts, or empty texts when unreadable. */
function loadPersonas() {
  try {
    return JSON.parse(readFileSync(PERSONAS_PATH, 'utf8'))
  } catch {
    return { none: '', assistant: '', architect: '', programmer: '' }
  }
}

/** @returns whether `value` is a non-array object. */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** @returns exactly `keys`, each true only when the raw value is true. */
function pickBooleans(raw, keys) {
  const source = isRecord(raw) ? raw : {}
  const result = {}
  for (const key of keys) result[key] = source[key] === true
  return result
}

/** @returns whether `entry` is a well-formed custom persona record. */
function isCustomPersona(entry) {
  return isRecord(entry)
    && typeof entry.id === 'string' && entry.id !== ''
    && typeof entry.name === 'string'
    && typeof entry.text === 'string'
}

/** Built-in persona ids the user may override with a custom prompt. */
const BUILTIN_IDS = BUILTIN_ROSTER.map(persona => persona.id)

/** @returns the override texts for built-in personas, keyed by built-in id. */
function normalizeOverrides(raw) {
  const source = isRecord(raw) ? raw : {}
  const result = {}
  for (const id of BUILTIN_IDS) {
    if (typeof source[id] === 'string') result[id] = source[id]
  }
  return result
}

/** Normalize the profile config into the complete shape the code below reads. */
function normalizeConfig(raw) {
  const config = isRecord(raw) ? raw : {}
  const defaults = isRecord(config.defaults) ? config.defaults : {}
  const envOptions = isRecord(config.envOptions) ? config.envOptions : {}
  return {
    defaults: {
      web: defaults.web === true,
      files: defaults.files === true,
      bash: defaults.bash === true,
      env: defaults.env === true,
      persona: typeof defaults.persona === 'string' && defaults.persona !== '' ? defaults.persona : 'assistant',
    },
    fileOptions: pickBooleans(config.fileOptions, FILE_OPTIONS),
    envOptions: {
      // The only environment sub-option the design preselects is the timestamp.
      date: envOptions.date !== false,
      weekday: envOptions.weekday === true,
      location: envOptions.location === true,
      device: envOptions.device === true,
    },
    customPersonas: Array.isArray(config.customPersonas)
      ? config.customPersonas.filter(isCustomPersona).map(({ id, name: label, text }) => ({ id, name: label, text }))
      : [],
    personaOverrides: normalizeOverrides(config.personaOverrides),
  }
}

/** The state a session starts from before it records its own switches. */
function initialState(config) {
  return {
    ...config.defaults,
    fileOptions: { ...config.fileOptions },
    envOptions: { ...config.envOptions },
  }
}

/** Merge one partial state record onto a complete state. */
function mergeState(base, patch) {
  const next = { ...base, fileOptions: { ...base.fileOptions }, envOptions: { ...base.envOptions } }
  if (!isRecord(patch)) return next
  for (const key of SWITCHES) {
    if (typeof patch[key] === 'boolean') next[key] = patch[key]
  }
  if (typeof patch.persona === 'string' && patch.persona !== '') next.persona = patch.persona
  if (isRecord(patch.fileOptions)) Object.assign(next.fileOptions, pickBooleans(patch.fileOptions, FILE_OPTIONS))
  if (isRecord(patch.envOptions)) {
    for (const key of ENV_OPTIONS) {
      if (typeof patch.envOptions[key] === 'boolean') next.envOptions[key] = patch.envOptions[key]
    }
  }
  return next
}

/**
 * Resolve one persona id to its prompt text, across built-ins and custom personas.
 * A user override of a built-in wins over the shipped default; `none` stays empty
 * so the "no persona" choice keeps the first turn truly zero-cost.
 */
function personaText(id, config) {
  if (typeof id !== 'string' || id === '' || id === 'none') return ''
  const override = config.personaOverrides[id]
  if (typeof override === 'string') return override
  if (Object.hasOwn(BUILTIN_PERSONAS, id)) return BUILTIN_PERSONAS[id] ?? ''
  const custom = config.customPersonas.find(persona => persona.id === id)
  return custom === undefined ? '' : custom.text
}

/** The persona roster: built-ins first, then custom personas. */
function personaRoster(config) {
  return [
    ...BUILTIN_ROSTER,
    ...config.customPersonas.map(persona => ({ id: persona.id, name: persona.name, builtin: false })),
  ]
}

/**
 * The complete allow-list of model-visible tool names for one session state.
 *
 * `read` is the files switch's fixed anchor — the switch means "read-only
 * access", so it stays even with every sub-option off. Sub-options only add.
 */
function allowedTools(state) {
  const allow = []
  // `files` and `env` contribute through their own branches below: the files
  // switch is the `read` anchor plus sub-options, and `env` adds no tool at all.
  for (const key of ['web', 'bash']) {
    if (state[key] === true) allow.push(...TOOLS_FOR_SWITCH[key])
  }
  if (state.files === true) {
    allow.push(...TOOLS_FOR_SWITCH.files)
    for (const option of FILE_OPTIONS) {
      if (state.fileOptions[option] === true) allow.push(...TOOLS_FOR_FILE_OPTION[option])
    }
  }
  return [...new Set(allow)]
}

/** Render the environment lines the `env` switch and its sub-options admit. */
function environmentText(state) {
  if (state.env !== true) return ''
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const now = new Date()
  const lines = []
  if (state.envOptions.date === true) {
    const date = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(now)
    lines.push(state.envOptions.weekday === true
      ? `Current date: ${date} (${new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(now)}) ${timeZone}`
      : `Current date: ${date} ${timeZone}`)
  } else if (state.envOptions.weekday === true) {
    lines.push(`Current weekday: ${new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(now)} ${timeZone}`)
  }
  if (state.envOptions.location === true) {
    lines.push('Location: not known to the harness; ask the user when the answer depends on it.')
  }
  if (state.envOptions.device === true) lines.push(`Device: ${process.platform} ${process.arch}`)
  return lines.join('\n')
}

/**
 * Read the preset a live agent actually runs.
 *
 * A session header records the preset the session was created with, while the
 * user may have selected another since, so the committed
 * `agent-preset/selected` event is read first and the registry second.
 */
function presetOf(agent, agentPresets) {
  try {
    const events = agent?.session?.ownEvents?.() ?? []
    for (let index = events.length - 1; index >= 0; index -= 1) {
      if (events[index]?.type !== 'agent-preset/selected') continue
      const selected = events[index]?.data?.agentPreset
      if (typeof selected === 'string' && selected !== '') return selected
    }
  } catch {
    // fall through to the registry
  }
  try {
    const composed = agentPresets?.composedPreset?.(agent?.ctx)
    if (typeof composed === 'string' && composed !== '') return composed
  } catch {
    // fall through to the header
  }
  const recorded = agent?.session?.header?.agentPreset
  return typeof recorded === 'string' && recorded !== '' ? recorded : undefined
}

/**
 * Per-session state: an in-process cache in front of the profile's durable
 * storage domain, so a session keeps its switches across a Host restart.
 *
 * The domain opens asynchronously, so `ready` is a promise every composition
 * awaits before reading a session's state: the recorded record outranks the
 * profile defaults for that session, and composing before the record is
 * readable would silently restore the defaults instead.
 */
class SessionStateStore {
  /** @param {import('@deepseek-ai/cordis').Context} ctx - owner context. */
  constructor(ctx) {
    this.ctx = ctx
    /** @type {Map<string, object>} sessionId → durable record value. */
    this.memory = new Map()
    /** @type {any} the opened domain handle, when storage is available. */
    this.domain = undefined
    /** @type {boolean} whether attach() has settled, successfully or not. */
    this.settled = false
    /** @type {(() => void)[]} callbacks run once attach() settles. */
    this.waiters = []
    /** @type {(() => void)[]} callbacks run once the domain actually adopts its records. */
    this.attached = []
    /** @type {Promise<void>} resolves when the domain is open or its open failed. */
    this.ready = new Promise((resolve) => { this.resolveReady = resolve })
    /** @type {ReturnType<typeof setTimeout> | undefined} the bounded wait. */
    this.deadline = undefined
  }

  /** Resolve {@link ready} and release every composition waiting on it. */
  finishAttach() {
    if (this.settled) return
    this.settled = true
    if (this.deadline !== undefined) clearTimeout(this.deadline)
    this.resolveReady()
    for (const waiter of this.waiters.splice(0)) waiter()
  }

  /**
   * Give the domain {@link STORAGE_GRACE_MS} to open, then stop waiting.
   *
   * A profile without a storage facility never settles the promise, and a preset
   * that keeps waiting would contribute no allow-list at all. The bound treats
   * such a session as having no recorded switches — the documented seed behavior
   * — while an attach that simply is slow still recomposes on arrival.
   */
  armDeadline() {
    this.deadline = setTimeout(() => this.finishAttach(), STORAGE_GRACE_MS)
    this.deadline.unref?.()
  }

  /** Run `callback` now when attach settled, else as soon as it does. */
  whenReady(callback) {
    if (this.settled) callback()
    else this.waiters.push(callback)
  }

  /**
   * Open the durable domain and adopt its records. A missing or failing facility
   * leaves the store memory-only — the switches still work for the life of the
   * process, and the profile config still persists through the editor.
   * @param {any} facility - the `storageDomain` facility.
   * @returns {Promise<void>} resolves after the store is readable either way.
   */
  async attach(facility) {
    try {
      const domain = await facility.open({
        name: DOMAIN_NAME,
        version: DOMAIN_VERSION,
        layout: 'single',
        tables: { [DOMAIN_TABLE]: { valueSchema: { parse: value => value } } },
      })
      this.domain = domain
      for (const [sessionId, record] of domain.table(DOMAIN_TABLE).entries()) {
        // An in-memory record was written by this launch and is newer than what
        // the domain held when it opened, so adopting the durable copy would
        // silently revert the user's last switch change.
        if (this.memory.has(sessionId)) continue
        if (isRecord(record) && isRecord(record.state)) this.memory.set(sessionId, record.state)
      }
      this.ctx.effect(() => () => { void domain.close() }, 'tinychat: session state domain')
      // Re-adopt even when the grace deadline already released the waiters: a
      // domain that opened late still owns the authoritative records, and every
      // composition made meanwhile must be rebuilt from them.
      for (const listener of this.attached.splice(0)) listener()
    } catch (error) {
      this.ctx.logger?.warn?.(`tinychat: session state is memory-only this launch: ${error?.message ?? error}`)
    } finally {
      this.finishAttach()
    }
  }

  /** Run `callback` after the domain adopts its records, even past the deadline. */
  onAttached(callback) {
    this.attached.push(callback)
  }

  /** @returns the stored partial state for one session, or undefined. */
  get(sessionId) {
    return this.memory.get(sessionId)
  }

  /** Store and durably persist one session's partial state. */
  set(sessionId, state) {
    this.memory.set(sessionId, state)
    if (this.domain === undefined) return
    this.domain.table(DOMAIN_TABLE).put(sessionId, { state }).catch((error) => {
      this.ctx.logger?.warn?.(`tinychat: could not persist the switches for ${sessionId}: ${error?.message ?? error}`)
    })
  }
}

/**
 * Start the Host half.
 * @param {import('@deepseek-ai/cordis').Context} ctx - the Host context owning this bundle's row.
 * @param {unknown} rawConfig - the row's config.
 */
export function apply(ctx, rawConfig) {
  let config = normalizeConfig(rawConfig)
  const store = new SessionStateStore(ctx)
  ctx.inject(['storageDomain'], (storageCtx) => { void store.attach(storageCtx.storageDomain) })
  store.armDeadline()

  /** sessionId → { fiber, signature, agent } for every composed tinychat agent. */
  const bindings = new Map()
  /** Agents whose composition is being installed right now (re-entrancy guard). */
  const inside = new WeakSet()
  /** Agents whose mask is being replaced right now (its own `tools/change` guard). */
  const masking = new WeakSet()

  /** @returns the complete state for one session. */
  const stateOf = (session) => mergeState(initialState(config), store.get(String(session?.id)))

  /** @returns the complete state for one session, or undefined while the record is unreadable. */
  const readableStateOf = (session) => (store.settled ? stateOf(session) : undefined)

  /** @returns whether `agent` currently needs tinychat composition. */
  const isTinychat = agent => agent !== undefined && presetOf(agent, ctx.get('agentPresets')) === PRESET_ID

  /**
   * Rebuild every composed agent once the durable record becomes readable.
   *
   * A composition installed while the domain was still opening used the pending
   * signature, so its mask hides everything; this replaces it with the real
   * switches as soon as they are known. The mask is swapped unconditionally
   * because the pending signature deliberately differs from every real one.
   */
  const recomposeAll = () => {
    for (const [sessionId, binding] of [...bindings]) {
      const agent = binding.agent
      if (agent === undefined || inside.has(agent)) continue
      inside.add(agent)
      try {
        binding.signature = signatureOf(stateOf(agent.session))
        swapMask(agent, binding)
      } catch (error) {
        ctx.logger?.warn?.(`tinychat: recompose after storage attach failed: ${error?.message ?? error}`)
      } finally {
        inside.delete(agent)
      }
    }
  }
  store.whenReady(recomposeAll)
  // A domain that opens after the bounded wait still owns the authoritative
  // records, so the composition made on fallback defaults is rebuilt from them.
  store.onAttached(recomposeAll)

  /** A stable fingerprint of everything a composition depends on. */
  function signatureOf(state) {
    return JSON.stringify([state.web, state.files, state.bash, state.env, state.fileOptions, state.envOptions, state.persona])
  }
  /** @returns the resolved workspace path for one session, or undefined. */
  function workspacePath(agent) {
    try {
      const directory = ctx.get('workingDirectory')?.get?.(agent.session)
      if (typeof directory === 'string' && directory !== '') return directory
    } catch {
      // fall through to the recorded header
    }
    const recorded = agent.session?.header?.cwd
    return typeof recorded === 'string' && recorded !== '' ? recorded : undefined
  }

  /**
   * The single workspace-path line, or '' when no switch needs a path base.
   * @param state - the session's switch state.
   * @param agent - the agent whose working directory is read.
   */
  function workspaceLine(state, agent) {
    if (state.files !== true && state.bash !== true) return ''
    const path = workspacePath(agent)
    return path === undefined ? '' : `Workspace root: ${JSON.stringify(path)}.`
  }

  /**
   * Compose one agent: install the prompt contributions and the tool mask.
   *
   * The prompt registrations are installed once per agent for the whole life of
   * its composition — they read the current state on every render — so a switch
   * change never has to re-register them. Only the mask is swapped, and it is
   * swapped SYNCHRONOUSLY: `restrict()` disposers lift a filter immediately,
   * while `fiber.dispose()` is asynchronous. Reinstalling the Fiber on each
   * change would therefore race the old registrations and fail with "prompt
   * section … is already registered", which rolls the whole contribution back
   * and leaves every tool visible — worse than no mask at all.
   */
  function compose(agent) {
    const session = agent?.session
    if (session === undefined) return
    // The per-session record outranks the profile defaults, and the domain that
    // holds it opens asynchronously. Until it is readable the mask must hide
    // everything rather than fall back to the defaults: a stale default would
    // expose tools the user switched off, which is the exact first-turn bug this
    // preset is meant to rule out. `PENDING_SIGNATURE` marks that state so the
    // post-attach recompose always replaces it.
    const pending = !store.settled
    const state = pending ? undefined : stateOf(session)
    const signature = pending ? PENDING_SIGNATURE : signatureOf(state)
    const key = String(session.id)
    const binding = bindings.get(key)
    // An unchanged fingerprint needs no work — unless the composition never
    // finished, in which case there is no mask to keep and it has to be redone.
    if (binding !== undefined && binding.signature === signature && binding.mask !== undefined) return

    if (binding === undefined) install(agent)
    else swapMask(agent, binding)

    const current = bindings.get(key)
    if (current !== undefined) current.signature = signature
  }

  /** Install one agent's prompt registrations and its first mask. */
  function install(agent) {
    const session = agent.session
    const key = String(session.id)
    const record = {
      fiber: undefined,
      mask: undefined,
      scope: undefined,
      signature: PENDING_SIGNATURE,
      // Set while a mask replacement is running: `restrict()` emits
      // `tools/change` synchronously, and a nested replacement must not stack a
      // second restriction on top of the one being installed.
      installing: false,
      agent,
    }
    bindings.set(key, record)
    const fiber = agent.ctx.inject(['tools', 'systemPrompt'], (scope) => {
      try {
        registerPrompt(scope, agent)
        // The callback can resolve AFTER a mask swap already ran (a state change
        // or the storage domain arriving first). Going through the same
        // lift-then-install path is what keeps exactly one restriction alive:
        // installing a second one here would intersect with the newer mask and
        // silently pin the session to the older, narrower allow list.
        replaceMask(scope, agent, record)
      } catch (error) {
        ctx.logger?.error?.(`tinychat: composition failed for ${session.id}: ${error?.stack ?? error}`)
        throw error
      }
    })
    record.fiber = fiber
    // A rejected callback rolls the Fiber back, so the record must not linger and
    // make the next attempt look already-composed (which would skip the mask and
    // leave every tool visible).
    fiber.catch?.((error) => {
      if (bindings.get(key) === record) bindings.delete(key)
      ctx.logger?.error?.(`tinychat: composition did not activate for ${session.id}: ${error?.message ?? error}`)
    })
  }

  /**
   * Replace one agent's mask with the one its current state allows.
   *
   * Both the lift and the new restriction are synchronous, so an assembly that
   * starts right after this call already sees the new allow list. A composition
   * whose Fiber has not resolved yet has no scope to restrict through: its own
   * callback installs the mask on activation, so this returns without doing so.
   *
   * Restrictions intersect, so the old one MUST be lifted first; otherwise
   * switching a tool off and on again would leave it masked forever.
   */
  function swapMask(agent, binding) {
    if (binding.scope === undefined) return
    replaceMask(binding.scope, agent, binding)
  }

  /**
   * Lift whatever mask the record holds and install the one its state allows.
   *
   * This is the ONLY path that installs a restriction, so a binding can never
   * accumulate two intersecting filters. `restrict()` emits `tools/change`
   * synchronously, so the agent is marked while this runs: that listener must not
   * re-enter, and — more subtly — a nested `replaceMask` (reached through the
   * Fiber callback of a composition that resolves late) would otherwise install a
   * second filter and then have its disposer overwritten by the outer call,
   * pinning the session to the narrower allow list for good.
   * @param scope - agent-scoped context owning the registration.
   * @param agent - the agent the state belongs to.
   * @param record - the binding receiving the scope and disposer.
   */
  function replaceMask(scope, agent, record) {
    if (record.installing === true) return
    record.installing = true
    masking.add(agent)
    try {
      record.scope = scope
      try {
        record.mask?.()
      } catch (error) {
        ctx.logger?.warn?.(`tinychat: could not lift the previous mask: ${error?.message ?? error}`)
      }
      record.mask = undefined
      record.mask = installMask(scope, agent, record)
    } finally {
      record.installing = false
      masking.delete(agent)
    }
  }

  /**
   * Install one allow-list for the agent's current state.
   *
   * The name set to filter by is the agent's PRE-restriction view
   * (`view(agent).restrictableNames`), not `definitions(agent)`: the latter is
   * what the mask already admits, so once an empty mask is in place it would read
   * as empty and every later broaden would be filtered down to nothing.
   * @param scope - agent-scoped context owning the registration.
   * @param agent - the agent the state belongs to.
   * @param record - the binding receiving the scope and disposer.
   * @returns the disposer that lifts this mask synchronously.
   */
  function installMask(scope, agent, record) {
    record.scope = scope
    const state = store.settled ? stateOf(agent.session) : undefined
    // `restrict()` rejects the whole filter when it names a tool this agent
    // cannot restrict (one registered by another bundle, or a name this DSH
    // version does not ship), and a rejected filter leaves every tool visible.
    // The list is intersected with the agent's restrictable view first, so a
    // missing tool narrows the mask instead of disabling it. An empty intersection
    // is legal and hides every tool this registry can hide — the preset's default.
    const restrictable = scope.tools.view(agent).restrictableNames
    const allow = state === undefined ? [] : allowedTools(state)
    return scope.tools.restrict({ allow: allow.filter(toolName => restrictable.has(toolName)) })
  }

  /** Register the persona, the environment line, and the runtime-context gating. */
  function registerPrompt(scope, agent) {
    const systemPrompt = scope.systemPrompt
    if (systemPrompt === undefined) return

    // Persona: the only complete section, so the prompt is exactly the selected
    // persona. Empty text is the real choice "无" and renders no prompt at all.
    // While the durable record is still unreadable this yields '' too, so the
    // pending composition contributes nothing rather than a guessed persona.
    systemPrompt.section({
      name: 'deployment:persona-prefix',
      order: systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
      complete: true,
      interpolate: false,
      text: () => {
        const state = readableStateOf(agent.session)
        return state === undefined ? '' : personaText(state.persona, config)
      },
    })

    // Environment line. One compact line per selected sub-option; the text is ''
    // whenever the switch is off, so it costs nothing then even though the
    // registration is required. It must be required: the suppression below drops
    // optional contexts, and a required registration is also restored at request
    // admission after a suppression change.
    systemPrompt.context({
      name: ENVIRONMENT_CONTEXT,
      order: CONTEXT_ORDER_ENVIRONMENT,
      interpolate: false,
      required: true,
      text: () => {
        const state = readableStateOf(agent.session)
        return state === undefined ? '' : environmentText(state)
      },
    })

    // Every optional runtime-context contribution is an environment fact (the
    // `time-context` timestamp snapshot, the harness checkout path, the Web GUI
    // URL). The environment switch is this preset's only owner of such facts, so
    // suppression is unconditional: while it is off nothing appears, and while it
    // is on only the sub-options above appear. Required context — the sandbox and
    // approval policy, subagent identity — remains, as the registry intends.
    systemPrompt.suppressRuntimeContext()

    // Workspace path: a dependency of the files and bash switches, not part of
    // the environment switch. It is registered by SHADOWING the native
    // `working-directory:current` context rather than adding a second line,
    // because both reasons below converge on the same name:
    //
    //  * The host row registers that context globally as REQUIRED, and rewrites
    //    its text AFTER `next()` returns. Filtering it out of the assembly alone
    //    is not enough: the Agent loop re-resolves every registered REQUIRED
    //    context at request admission (`refreshContext`), so the host line comes
    //    back and puts a `<system-reminder>` snapshot in front of the first user
    //    message — the exact first-turn overhead this preset exists to avoid.
    //    A scoped registration of the same name replaces the provider itself, so
    //    the refreshed entry resolves to this preset's text.
    //  * Two registrations for one line would render it twice once the refresh
    //    restores both, so there is deliberately exactly one.
    //
    // The assemble listener below still drops the entry the host listener writes
    // in, leaving the refreshed single line as the only path text.
    systemPrompt.context({
      name: WORKING_DIRECTORY_CONTEXT,
      order: systemPrompt.getContextOrder('WORKING_DIRECTORY'),
      interpolate: false,
      required: true,
      text: () => {
        const state = readableStateOf(agent.session)
        return state === undefined ? '' : workspaceLine(state, agent)
      },
    })
    scope.on('system-prompt/assemble', async (assembly, _context, next) => {
      const presentation = await next()
      // The host listener prepends its own `working-directory:current` after
      // `next()`; the shadowed provider above supplies the line at refresh.
      return {
        ...presentation,
        contexts: presentation.contexts.filter(entry => entry.name !== WORKING_DIRECTORY_CONTEXT),
      }
    }, { prepend: true })
  }

  /** Drop one agent's composition. */
  function release(sessionId) {
    const binding = bindings.get(String(sessionId))
    if (binding === undefined) return
    bindings.delete(String(sessionId))
    // Lift the mask first: the Fiber teardown is asynchronous, and a tool left
    // visible after the preset stops governing the session is the worst state.
    try {
      binding.mask?.()
    } catch (error) {
      ctx.logger?.warn?.(`tinychat: could not lift the mask for ${sessionId}: ${error?.message ?? error}`)
    }
    try {
      binding.fiber?.dispose?.()
    } catch (error) {
      ctx.logger?.warn?.(`tinychat: could not unwind ${sessionId}: ${error?.message ?? error}`)
    }
  }

  /**
   * Reapply one session's composition after its state or the profile changed.
   *
   * The prompt registrations read live state, so an existing composition only
   * needs its mask swapped — which `compose` does synchronously. Only a session
   * that is not composed yet (or is no longer a tinychat one) reinstalls or
   * unwinds the Fiber.
   */
  function recompose(sessionId) {
    const agent = bindings.get(String(sessionId))?.agent ?? ctx.get('agents')?.get?.(String(sessionId))
    if (agent === undefined) return
    if (!isTinychat(agent)) {
      release(sessionId)
      return
    }
    const binding = bindings.get(String(sessionId))
    // A state fingerprint can be unchanged while a profile sub-option changed, so
    // the signature is deliberately not trusted here: the mask is always rebuilt.
    if (binding !== undefined) {
      binding.signature = store.settled ? signatureOf(stateOf(agent.session)) : PENDING_SIGNATURE
      swapMask(agent, binding)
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

  /** Store one state change and recompose the agent that owns the session. */
  function writeState(session, patch) {
    const sessionId = String(session.id)
    store.set(sessionId, mergeState(stateOf(session), patch))
    recompose(sessionId)
  }

  // ── profile-level configuration ───────────────────────────────────────────

  /** Persist profile-level config through the documented config editor. */
  async function saveConfig(patch) {
    const editor = ctx.get('configEditor')
    const entry = ctx.fiber?.entry
    if (editor === undefined || entry === undefined) {
      throw new Error('profile configuration is unavailable in this launch')
    }
    // The settings page sends a partial patch (one switch or one sub-option per
    // change). `current` is the authoritative row config from the editor; the
    // `config` closure could be stale after a config-editor restart. Merge over
    // `current`, and keep the persisted row partial: expanding every sub-object
    // with bundle defaults here would overwrite sub-options the user had set in
    // an earlier visit — exactly the "close settings, reopen, choices differ"
    // bug. DSH composes config layers with a shallow Object.assign, so whatever
    // we write to `fileOptions` / `envOptions` is the whole object the runtime
    // sees; the defaults stay in the bundle patch, not in this override.
    let persisted = undefined
    await editor.edit(entry, (current) => {
      const next = { ...current }
      if (isRecord(patch.defaults)) {
        next.defaults = { ...(isRecord(current.defaults) ? current.defaults : {}), ...patch.defaults }
      }
      if (isRecord(patch.fileOptions)) {
        next.fileOptions = { ...(isRecord(current.fileOptions) ? current.fileOptions : {}), ...patch.fileOptions }
      }
      if (isRecord(patch.envOptions)) {
        next.envOptions = { ...(isRecord(current.envOptions) ? current.envOptions : {}), ...patch.envOptions }
      }
      if (patch.customPersonas !== undefined) next.customPersonas = patch.customPersonas
      if (isRecord(patch.personaOverrides)) {
        // `null` removes an override (revert to the shipped built-in text);
        // a string — including '' — is an explicit prompt of that value.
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
    // The editor resolves the new config on this fiber and restarts ordinary
    // fields; `apply()` will rebuild `config` from the new rawConfig. Sync here
    // too so reads on this instance (including the immediate HTTP read-back in
    // the settings page) see the merged values without waiting for the restart.
    config = normalizeConfig(persisted ?? config)
    for (const sessionId of [...bindings.keys()]) recompose(sessionId)
  }

  // ── agent lifecycle ──────────────────────────────────────────────────────

  ctx.on('agent/created', ({ agent }) => {
    if (isTinychat(agent)) compose(agent)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    if (agent?.session?.id !== undefined) release(String(agent.session.id))
  })
  ctx.on('agent-preset/selected', (sessionId, agentPreset) => {
    if (agentPreset !== PRESET_ID) {
      release(String(sessionId))
      return
    }
    const agent = ctx.get('agents')?.get?.(String(sessionId))
    if (agent !== undefined && isTinychat(agent)) compose(agent)
  })

  // A plugin mounted after this session started registers its tools later. The
  // mask is an allow-list over globals rather than a snapshot, so a new tool is
  // already hidden; this listener only has to recover a composition that never
  // happened (a session resumed against a fresh Host). `compose` skips an
  // unchanged fingerprint, so the common path costs one JSON compare, and the
  // `inside` guard prevents the `tools/change` that `restrict()` itself emits
  // from re-entering.
  //
  // The reachability check goes through `ctx.get()` on purpose: reading
  // `agent.ctx.tools` from a context that does not declare `tools` in `inject`
  // throws "cannot get property", and a throw here would roll back the whole
  // row's fiber.
  ctx.on('tools/change', () => {
    // Tools changed globally; the registry may be mid-rebuild, so an agent whose
    // scope is already unwinding is skipped rather than raced.
    if (ctx.get('tools') === undefined) return
    for (const binding of bindings.values()) {
      const agent = binding.agent
      if (agent?.ctx === undefined || inside.has(agent) || masking.has(agent)) continue
      inside.add(agent)
      try {
        if (signatureOf(stateOf(agent.session)) !== binding.signature) compose(agent)
      } catch (error) {
        ctx.logger?.warn?.(`tinychat: recompose after tools/change failed: ${error?.message ?? error}`)
      } finally {
        inside.delete(agent)
      }
    }
  })

  // Compose agents that were already live when this row loaded (a hot install).
  for (const agent of ctx.get('agents')?.list?.() ?? []) {
    if (isTinychat(agent)) compose(agent)
  }

  // ── HTTP surface for the browser half ────────────────────────────────────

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
            customPersonas: config.customPersonas,
            personaOverrides: config.personaOverrides,
            personas: personaRoster(config),
            // Effective prompt text for each built-in, with overrides applied,
            // so the settings editor can show and edit what actually takes effect.
            builtinTexts: Object.fromEntries(
              BUILTIN_IDS.map(id => [id, personaText(id, config)]),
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

    // Paths live under `/api` so the Connection's trust policy (loopback, listener
    // bind, trusted hosts) applies to them like every other API request.
    webCtx.effect(() => webServer.register({ kind: 'exact', path: '/api/tinychat/state', handler: stateHandler }))
    webCtx.effect(() => webServer.register({ kind: 'exact', path: '/api/tinychat/config', handler: configHandler }))
  })

  // ── teardown ─────────────────────────────────────────────────────────────

  ctx.effect(() => () => {
    for (const binding of bindings.values()) {
      try {
        binding.fiber?.dispose?.()
      } catch {
        // best effort during unload
      }
    }
    bindings.clear()
  }, 'tinychat: agent compositions')
}
