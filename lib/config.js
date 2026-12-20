import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PERSONAS_PATH = join(HERE, '..', 'presets', 'personas.json')

export const PRESET_ID = 'tinychat'
export const PENDING_SIGNATURE = 'pending-storage'
export const SWITCHES = ['web', 'files', 'bash', 'env', 'cua']
export const FILE_OPTIONS = ['readImage', 'list', 'write', 'edit']
export const ENV_OPTIONS = ['date', 'weekday', 'location', 'device']
export const BUILTIN_ROSTER = [
  { id: 'none', name: '无', builtin: true },
  { id: 'assistant', name: '助理', builtin: true },
  { id: 'architect', name: '架构师', builtin: true },
  { id: 'programmer', name: '程序员', builtin: true },
]
export const DELETABLE_BUILTIN_IDS = ['assistant', 'architect', 'programmer']

const BUILTIN_IDS = BUILTIN_ROSTER.map(persona => persona.id)
const BUILTIN_PERSONAS = loadPersonas()
const TOOLS_FOR_SWITCH = {
  web: ['web_search', 'web_fetch'],
  files: ['read'],
  bash: [process.platform === 'win32' ? 'pwsh' : 'bash'],
  // DSH registers the program form on non-PTC presets and the raw form when
  // configured with this preset; expose whichever form the installation has.
  cua: ['cua_run_code', 'cua'],
}
const TOOLS_FOR_FILE_OPTION = {
  readImage: ['read_image'],
  list: ['glob'],
  write: ['write'],
  edit: ['edit'],
}

function loadPersonas() {
  try {
    return JSON.parse(readFileSync(PERSONAS_PATH, 'utf8'))
  } catch {
    return { none: '', assistant: '', architect: '', programmer: '' }
  }
}

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function pickBooleans(raw, keys) {
  const source = isRecord(raw) ? raw : {}
  return Object.fromEntries(keys.map(key => [key, source[key] === true]))
}

function normalizeOverrides(raw) {
  const source = isRecord(raw) ? raw : {}
  return Object.fromEntries(BUILTIN_IDS.filter(id => typeof source[id] === 'string').map(id => [id, source[id]]))
}

export function normalizeDeleted(raw) {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter(id => typeof id === 'string' && DELETABLE_BUILTIN_IDS.includes(id)))]
}

function normalizeAgents(raw) {
  const source = isRecord(raw) ? raw : {}
  return { userGlobal: source.userGlobal === true, project: source.project === true }
}

export function normalizeConfig(raw) {
  const config = isRecord(raw) ? raw : {}
  const defaults = isRecord(config.defaults) ? config.defaults : {}
  const envOptions = isRecord(config.envOptions) ? config.envOptions : {}
  return {
    defaults: {
      web: defaults.web === true,
      files: defaults.files === true,
      bash: defaults.bash === true,
      env: defaults.env === true,
      cua: defaults.cua === true,
      persona: typeof defaults.persona === 'string' && defaults.persona !== '' ? defaults.persona : 'assistant',
    },
    fileOptions: pickBooleans(config.fileOptions, FILE_OPTIONS),
    envOptions: {
      date: envOptions.date !== false,
      weekday: envOptions.weekday === true,
      location: envOptions.location === true,
      device: envOptions.device === true,
    },
    agents: normalizeAgents(config.agents),
    customPersonas: Array.isArray(config.customPersonas)
      ? config.customPersonas.filter(isCustomPersona).map(({ id, name, text }) => ({ id, name, text }))
      : [],
    personaOverrides: normalizeOverrides(config.personaOverrides),
    deletedPersonas: normalizeDeleted(config.deletedPersonas),
  }
}

function isCustomPersona(entry) {
  return isRecord(entry)
    && typeof entry.id === 'string' && entry.id !== ''
    && typeof entry.name === 'string'
    && typeof entry.text === 'string'
}

export function initialState(config) {
  return { ...config.defaults, fileOptions: { ...config.fileOptions }, envOptions: { ...config.envOptions } }
}

/**
 * Seed a session from profile defaults, then overlay its durable state.
 * Records written before the computer-use switch existed never opted in:
 * keep them off instead of letting them inherit a new profile default.
 */
export function sessionState(config, stored) {
  const base = initialState(config)
  if (isRecord(stored) && typeof stored.cua !== 'boolean') base.cua = false
  return mergeState(base, stored)
}

export function mergeState(base, patch) {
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

export function signatureOf(state) {
  return JSON.stringify([
    state.web, state.files, state.bash, state.env, state.cua,
    state.fileOptions, state.envOptions, state.persona,
  ])
}

export function personaText(id, config) {
  if (typeof id !== 'string' || id === '' || id === 'none') return ''
  if (config.deletedPersonas.includes(id)) return ''
  if (typeof config.personaOverrides[id] === 'string') return config.personaOverrides[id]
  if (Object.hasOwn(BUILTIN_PERSONAS, id)) return BUILTIN_PERSONAS[id] ?? ''
  return config.customPersonas.find(persona => persona.id === id)?.text ?? ''
}

export function personaRoster(config) {
  return [
    ...BUILTIN_ROSTER.filter(persona => !config.deletedPersonas.includes(persona.id)),
    ...config.customPersonas.map(persona => ({ id: persona.id, name: persona.name, builtin: false })),
  ]
}

export function effectivePersona(id, config) {
  if (typeof id !== 'string' || id === '') return 'none'
  return config.deletedPersonas.includes(id) ? 'none' : id
}

export function allowedTools(state) {
  const allow = []
  for (const key of ['web', 'bash', 'cua']) {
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

export function environmentText(state, {
  now = new Date(),
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  if (state.env !== true) return ''
  const lines = []
  const weekday = () => new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(now)
  if (state.envOptions.date === true) {
    const date = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(now)
    lines.push(state.envOptions.weekday === true
      ? `Current date: ${date} (${weekday()}) ${timeZone}`
      : `Current date: ${date} ${timeZone}`)
  } else if (state.envOptions.weekday === true) {
    lines.push(`Current weekday: ${weekday()} ${timeZone}`)
  }
  if (state.envOptions.location === true) {
    lines.push('Location: not known to the harness; ask the user when the answer depends on it.')
  }
  if (state.envOptions.device === true) lines.push(`Device: ${platform} ${arch}`)
  return lines.join('\n')
}
