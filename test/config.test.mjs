/**
 * Pure policy checks for the session switches. These complement the browser
 * tests by pinning the shipped default, the computer-use allow-list, and the
 * migration rules for records written before v1.3.1.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  allowedTools, initialState, normalizeConfig, sessionState, signatureOf,
} from '../lib/config.js'

test('the computer-use switch is off in the shipped defaults', () => {
  const config = normalizeConfig({})
  assert.equal(config.defaults.cua, false)
  assert.equal(initialState(config).cua, false)
  assert.deepEqual(allowedTools(initialState(config)), [])
  assert.equal(normalizeConfig({ defaults: { cua: 'yes' } }).defaults.cua, false)
  assert.equal(normalizeConfig({ defaults: { cua: true } }).defaults.cua, true)
})

test('enabling computer use exposes both supported CUA tool forms', () => {
  const config = normalizeConfig({ defaults: { cua: true, persona: 'none' } })
  assert.deepEqual(allowedTools(initialState(config)).sort(), ['cua', 'cua_run_code'])
})

test('a new session snapshots its defaults and later profile edits do not rewrite it', () => {
  const enabled = normalizeConfig({ defaults: { cua: true, persona: 'none' } })
  const fresh = sessionState(enabled, undefined)
  assert.equal(fresh.cua, true)

  const disabled = normalizeConfig({ defaults: { cua: false, persona: 'none' } })
  assert.equal(sessionState(disabled, fresh).cua, true)
  assert.notEqual(signatureOf(fresh), signatureOf(sessionState(disabled, undefined)))
})

test('pre-v1.3.1 session records stay off after a fresh install enables the new default', () => {
  const enabled = normalizeConfig({ defaults: { cua: true, persona: 'none' } })
  const legacy = {
    web: false,
    files: false,
    bash: false,
    env: false,
    persona: 'none',
    fileOptions: { readImage: false, list: false, write: false, edit: false },
    envOptions: { date: true, weekday: false, location: false, device: false },
  }
  assert.equal(sessionState(enabled, legacy).cua, false)
  assert.equal(sessionState(enabled, { ...legacy, cua: true }).cua, true)
  assert.equal(sessionState(enabled, { ...legacy, cua: false }).cua, false)
})
