import { isRecord } from './config.js'

export const STORAGE_GRACE_MS = 2000
const DOMAIN = { name: 'tinychat', version: 1, table: 'states' }

/**
 * Per-session toolbar state, persisted in the profile storage domain when
 * available. The domain opens asynchronously; until it settles, callers treat
 * the session as having no allowed tools rather than falling back to defaults.
 */
export class SessionStateStore {
  constructor(ctx) {
    this.ctx = ctx
    this.memory = new Map()
    this.domain = undefined
    this.settled = false
    this.readyCallbacks = []
    this.attachedCallbacks = []
    this.deadline = undefined
  }

  finishAttach() {
    if (this.settled) return
    this.settled = true
    if (this.deadline !== undefined) clearTimeout(this.deadline)
    for (const callback of this.readyCallbacks.splice(0)) callback()
  }

  armDeadline() {
    this.deadline = setTimeout(() => this.finishAttach(), STORAGE_GRACE_MS)
    this.deadline.unref?.()
  }

  whenReady(callback) {
    if (this.settled) callback()
    else this.readyCallbacks.push(callback)
  }

  onAttached(callback) {
    this.attachedCallbacks.push(callback)
  }

  async attach(facility) {
    try {
      const domain = await facility.open({
        name: DOMAIN.name,
        version: DOMAIN.version,
        layout: 'single',
        tables: { [DOMAIN.table]: { valueSchema: { parse: value => value } } },
      })
      this.domain = domain
      for (const [sessionId, record] of domain.table(DOMAIN.table).entries()) {
        if (!this.memory.has(sessionId) && isRecord(record) && isRecord(record.state)) {
          this.memory.set(sessionId, record.state)
        }
      }
      this.ctx.effect(() => () => { void domain.close() }, 'tinychat: session state domain')
      for (const callback of this.attachedCallbacks.splice(0)) callback()
    } catch (error) {
      this.ctx.logger?.warn?.(`tinychat: session state is memory-only this launch: ${error?.message ?? error}`)
    } finally {
      this.finishAttach()
    }
  }

  get(sessionId) {
    return this.memory.get(sessionId)
  }

  set(sessionId, state) {
    this.memory.set(sessionId, state)
    if (this.domain === undefined) return
    this.domain.table(DOMAIN.table).put(sessionId, { state }).catch((error) => {
      this.ctx.logger?.warn?.(`tinychat: could not persist switches for ${sessionId}: ${error?.message ?? error}`)
    })
  }
}
