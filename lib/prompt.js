import { effectivePersona, environmentText, personaText } from './config.js'

const WORKING_DIRECTORY_CONTEXT = 'working-directory:current'
const ENVIRONMENT_CONTEXT = 'tinychat:environment'
const ENVIRONMENT_ORDER = 105

/**
 * Whether the model of this Session can switch execution hosts. DSH 0.3
 * exposes `toolExecHosts.allowHostSwitch`; DSH 0.4 replaces it with
 * `execHostPolicy.canSwitchHosts(session)`. Prefer the newer policy when
 * present and fall back to the legacy service on 0.3.
 */
function canSwitchHosts(ctx, session) {
  try {
    const policy = ctx.get('execHostPolicy')
    if (typeof policy?.canSwitchHosts === 'function') {
      const result = policy.canSwitchHosts(session)
      if (typeof result === 'boolean') return result
    }
  } catch {
    // Fall through to the legacy service below.
  }
  try {
    const legacy = ctx.get('toolExecHosts')
    if (typeof legacy?.allowHostSwitch === 'boolean') return legacy.allowHostSwitch
  } catch {
    // An unavailable policy leaves host switching unrestricted.
  }
  return true
}

export function resolveWorkspacePath(ctx, agent) {
  try {
    const workingDirectory = ctx.get('workingDirectory')
    let directory = workingDirectory?.get?.(agent.session)
    // When the model cannot switch machines, a selected execution host is the
    // Agent's only machine and its directory replaces the Session's local one.
    if (!canSwitchHosts(ctx, agent.session)) {
      directory = workingDirectory?.host?.(agent.session)?.cwd ?? directory
    }
    if (typeof directory === 'string' && directory !== '') return directory
  } catch {
    // Fall back to the session header.
  }
  const recorded = agent.session?.header?.cwd
  return typeof recorded === 'string' && recorded !== '' ? recorded : undefined
}

function workspaceLine(ctx, agent, state) {
  if (state.files !== true && state.bash !== true) return ''
  const path = resolveWorkspacePath(ctx, agent)
  return path === undefined ? '' : `Workspace root: ${JSON.stringify(path)}.`
}

/**
 * Install one Agent's prompt contributions. The persona is the complete prompt;
 * runtime context is limited to the workspace line (only for files/bash) and the
 * selected environment lines. The Host's working-directory context is shadowed
 * so request-admission refresh cannot restore its own line.
 */
export function registerAgentPrompt(scope, agent, { ctx, readableStateOf, getConfig }) {
  const systemPrompt = scope.systemPrompt
  if (systemPrompt === undefined) return

  systemPrompt.section({
    name: 'deployment:persona-prefix',
    order: systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
    complete: true,
    interpolate: false,
    text: () => {
      const state = readableStateOf(agent.session)
      if (state === undefined) return ''
      const config = getConfig()
      return personaText(effectivePersona(state.persona, config), config)
    },
  })

  systemPrompt.context({
    name: ENVIRONMENT_CONTEXT,
    order: ENVIRONMENT_ORDER,
    interpolate: false,
    required: true,
    text: () => {
      const state = readableStateOf(agent.session)
      return state === undefined ? '' : environmentText(state)
    },
  })

  // Optional runtime facts (time, harness paths, GUI URL) are never wanted
  // outside the controlled environment line above.
  systemPrompt.suppressRuntimeContext()

  systemPrompt.context({
    name: WORKING_DIRECTORY_CONTEXT,
    order: systemPrompt.getContextOrder('WORKING_DIRECTORY'),
    interpolate: false,
    required: true,
    text: () => {
      const state = readableStateOf(agent.session)
      return state === undefined ? '' : workspaceLine(ctx, agent, state)
    },
  })

  scope.on('system-prompt/assemble', async (assembly, _context, next) => {
    const presentation = await next()
    return {
      ...presentation,
      contexts: presentation.contexts.filter(entry => entry.name !== WORKING_DIRECTORY_CONTEXT),
    }
  }, { prepend: true })
}
