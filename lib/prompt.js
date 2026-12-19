import { effectivePersona, environmentText, personaText } from './config.js'

const WORKING_DIRECTORY_CONTEXT = 'working-directory:current'
const ENVIRONMENT_CONTEXT = 'tinychat:environment'
const ENVIRONMENT_ORDER = 105

export function resolveWorkspacePath(ctx, agent) {
  try {
    const workingDirectory = ctx.get('workingDirectory')
    let directory = workingDirectory?.get?.(agent.session)
    if (ctx.get('toolExecHosts')?.allowHostSwitch === false) {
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
