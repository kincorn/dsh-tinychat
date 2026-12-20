// The tinychat Agent preset. Its child plugin list lives here and the
// definition is registered by the Host row, so the card/picker copy can be
// read from the locale packs on every roster request. The previous YAML
// `preset-tinychat` row carried static (Chinese-only) strings.

import { PRESET_ID } from './config.js'
import { presetTextFor } from './i18n.js'

/**
 * Child plugin rows of the preset, mirroring the former `preset-tinychat`
 * YAML block. Platform-specific shells keep their `disabled` flags so the
 * read-only configuration viewer still shows both rows.
 * @param {NodeJS.Platform} platform current platform.
 */
export function tinychatPresetPlugins(platform = process.platform) {
  return [
    {
      // Shadowed per Agent with the selected persona.
      id: 'persona',
      name: '@deepseek-ai/dsh-persona',
      config: { prefix: '', complete: true, includeRuntimeContext: true },
    },
    {
      // Filters declarations and calls, including Agent-scoped tools. AGENTS.md
      // loading is mounted by the Host row from the profile-level settings.
      id: 'tinychat-tool-registry',
      name: 'dsh-tinychat/tool-registry',
    },
    {
      id: 'tool-web',
      name: '@deepseek-ai/dsh-tool-web',
      config: { fetch: true, searchTimeoutMs: 60000 },
    },
    {
      id: 'tool-fs',
      name: '@deepseek-ai/dsh-tool-fs',
      config: { read: true, readImage: true, write: true, edit: true, applyPatch: false },
    },
    {
      id: 'tool-fs-search',
      name: '@deepseek-ai/dsh-tool-fs-search',
      config: { sampleOverCapGlobResults: false },
    },
    {
      id: 'tool-bash',
      name: '@deepseek-ai/dsh-tool-bash',
      disabled: platform === 'win32',
    },
    {
      id: 'tool-pwsh',
      name: '@deepseek-ai/dsh-tool-pwsh',
      disabled: platform !== 'win32',
    },
  ]
}

/**
 * A preset definition whose display copy follows the active language. The
 * registry reads `name`/`description` whenever it lists or reads a preset, so
 * the getters keep those reads live without re-registering the composition.
 * @param {{ currentLocale: () => string | undefined, currentPacks: () => Array<object> }} source
 *   live locale id and locale pack list, read on every `name`/`description` access.
 */
export function tinychatPresetDefinition({ currentLocale, currentPacks }) {
  return {
    id: PRESET_ID,
    get name() {
      return presetTextFor(currentPacks(), currentLocale()).name
    },
    get description() {
      return presetTextFor(currentPacks(), currentLocale()).description
    },
    order: 10,
    plugins: tinychatPresetPlugins(),
  }
}

/**
 * Best-effort migration guard: older profiles that copied the bundle patch by
 * hand still carry an enabled `@deepseek-ai/dsh-agent-preset` row for tinychat.
 * The registry rejects duplicate ids, so let that row keep ownership and only
 * warn; fresh bundle installs never see one.
 * @param {any} ctx Host plugin context.
 * @param {string} presetId preset identity to look for.
 */
export function hasEnabledPresetDeclaration(ctx, presetId = PRESET_ID) {
  try {
    const loader = ctx?.get?.('loader')
    if (typeof loader?.entries !== 'function') return false
    for (const entry of loader.entries()) {
      const options = entry?.options
      if (options?.name !== '@deepseek-ai/dsh-agent-preset' || options?.config?.id !== presetId) continue
      if (entry.disabled === true) continue
      return true
    }
  } catch {
    // Loader introspection is best-effort; never block registration on it.
  }
  return false
}
