// Locale packs: one JSON file per language under `locale/`. Each file carries
// the DSH plugin metadata (`meta`), the tinychat preset card copy (`preset`),
// and the browser UI dictionary (`ui`). Adding a language means adding one
// translated file; no code changes are needed on either half of the plugin.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Locale consulted when the active language has no pack (DSH's own fallback). */
export const FALLBACK_LOCALE = 'en'

/** BCP 47-shaped ids accepted for locale file names and client reports. */
export const LOCALE_ID_PATTERN = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/

export const isValidLocaleId = value => typeof value === 'string'
  && value.length <= 64
  && LOCALE_ID_PATTERN.test(value)

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const nonEmpty = value => (typeof value === 'string' && value.trim() !== '' ? value : undefined)

function stringDictionary(raw) {
  if (!isRecord(raw)) return undefined
  return Object.fromEntries(Object.entries(raw).filter(([, value]) => typeof value === 'string'))
}

/**
 * Load every language pack in `directory`, sorted by id. A malformed file is
 * skipped so one bad translation cannot take the remaining languages down;
 * the package tests check the shipped files strictly.
 * @param {string} directory absolute path to the locale directory.
 * @returns {{ id: string, label: string, fallback: string | undefined, preset: { name?: string, description?: string }, ui: Record<string, string> }[]}
 */
export function loadLocalePacks(directory) {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return []
  }
  const packs = []
  const seen = new Set()
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const id = entry.name.slice(0, -'.json'.length)
    if (!isValidLocaleId(id) || seen.has(id.toLowerCase())) continue
    let parsed
    try {
      parsed = JSON.parse(readFileSync(join(directory, entry.name), 'utf8'))
    } catch {
      continue
    }
    if (!isRecord(parsed)) continue
    const language = isRecord(parsed.language) ? parsed.language : {}
    const meta = isRecord(parsed.meta) ? parsed.meta : {}
    const preset = isRecord(parsed.preset) ? parsed.preset : {}
    const isEnglish = id.toLowerCase() === FALLBACK_LOCALE
    const declaredFallback = nonEmpty(language.fallback)
    const fallback = isEnglish
      ? undefined
      : isValidLocaleId(declaredFallback) && declaredFallback.toLowerCase() !== id.toLowerCase()
        ? declaredFallback
        : FALLBACK_LOCALE
    seen.add(id.toLowerCase())
    packs.push({
      id,
      label: nonEmpty(language.label) ?? nonEmpty(meta.title) ?? id,
      ...(fallback === undefined ? {} : { fallback }),
      preset: {
        ...(nonEmpty(preset.name) === undefined ? {} : { name: nonEmpty(preset.name) }),
        ...(nonEmpty(preset.description) === undefined ? {} : { description: nonEmpty(preset.description) }),
      },
      ui: stringDictionary(parsed.ui) ?? {},
    })
  }
  return packs
}

/**
 * Follow a pack's declared fallbacks, then end at English. Matching is
 * case-insensitive and falls back to the primary language subtag.
 * @param {ReturnType<typeof loadLocalePacks>} packs available packs.
 * @param {string | undefined} locale active locale id.
 */
export function localeChain(packs, locale) {
  const byId = new Map(packs.map(pack => [pack.id.toLowerCase(), pack]))
  const wanted = typeof locale === 'string' ? locale.toLowerCase() : ''
  let current = byId.get(wanted) ?? byId.get(wanted.split('-')[0])
  const chain = []
  const seen = new Set()
  while (current !== undefined && !seen.has(current.id.toLowerCase())) {
    seen.add(current.id.toLowerCase())
    chain.push(current)
    current = current.fallback === undefined ? undefined : byId.get(current.fallback.toLowerCase())
  }
  return chain
}

/**
 * Localized name and description for the tinychat preset card/picker.
 * Name and description fall back independently so one missing translation
 * does not hide the other.
 * @param {ReturnType<typeof loadLocalePacks>} packs available packs.
 * @param {string | undefined} locale active locale id.
 * @returns {{ name: string, description: string }}
 */
export function presetTextFor(packs, locale) {
  const ordered = [
    ...localeChain(packs, locale),
    ...packs.filter(pack => pack.id.toLowerCase() === FALLBACK_LOCALE),
    ...packs,
  ]
  const name = ordered.find(pack => pack.preset.name !== undefined)?.preset.name
  const description = ordered.find(pack => pack.preset.description !== undefined)?.preset.description
  return { name: name ?? 'tinychat', description: description ?? '' }
}

/**
 * Read DSH's persisted language preference from the Host settings service.
 * Absence is normal: a browser without a stored choice uses its own language.
 * @param {any} ctx Host plugin context.
 * @returns {string | undefined}
 */
export function readPreferredLocale(ctx) {
  try {
    const settings = ctx?.get?.('settings')
    if (typeof settings?.describe !== 'function') return undefined
    const descriptors = settings.describe()
    if (!Array.isArray(descriptors)) return undefined
    const preference = descriptors.find(item => item?.ns === 'locale')?.value?.preference
    return isValidLocaleId(preference) ? preference : undefined
  } catch {
    return undefined
  }
}
