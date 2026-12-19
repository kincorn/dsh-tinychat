import { join, resolve as resolvePath } from 'node:path'
import { loadDshPackage } from './dsh-runtime.js'

const INSTRUCTION_FILE = 'AGENTS.md'
let cachedUserGlobalPaths

function homeDirectory() {
  return process.env.USERPROFILE ?? process.env.HOME ?? ''
}

function expandHome(path) {
  if (path === '~') return homeDirectory()
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homeDirectory(), path.slice(2))
  return path
}

function userGlobalPaths() {
  if (cachedUserGlobalPaths !== undefined) return cachedUserGlobalPaths
  const paths = new Set()
  for (const [configured, fallback] of [[process.env.DSH_HOME, '.dsh'], [process.env.DSH_AGENTS_HOME, '.agents']]) {
    try {
      const root = typeof configured === 'string' && configured.trim() !== ''
        ? expandHome(configured.trim())
        : join(homeDirectory(), fallback)
      paths.add(join(resolvePath(root), INSTRUCTION_FILE).toLowerCase())
    } catch {
      // An unresolvable home contributes no hidden path.
    }
  }
  cachedUserGlobalPaths = paths
  return paths
}

function hiddenUserGlobalFs(real, hidden) {
  const marker = 'tinychat:hidden:'
  const isHidden = path => hidden.has(resolvePath(path).toLowerCase())
  const pathOf = (target) => {
    const key = String(target?.targetKey ?? '')
    return key.startsWith(marker) ? key.slice(marker.length) : String(target?.displayPath ?? key)
  }
  return {
    async resolve(path, options) {
      const absolute = resolvePath(String(path))
      if (isHidden(absolute)) return { targetKey: marker + absolute, displayPath: absolute }
      const target = await real.resolve(path, options)
      const realPath = pathOf(target)
      return isHidden(realPath) ? { targetKey: marker + realPath, displayPath: realPath } : target
    },
    async stat(target, signal) {
      return String(target?.targetKey ?? '').startsWith(marker) ? undefined : real.stat(target, signal)
    },
    async streamText(target, signal) {
      if (String(target?.targetKey ?? '').startsWith(marker)) return (async function* none() {})()
      return real.streamText(target, signal)
    },
  }
}

/**
 * Mount native AGENTS.md loading only for sessions allowed by the profile
 * switches. DSH's native plugin cannot close its user-global chain by config,
 * so that chain is gated through an isolated fs view; an empty project
 * candidate list gates the project chain.
 */
export class InstructionMounts {
  constructor(ctx) {
    this.ctx = ctx
    this.native = loadDshPackage(ctx, '@deepseek-ai/dsh-agent-instructions')
    this.desired = new Map()
    this.mounts = new Map()
    this.queues = new Map()
    if (this.native === undefined) {
      ctx.logger?.warn?.('tinychat: native AGENTS.md support is unavailable in this DSH installation')
    }
  }

  sync(agent, switches) {
    const key = String(agent.session?.id)
    if (key === 'undefined') return
    this.desired.set(key, {
      agent,
      userGlobal: switches.userGlobal === true,
      project: switches.project === true,
    })
    this.schedule(key)
  }

  release(sessionId) {
    const key = String(sessionId)
    this.desired.delete(key)
    this.schedule(key)
  }

  schedule(key) {
    const previous = this.queues.get(key) ?? Promise.resolve()
    const next = previous
      .then(() => this.apply(key))
      .catch((error) => {
        this.ctx.logger?.warn?.(`tinychat: AGENTS.md switch change failed for ${key}: ${error?.message ?? error}`)
      })
    this.queues.set(key, next)
    void next.then(() => {
      if (this.queues.get(key) === next) this.queues.delete(key)
    })
  }

  async apply(key) {
    const target = this.desired.get(key)
    const mounted = this.mounts.get(key)
    if (mounted !== undefined
      && (target === undefined
        || (mounted.userGlobal === target.userGlobal && mounted.project === target.project))) return

    if (mounted !== undefined) {
      this.mounts.delete(key)
      try {
        await mounted.fiber?.dispose?.()
      } catch (error) {
        this.ctx.logger?.warn?.(`tinychat: could not unwind AGENTS.md mount for ${key}: ${error?.message ?? error}`)
      }
    }
    if (target === undefined || this.desired.get(key) !== target
      || (!target.userGlobal && !target.project) || this.native === undefined) return

    const native = this.native
    const gateUserGlobal = !target.userGlobal
    const mountConfig = {
      maxBytes: 65536,
      maxSourceBytes: 1048576 + (target.userGlobal ? 1 : 0) + (target.project ? 2 : 0),
      ...target.project ? {} : { instructionFileCandidates: [], localInstructionFileCandidates: [] },
    }
    try {
      const fiber = target.agent.ctx.plugin({
        name: 'tinychat:agents-md',
        apply(wrapper) {
          const fs = wrapper.get('fs')
          if (fs === undefined) return
          const scoped = gateUserGlobal ? wrapper.isolate('fs') : wrapper
          if (gateUserGlobal) scoped.provide('fs', hiddenUserGlobalFs(fs, userGlobalPaths()))
          scoped.plugin(native, mountConfig)
        },
      })
      this.mounts.set(key, { fiber, userGlobal: target.userGlobal, project: target.project })
      fiber.catch?.((error) => {
        this.ctx.logger?.warn?.(`tinychat: AGENTS.md mount did not activate for ${key}: ${error?.message ?? error}`)
      })
    } catch (error) {
      this.ctx.logger?.warn?.(`tinychat: could not mount AGENTS.md loading for ${key}: ${error?.message ?? error}`)
    }
  }

  disposeAll() {
    this.desired.clear()
    for (const [key, mounted] of this.mounts) {
      this.mounts.delete(key)
      try {
        Promise.resolve(mounted.fiber?.dispose?.()).catch(() => {})
      } catch {
        // Best effort during Host unload.
      }
    }
    this.queues.clear()
  }
}
