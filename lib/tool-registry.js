import { createRequire } from 'node:module'
import { resolveInstallAnchor } from './dsh-runtime.js'

export const name = 'tinychat-tool-registry'
export const inject = ['tools', 'tinychatPolicy']

function loadNativeToolRegistry(ctx) {
  const anchor = resolveInstallAnchor(ctx)
  if (anchor === undefined) {
    throw new Error('tinychat: cannot locate the running DSH installation (profileContext.installAnchor is unavailable)')
  }
  const pipeline = createRequire(anchor)('@deepseek-ai/dsh-tools/pipeline')
  if (typeof pipeline?.NativeToolRegistry !== 'function') {
    throw new Error('tinychat: this DSH installation does not provide NativeToolRegistry')
  }
  return pipeline.NativeToolRegistry
}

/**
 * Preset-scoped tool root. It filters model declarations and calls by the
 * session policy without copying or modifying the tool registrations, so
 * late registrations and asynchronous per-Agent providers stay visible when
 * their switch allows them.
 */
export function apply(ctx) {
  const NativeToolRegistry = loadNativeToolRegistry(ctx)
  const registry = new NativeToolRegistry('tinychat dynamic tool registry')
  const allowedFor = scope => ctx.tinychatPolicy.allowedToolsFor(scope)

  ctx.tools.setRoot({
    register: tool => registry.register(tool),
    include: source => registry.include(source),
    get(toolName, scope) {
      const allowed = allowedFor(scope)
      if (allowed !== undefined && !allowed.has(toolName)) return undefined
      return registry.get(toolName, scope)
    },
    getAll(scope) {
      const allowed = allowedFor(scope)
      const entries = registry.getAll(scope)
      return allowed === undefined ? entries : entries.filter(tool => allowed.has(tool.name))
    },
  })
}
