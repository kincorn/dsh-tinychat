/**
 * Locale architecture contract. The per-language JSON packs are the single
 * source of UI copy and Agent preset card text; this suite checks their shape
 * and parity, the Host/Client pack plumbing, and the live preset metadata.
 *
 * Runs in `npm test` (no browser, no DSH host needed).
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { loadLocalePacks, presetTextFor, isValidLocaleId, readPreferredLocale } from '../lib/i18n.js'
import { hasEnabledPresetDeclaration, tinychatPresetDefinition, tinychatPresetPlugins } from '../lib/preset.js'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const LOCALE_DIR = join(ROOT, 'locale')
const SOURCE = readFileSync(join(ROOT, 'lib', 'client.js'), 'utf8')
const PACKS = loadLocalePacks(LOCALE_DIR)
const packOf = id => PACKS.find(pack => pack.id === id)
const flush = () => new Promise(resolve => setTimeout(resolve, 0))
const reactStub = () => ({
  createElement: () => ({}),
  useState: () => [null, () => {}],
  useEffect: () => {},
  useRef: () => ({ current: 0 }),
  useCallback: (fn) => fn,
})

function loadClient() {
  let definition
  const window = { __ModuleLoader__: { load: (def) => { definition = def } } }
  const React = {
    createElement: () => ({}),
    useState: () => [null, () => {}],
    useEffect: () => {},
    useRef: () => ({ current: 0 }),
    useCallback: (fn) => fn,
  }
  runInNewContext(SOURCE, { window, require: () => React, console, fetch: () => { throw new Error('not configured') } })
  assert.ok(definition, 'client must register a module definition')
  return definition
}

function makeClientContext(active) {
  const captured = {
    locale: active,
    dictionaries: [],
    languages: [],
    effects: [],
    listeners: new Map(),
    registrations: [],
    disposedDictionaries: 0,
    disposedLanguages: 0,
  }
  const ctx = {
    effect(fn, label) {
      captured.effects.push(label)
      const cleanup = fn()
      captured.cleanups ??= []
      captured.cleanups.push(cleanup)
      return () => {}
    },
    on(name, listener) {
      captured.listeners.set(name, listener)
      return () => {}
    },
    locale: {
      getLocale: () => ({ active: captured.locale, locales: [{ id: 'zh' }, { id: 'en' }, { id: 'ja' }] }),
      register(ns, localeOrDicts, dict) {
        const entries = typeof localeOrDicts === 'string'
          ? [[localeOrDicts, dict]]
          : Object.entries(localeOrDicts)
        for (const [id, entriesOfLocale] of entries) {
          captured.dictionaries.push({ ns, id, dict: entriesOfLocale })
        }
        return () => { captured.disposedDictionaries += 1 }
      },
      addLanguage(definition) {
        captured.languages.push(definition)
        return () => { captured.disposedLanguages += 1 }
      },
      bind(ns) {
        return (key) => `${ns}:${key}`
      },
    },
    slots: {
      inject(_key, callback) { callback(); return () => {} },
      register(options) {
        captured.registrations.push(options)
        return () => {}
      },
    },
  }
  return { ctx, captured }
}

const definition = loadClient()

test('locale packs are complete, translated, and key-aligned', () => {
  const files = readdirSync(LOCALE_DIR).filter(name => name.endsWith('.json')).sort()
  assert.deepEqual(files, PACKS.map(pack => `${pack.id}.json`).sort(), 'every locale file must load as one pack')
  assert.ok(packOf('en') && packOf('zh'), 'baseline en and zh packs must exist')
  const baseline = Object.keys(packOf('en').ui).sort()
  assert.ok(baseline.length >= 80, 'UI dictionary should cover all visible copy')
  for (const pack of PACKS) {
    assert.ok(isValidLocaleId(pack.id), `${pack.id} is not a valid locale id`)
    assert.ok(pack.label.trim() !== '', `${pack.id} language label is empty`)
    if (pack.id !== 'en') assert.ok(pack.fallback, `${pack.id} needs a fallback language`)
    assert.ok(pack.preset.name?.trim(), `${pack.id} preset name is empty`)
    assert.ok(pack.preset.description?.trim(), `${pack.id} preset description is empty`)
    assert.deepEqual(Object.keys(pack.ui).sort(), baseline, `${pack.id} UI key set differs from en`)
    for (const [key, value] of Object.entries(pack.ui)) {
      assert.ok(value.trim() !== '', `${pack.id} UI key ${key} is empty`)
    }
    const raw = JSON.parse(readFileSync(join(LOCALE_DIR, `${pack.id}.json`), 'utf8'))
    assert.ok(raw.meta?.title?.trim(), `${pack.id} meta.title is required by DSH`)
    assert.ok(raw.meta?.description?.trim(), `${pack.id} meta.description is required by DSH`)
    assert.ok(existsSync(join(ROOT, raw.meta.detail)), `${pack.id} detail document is missing`)
    assert.ok(raw.language?.label?.trim(), `${pack.id} must declare language.label for language packs`)
  }
})

test('client no longer embeds dictionaries and fetches the hosted packs', () => {
  assert.doesNotMatch(SOURCE, /'switch\.web\.label'/, 'UI copy must live in locale files, not client.js')
  assert.match(SOURCE, /\/api\/tinychat\/locales/)
  assert.match(SOURCE, /\/api\/tinychat\/locale/)
})

test('client registers every hosted pack as its own language dictionary', async () => {
  assert.equal(Array.from(definition.factory(reactStub).inject).join(','), 'slots,locale')
  const external = [
    // The chain is listed child-first to prove definitions are added after their fallback.
    { id: 'zh-x-test', label: 'Test Z', fallback: 'en', ui: { 'tip.separator': '!' } },
    { id: 'zh', label: '中文', fallback: 'en', ui: packOf('zh').ui },
    { id: 'en', label: 'English', ui: packOf('en').ui },
    { id: 'zh-x-child', label: 'Test C', fallback: 'zh-x-test', ui: { 'tip.separator': '?' } },
  ]
  const calls = []
  const fetch = async (path, options = {}) => {
    calls.push({ path, method: options.method ?? 'GET', body: options.body })
    if (path === '/api/tinychat/locales') {
      return { ok: true, json: async () => ({ locales: external }) }
    }
    return { ok: true, json: async () => ({ ok: true }) }
  }
  // The factory closes over its VM's `fetch`; rebuild the module in a context
  // that carries the recording fetch stub.
  let live
  runInNewContext(SOURCE, {
    window: { __ModuleLoader__: { load: (def) => { live = def } } },
    require: reactStub,
    console: { warn: () => {}, error: () => {} },
    fetch,
  })
  const { ctx, captured } = makeClientContext('zh')
  live.factory(reactStub).apply(ctx)
  await flush()
  await flush()

  // External definitions are added only after their fallback exists.
  assert.deepEqual(captured.languages.map(language => language.id), ['zh-x-test', 'zh-x-child'])
  assert.deepEqual({ ...captured.languages[1] }, { id: 'zh-x-child', label: 'Test C', fallback: 'zh-x-test' })
  // Built-in ids are not re-added, but all dictionaries are registered.
  assert.deepEqual(captured.dictionaries.map(entry => entry.id), ['zh-x-test', 'zh', 'en', 'zh-x-child'])
  for (const entry of captured.dictionaries) {
    assert.equal(entry.ns, 'tinychat')
    assert.equal(entry.dict, external.find(pack => pack.id === entry.id).ui)
  }
  assert.ok(captured.effects.includes('tinychat: dictionaries'))
  assert.ok(captured.registrations.length >= 2)
  for (const entry of captured.registrations) {
    assert.equal(entry.locale, 'tinychat', `slot ${entry.name} must declare the locale namespace`)
  }
  const section = captured.registrations.find(entry => entry.name === 'settings.section')
  assert.equal(section.label(), 'tinychat:section.label')

  // The active locale is reported on load, and again when it changes.
  assert.ok(calls.some(call => call.path === '/api/tinychat/locale' && call.method === 'POST'
    && JSON.parse(call.body).locale === 'zh'))
  captured.listeners.get('locale/change')({ active: 'en' })
  await flush()
  assert.ok(calls.some(call => call.path === '/api/tinychat/locale' && call.method === 'POST'
    && JSON.parse(call.body).locale === 'en'))

  // Disposing the effect releases both language definitions and dictionaries.
  for (const cleanup of captured.cleanups) cleanup?.()
  assert.equal(captured.disposedLanguages, 2)
  assert.equal(captured.disposedDictionaries, 4)
})

test('preset text resolves through the pack fallback chain', () => {
  assert.equal(presetTextFor(PACKS, 'zh').name, '微聊模式')
  assert.equal(presetTextFor(PACKS, 'en').name, 'Tinychat')
  assert.equal(presetTextFor(PACKS, 'zh').description, packOf('zh').preset.description)
  assert.equal(presetTextFor(PACKS, 'en').description, packOf('en').preset.description)
  assert.deepEqual(presetTextFor(PACKS, 'fr'), presetTextFor(PACKS, 'en'), 'missing locales fall back to English')
  const synthetic = [
    { id: 'en', label: 'English', preset: { name: 'E', description: 'ED' }, ui: {} },
    { id: 'xx', label: 'X', fallback: 'en', preset: { name: 'X' }, ui: {} },
  ]
  assert.deepEqual(presetTextFor(synthetic, 'xx'), { name: 'X', description: 'ED' })
  assert.equal(isValidLocaleId('zh'), true)
  assert.equal(isValidLocaleId('zh-Hans'), true)
  assert.equal(isValidLocaleId('../zh'), false)
  assert.equal(isValidLocaleId(''), false)
})

test('the preset definition reads live locale text without re-registering', () => {
  let locale = 'zh'
  const preset = tinychatPresetDefinition({ currentLocale: () => locale, currentPacks: () => PACKS })
  assert.equal(preset.id, 'tinychat')
  assert.equal(preset.order, 10)
  assert.equal(preset.name, packOf('zh').preset.name)
  assert.equal(preset.description, packOf('zh').preset.description)
  locale = 'en'
  assert.equal(preset.name, packOf('en').preset.name)
  assert.equal(preset.description, packOf('en').preset.description)
  locale = 'unknown-locale'
  assert.equal(preset.name, packOf('en').preset.name)

  const plugins = tinychatPresetPlugins('linux')
  assert.deepEqual(plugins.map(plugin => plugin.id), [
    'persona', 'tinychat-tool-registry', 'tool-web', 'tool-fs', 'tool-fs-search', 'tool-bash', 'tool-pwsh',
  ])
  assert.equal(plugins.find(plugin => plugin.id === 'tool-bash').disabled, false)
  assert.equal(plugins.find(plugin => plugin.id === 'tool-pwsh').disabled, true)
  const windows = tinychatPresetPlugins('win32')
  assert.equal(windows.find(plugin => plugin.id === 'tool-bash').disabled, true)
  assert.equal(windows.find(plugin => plugin.id === 'tool-pwsh').disabled, false)
})

test('the legacy preset guard recognizes only enabled tinychat declarations', () => {
  const loaderCtx = (entries) => ({
    get(name) {
      assert.equal(name, 'loader')
      return { entries: () => entries.values() }
    },
  })
  const legacyRow = { options: { name: '@deepseek-ai/dsh-agent-preset', config: { id: 'tinychat' } }, disabled: false }
  assert.equal(hasEnabledPresetDeclaration(loaderCtx([legacyRow])), true)
  assert.equal(hasEnabledPresetDeclaration(loaderCtx([{ ...legacyRow, disabled: true }])), false)
  assert.equal(hasEnabledPresetDeclaration(loaderCtx([
    { options: { name: '@deepseek-ai/dsh-agent-preset', config: { id: 'other' } }, disabled: false },
  ])), false)
  assert.equal(hasEnabledPresetDeclaration({ get: () => undefined }), false)
})

test('the Host reads a stored DSH locale preference', () => {
  const ctx = {
    get: (name) => name === 'settings'
      ? { describe: () => [{ ns: 'locale', value: { preference: 'en' } }] }
      : undefined,
  }
  assert.equal(readPreferredLocale(ctx), 'en')
  assert.equal(readPreferredLocale({ get: () => ({ describe: () => [{ ns: 'locale', value: {} }] }) }), undefined)
  assert.equal(readPreferredLocale({ get: () => ({ describe: () => { throw new Error('not ready') } }) }), undefined)
})
