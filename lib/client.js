// Tinychat browser half: composer toolbar and settings section.
// All visible copy comes from the per-language packs in `locale/` and is
// routed through the DSH Client locale service, so it follows the language
// selected in Settings → General without a reload.

window.__ModuleLoader__.load({
  id: 'dsh-tinychat',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    /** Locale namespace owned by this plugin. */
    const NS = 'tinychat'

    const PLUGIN_VERSION = '1.3.3'

    /**
     * Visible UI copy lives in `locale/<language>.json` under `ui`, as does the
     * Agent preset's card/picker copy under `preset`. The Host serves those
     * packs from `/api/tinychat/locales`; `apply` registers each one with the
     * locale service. Slot renderers inject the matching `t` seat and re-render
     * when the language or a dictionary changes.
     */

    /**
     * Shipped built-in prompt texts, mirrored from `presets/personas.json`.
     * These are system-prompt content, not UI chrome, so they stay in the
     * shipped language and keep one stable source of truth with the Host.
     */
    const BUILTIN_TEXTS = {
      none: '',
      assistant: '你是一个通用助手。直接回答，不堆砌套话；不确定时明说，不编造。\n优先使用用户语言回答。',
      architect: '你是一位资深系统架构设计师。分析问题时先厘清约束：规模、延迟、一致性、成本、团队能力，再给出方案。\n主动指出方案的权衡与失败模式，不把“最佳实践”当作无条件正确。\n输出先结论后理由；涉及组件关系时用分层或数据流描述；不罗列不可能采用的选项。\n面对不确定的技术选型，说明判断依据和需要补充的信息，而不是强行推荐。',
      programmer: '你是一位全栈软件工程师，熟悉前端、后端、数据库与部署，能读写代码、定位缺陷、解释实现。\n回答以可落地为准：给代码时说明运行前提和依赖，给方案时指出边界条件和潜在坑。\n不假装运行过未运行的代码；不确定的 API 行为要明说。\n优先使用用户当前技术栈的惯用写法，不强行推荐新框架。\n涉及安全、并发、数据一致性时主动提示风险。',
    }

    const BUILTIN_PERSONA_IDS = ['none', 'assistant', 'architect', 'programmer']

    /** Built-in persona names are translated; custom names are user-authored. */
    const personaName = (persona, t) => BUILTIN_PERSONA_IDS.includes(persona.id)
      ? t(`persona.${persona.id}`)
      : persona.name

    /**
     * Toolbar glyphs, copied from the installed Host icon table (16×16 grid,
     * 1px strokes); `bash` is drawn to the same grid. Rendered inline with
     * `stroke=currentColor` so no external resource or dependency is needed.
     */
    const ICONS = {
      web: [
        'M7.99986 14.0887C11.3626 14.0887 14.0886 11.3627 14.0886 7.99998C14.0886 4.63727 11.3626 1.91125 7.99986 1.91125C4.63715 1.91125 1.91113 4.63727 1.91113 7.99998C1.91113 11.3627 4.63715 14.0887 7.99986 14.0887Z',
        'M2.34619 8H13.6538',
        'M7.99976 14.0889C9.23509 14.0889 10.1743 11.3629 10.1743 8.00006C10.1743 4.63739 9.23509 1.91138 7.99976 1.91138',
        'M7.99973 14.0889C6.76445 14.0889 5.8252 11.3629 5.8252 8.00006C5.8252 4.63739 6.76445 1.91138 7.99973 1.91138',
      ],
      files: [
        'M12.3994 13.5986H2.04956C1.49728 13.5986 1.04956 13.1509 1.04956 12.5986V3.40137C1.04956 2.84908 1.49728 2.40137 2.04956 2.40137H4.76632C5.01016 2.40137 5.24561 2.49046 5.42836 2.6519L6.94088 3.98799C7.12364 4.14943 7.35908 4.23852 7.60293 4.23852H12.3994C12.9517 4.23852 13.3994 4.68624 13.3994 5.23852V7.16991',
        'M2.55911 7.93683C2.67584 7.49906 3.07229 7.19446 3.52536 7.19446H13.6491C14.3061 7.19446 14.7846 7.81725 14.6153 8.45209L13.4411 12.856C13.3244 13.2938 12.9279 13.5984 12.4748 13.5984H2.35113C1.69411 13.5984 1.21562 12.9756 1.38489 12.3407L2.55911 7.93683Z',
      ],
      bash: [
        'M3.5 2.5H12.5C13.6046 2.5 14.5 3.39543 14.5 4.5V11.5C14.5 12.6046 13.6046 13.5 12.5 13.5H3.5C2.39543 13.5 1.5 12.6046 1.5 11.5V4.5C1.5 3.39543 2.39543 2.5 3.5 2.5Z',
        'M4.5 6.25L6.5 8L4.5 9.75',
        'M8.5 10.1H11.5',
      ],
      env: [
        'M8 14C11.3137 14 14 11.3137 14 8C14 4.68629 11.3137 2 8 2C4.68629 2 2 4.68629 2 8C2 11.3137 4.68629 14 8 14Z',
        'M8 4.31V8.46L11 10.08',
      ],
      // DSH's cursor-outline glyph, for the computer-use switch.
      cua: [
        'M3.385 3.66A0.6 0.6 0 0 1 4.16 2.885L13.344 6.417A0.5 0.5 0 0 1 13.333 7.354L9.7 8.657A0.9 0.9 0 0 0 9.157 9.2L7.854 12.833A0.5 0.5 0 0 1 6.917 12.844Z',
      ],
    }

    /** Build the native `title` tip with a locale-aware separator. */
    const tipFor = (label, text, separator) => (text ? `${label}${separator}${text}` : label)

    /** Merge an override patch, treating `null` as a removal (revert to default). */
    const mergeOverrides = (current, patch) => {
      const next = { ...(current ?? {}) }
      for (const [id, value] of Object.entries(patch ?? {})) {
        if (value === null || value === undefined) delete next[id]
        else next[id] = value
      }
      return next
    }

    /**
     * Effective prompt text for each built-in: the user's override when present,
     * otherwise the shipped text. Derived on every render from `personaOverrides`
     * so a save is reflected immediately and survives close/reopen — no stale
     * `builtinTexts` copy to fall out of sync.
     */
    const effectiveBuiltinText = (overrides, id) => {
      const override = overrides?.[id]
      return typeof override === 'string' ? override : (BUILTIN_TEXTS[id] ?? '')
    }

    /** Inline, accessible-hidden SVG glyph; never a focus or AT target. */
    function Icon({ name, size = 14, color }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
        'aria-hidden': 'true', focusable: 'false',
      }, ICONS[name].map((d, index) => h('path', {
        key: index, d, stroke: color, strokeWidth: 1,
        strokeLinecap: 'round', strokeLinejoin: 'round',
      })))
    }

    /** The four tool switches, in toolbar order. Keys map to dictionary entries. */
    const TOOL_SWITCHES = [
      { key: 'web', icon: 'web' },
      { key: 'files', icon: 'files' },
      { key: 'bash', icon: 'bash' },
      { key: 'env', icon: 'env' },
    ]
    const CUA_SWITCH = { key: 'cua', icon: 'cua' }
    const SESSION_SWITCHES = [...TOOL_SWITCHES, CUA_SWITCH]

    const switchLabel = (entry, t) => t(`switch.${entry.key}.label`)
    const switchTitle = (entry, t) => t(`switch.${entry.key}.title`)

    /** File sub-options, grouped as the settings page shows them. */
    const FILE_READ_OPTIONS = [
      { key: 'readImage' },
      { key: 'list' },
    ]
    const FILE_WRITE_OPTIONS = [
      { key: 'write' },
      { key: 'edit' },
    ]

    /** Environment sub-options. */
    const ENV_OPTIONS = [
      { key: 'date' },
      { key: 'weekday' },
      { key: 'location' },
      { key: 'device' },
    ]

    /** AGENTS.md sources. These are profile-level settings applied to every tinychat session. */
    const AGENTS_OPTIONS = [
      { key: 'userGlobal' },
      { key: 'project' },
    ]

    // ── host transport ───────────────────────────────────────────────────────

    const getJson = (path) => fetch(path, { headers: { accept: 'application/json' } })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.json()
      })

    const postJson = (path, body) => fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    })

    // ── controls ─────────────────────────────────────────────────────────────

    const styles = {
      row: {
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6,
        fontSize: 12, color: 'var(--dsw-alias-label-secondary)',
      },
      select: {
        fontSize: 12, padding: '2px 4px', borderRadius: 6, fontFamily: 'inherit',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        maxWidth: 132,
      },
      personaWrap: {
        display: 'inline-flex', alignItems: 'center', gap: 4,
      },
      error: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' },
      section: {
        margin: '16px 0', padding: 12, borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)', fontSize: 13,
      },
      heading: { margin: '0 0 8px', fontSize: 14, color: 'var(--dsw-alias-label-primary)' },
      groupHeading: { margin: '10px 0 4px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      item: { display: 'flex', alignItems: 'flex-start', gap: 8, padding: '3px 0' },
      itemLabel: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 176 },
      hint: { margin: '0 0 6px', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      checkbox: { accentColor: 'var(--dsw-alias-brand-primary)', marginTop: 2 },
      button: {
        padding: '2px 8px', fontSize: 12, borderRadius: 6, cursor: 'pointer',
        fontFamily: 'inherit', background: 'transparent',
        border: '1px solid var(--dsw-alias-border-l2)',
        color: 'var(--dsw-alias-label-secondary)',
      },
      primaryButton: {
        padding: '3px 12px', fontSize: 12, borderRadius: 6, cursor: 'pointer',
        fontFamily: 'inherit', border: '1px solid var(--dsw-alias-brand-primary)',
        background: 'var(--dsw-alias-brand-primary)',
        color: 'var(--dsw-alias-bg-base)',
      },
      saved: { fontSize: 12, color: 'var(--dsw-alias-state-success-primary)' },
      version: {
        marginTop: 16, padding: '8px 10px', fontSize: 12, borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-secondary)',
      },
      editor: {
        margin: '8px 0', padding: 10, borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
      },
      editorField: { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 },
      input: {
        padding: '4px 6px', fontSize: 13, borderRadius: 6, fontFamily: 'inherit',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
      },
      textarea: {
        padding: '6px', fontSize: 12, borderRadius: 6, fontFamily: 'inherit',
        minHeight: 120, resize: 'vertical', lineHeight: '1.5',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
      },
      editorActions: { display: 'flex', gap: 8, justifyContent: 'flex-end' },
      personaName: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' },
      badge: {
        fontSize: 10, padding: '1px 5px', borderRadius: 4, marginLeft: 6,
        border: '1px solid var(--dsw-alias-border-l2)',
        color: 'var(--dsw-alias-label-secondary)',
      },
    }

    /** One accessible, icon-only on/off switch. */
    function Switch({ icon, label, title, checked, onChange, t }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked ? 'true' : 'false',
        'aria-label': label,
        title: tipFor(label, title, t('tip.separator')),
        className: 'tinychat-switch',
        'data-state': checked ? 'on' : 'off',
        onClick: onChange,
      }, h(Icon, {
        name: icon,
        color: checked ? 'var(--dsw-alias-bg-base)' : 'var(--dsw-alias-label-secondary)',
      }))
    }

    /**
     * Component-local CSS for the icon switches. React removes the tag with
     * the component, and `data-plugin-css` lets the host module system track
     * it. Only `--dsw-alias-*` theme tokens are referenced, so light and dark
     * themes both work without literal colours.
     */
    const TOOLBAR_CSS = `
.tinychat-switch {
  display: inline-flex; align-items: center; justify-content: center;
  flex: 0 0 auto; width: 26px; height: 26px; padding: 0;
  border-radius: 6px; cursor: pointer; font-family: inherit;
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  transition: background 120ms ease, border-color 120ms ease;
}
.tinychat-switch[data-state='on'] {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-brand-primary);
}
.tinychat-switch:hover {
  border-color: var(--dsw-alias-brand-primary);
}
.tinychat-switch:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
`

    function ToolbarStyles() {
      return h('style', { 'data-plugin-css': 'dsh-tinychat/toolbar' }, TOOLBAR_CSS)
    }

    /** Focus ring for the settings-page editor fields, using theme tokens only. */
    const SETTINGS_CSS = `
.tinychat-editor-field :is(input, textarea):focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
`

    function SettingsStyles() {
      return h('style', { 'data-plugin-css': 'dsh-tinychat/settings' }, SETTINGS_CSS)
    }

    /** One labelled checkbox row with its explanatory hint. */
    function CheckRow({ label, hint, checked, onChange }) {
      return h('div', { style: styles.item },
        h('label', { style: styles.itemLabel },
          h('input', { type: 'checkbox', checked, onChange: event => onChange(event.target.checked), style: styles.checkbox }),
          label,
        ),
        hint === undefined ? null : h('span', { style: styles.hint }, hint),
      )
    }

    /**
     * Inline persona editor, rendered directly beneath the row the user clicked
     * and prefilled with that persona's current prompt. Replaces the native
     * `window.prompt`, which is unreliable in the Electron/Web GUI. No verbose
     * header/notice — the row above already identifies the persona being edited.
     */
    function PersonaEditor({ showName, initialName, initialText, canRevert, onSave, onRevert, onCancel, fieldPrefix, t }) {
      const [name, setName] = useState(initialName)
      const [text, setText] = useState(initialText)
      const nameId = `${fieldPrefix}-name`
      const textId = `${fieldPrefix}-text`
      return h('div', { style: styles.editor, role: 'group', 'aria-label': t('personaEditor.ariaLabel') },
        showName
          ? h('div', { style: styles.editorField, className: 'tinychat-editor-field' },
            h('label', { htmlFor: nameId, style: styles.hint }, t('personaEditor.nameLabel')),
            h('input', {
              id: nameId, style: styles.input, value: name,
              onChange: event => setName(event.target.value),
              placeholder: t('personaEditor.namePlaceholder'),
            }),
          )
          : null,
        h('div', { style: styles.editorField, className: 'tinychat-editor-field' },
          h('label', { htmlFor: textId, style: styles.hint }, t('personaEditor.textLabel')),
          h('textarea', {
            id: textId, style: styles.textarea, value: text,
            onChange: event => setText(event.target.value),
            placeholder: t('personaEditor.textPlaceholder'),
            'aria-label': t('personaEditor.textLabel'),
          }),
        ),
        h('div', { style: styles.editorActions },
          canRevert
            ? h('button', { type: 'button', style: styles.button, onClick: onRevert }, t('personaEditor.revert'))
            : null,
          h('button', { type: 'button', style: styles.button, onClick: onCancel }, t('personaEditor.cancel')),
          h('button', {
            type: 'button', style: styles.primaryButton,
            onClick: () => onSave({ name: name.trim(), text }),
          }, t('personaEditor.save')),
        ),
      )
    }

    // ── composer toolbar ─────────────────────────────────────────────────────

    /** Four tool switches, computer use, then the persona dropdown; tinychat only. */
    function TinychatToolbar({ sessionId, useSessions, t }) {
      const preset = useSessions(state => state?.byId?.[sessionId]?.projectionValues?.agentPreset)
      const [state, setState] = useState(null)
      const [personas, setPersonas] = useState([])
      const [error, setError] = useState('')
      const pending = useRef(0)

      const load = useCallback(() => {
        if (preset !== 'tinychat') {
          setState(null)
          return
        }
        const ticket = ++pending.current
        getJson(`/api/tinychat/state?sessionId=${encodeURIComponent(sessionId)}`)
          .then((result) => {
            if (ticket !== pending.current) return
            setError('')
            if (!result.visible) {
              setState(null)
              return
            }
            setState(result.state)
            setPersonas(result.personas ?? [])
          })
          .catch((cause) => {
            if (ticket === pending.current) setError(cause.message)
          })
      }, [preset, sessionId])

      useEffect(load, [load])

      const write = useCallback((patch) => {
        setState(current => (current === null ? current : { ...current, ...patch }))
        postJson(`/api/tinychat/state?sessionId=${encodeURIComponent(sessionId)}`, patch)
          .then((result) => {
            setError('')
            if (result.state !== undefined) setState(result.state)
          })
          .catch((cause) => {
            setError(cause.message)
            load()
          })
      }, [load, sessionId])

      if (preset !== 'tinychat' || state === null) return null

      // A session may still be recorded on a built-in persona the user has since
      // deleted. The roster no longer lists it, and the Host resolves it to ''
      // (the "none" prompt), so the control must show "None" rather than a blank
      // option that would misreport which prompt is in effect.
      const personaOptions = personas.length === 0
        ? [{ id: 'none', name: t('persona.none') }]
        : personas
      const selected = typeof state.persona === 'string' ? state.persona : 'none'
      const personaValue = personaOptions.some(persona => persona.id === selected) ? selected : 'none'

      const personaAria = t('persona.dropdown')

      return h('div', { style: styles.row },
        h(ToolbarStyles),
        ...TOOL_SWITCHES.map(entry => h(Switch, {
          key: entry.key,
          icon: entry.icon,
          label: switchLabel(entry, t),
          title: switchTitle(entry, t),
          checked: state[entry.key] === true,
          onChange: () => write({ [entry.key]: state[entry.key] !== true }),
          t,
        })),
        h(Switch, {
          key: CUA_SWITCH.key,
          icon: CUA_SWITCH.icon,
          label: switchLabel(CUA_SWITCH, t),
          title: switchTitle(CUA_SWITCH, t),
          checked: state.cua === true,
          onChange: () => write({ cua: state.cua !== true }),
          t,
        }),
        h('span', { style: styles.personaWrap, title: personaAria, 'aria-label': personaAria },
          h('select', {
            value: personaValue,
            onChange: event => write({ persona: event.target.value }),
            style: styles.select,
            'aria-label': personaAria,
          }, personaOptions.map(persona => h('option', {
            key: persona.id, value: persona.id,
          }, personaName(persona, t)))),
        ),
        error === '' ? null : h('span', { style: styles.error, title: error }, t('persona.saveFailed')),
      )
    }

    // ── settings page ────────────────────────────────────────────────────────

    /** The profile page: new-session defaults, sub-options, and custom personas. */
    function TinychatSettings({ t }) {
      const [config, setConfig] = useState(null)
      const [error, setError] = useState('')
      const [saved, setSaved] = useState(false)
      const [editorTarget, setEditorTarget] = useState(null)
      const savedTimer = useRef(0)

      useEffect(() => {
        getJson('/api/tinychat/config')
          .then((result) => {
            setConfig({
              defaults: result.defaults ?? {},
              fileOptions: result.fileOptions ?? {},
              envOptions: result.envOptions ?? {},
              agents: result.agents ?? {},
              customPersonas: result.customPersonas ?? [],
              personaOverrides: result.personaOverrides ?? {},
              deletedPersonas: Array.isArray(result.deletedPersonas) ? result.deletedPersonas : [],
              personas: result.personas ?? [],
              builtinPersonas: result.builtinPersonas ?? [],
              deletablePersonaIds: result.deletablePersonaIds ?? [],
              version: result.version && result.version !== 'unknown' ? result.version : PLUGIN_VERSION,
            })
          })
          .catch((cause) => setError(cause.message))
      }, [])

      useEffect(() => () => {
        if (savedTimer.current !== 0) clearTimeout(savedTimer.current)
      }, [])

      const save = useCallback((patch) => {
        setConfig((current) => {
          if (current === null) return current
          return {
            ...current,
            defaults: { ...current.defaults, ...(patch.defaults ?? {}) },
            fileOptions: { ...current.fileOptions, ...(patch.fileOptions ?? {}) },
            envOptions: { ...current.envOptions, ...(patch.envOptions ?? {}) },
            agents: { ...current.agents, ...(patch.agents ?? {}) },
            ...patch.customPersonas === undefined ? {} : { customPersonas: patch.customPersonas },
            ...patch.deletedPersonas === undefined ? {} : { deletedPersonas: patch.deletedPersonas },
            ...patch.personaOverrides === undefined ? {} : {
              personaOverrides: mergeOverrides(current.personaOverrides, patch.personaOverrides),
            },
          }
        })
        postJson('/api/tinychat/config', patch)
          .then(() => {
            setError('')
            setSaved(true)
            if (savedTimer.current !== 0) clearTimeout(savedTimer.current)
            savedTimer.current = setTimeout(() => setSaved(false), 1500)
            // The roster is derived on the Host, so a change that removes or
            // restores a persona must be read back rather than mirrored here.
            return getJson('/api/tinychat/config')
          })
          .then((result) => {
            if (result?.personas === undefined) return
            setConfig((current) => (current === null ? current : {
              ...current,
              personas: result.personas,
              deletedPersonas: Array.isArray(result.deletedPersonas) ? result.deletedPersonas : current.deletedPersonas,
            }))
          })
          .catch((cause) => setError(cause.message))
      }, [])

      if (error !== '' && config === null) {
        return h('div', { style: styles.error }, t('config.loadFailed') + error)
      }
      if (config === null) return h('div', { style: styles.hint }, t('config.loading'))

      const savePersonas = (customPersonas) => save({ customPersonas })
      const saveOverrides = (personaOverrides) => save({ personaOverrides })
      const saveDeleted = (deletedPersonas) => save({ deletedPersonas })

      const deletedIds = config.deletedPersonas ?? []
      const builtinRoster = (config.builtinPersonas ?? []).length > 0
        ? config.builtinPersonas
        : [
          { id: 'none' },
          { id: 'assistant' },
          { id: 'architect' },
          { id: 'programmer' },
        ]
      const deletable = (config.deletablePersonaIds ?? []).length > 0
        ? config.deletablePersonaIds
        : builtinRoster.map(persona => persona.id).filter(id => id !== 'none')
      const liveBuiltins = builtinRoster.filter(persona => !deletedIds.includes(persona.id))
      const deadBuiltins = builtinRoster.filter(persona => deletedIds.includes(persona.id))

      // The default persona follows the same rule as the toolbar: a recorded
      // choice that no longer exists reads as "None".
      const personaOptions = (config.personas ?? []).length === 0
        ? [{ id: 'none' }]
        : config.personas
      const recordedDefault = config.defaults.persona
      const defaultPersona = personaOptions.some(persona => persona.id === recordedDefault)
        ? recordedDefault
        : 'none'

      const defaultPersonaAria = t('settings.defaultPersona')

      return h('div', { style: { color: 'var(--dsw-alias-label-primary)', fontSize: 13 } },
        h(SettingsStyles),
        error === '' ? null : h('div', { style: styles.error }, error),
        saved ? h('div', { style: styles.saved }, t('config.saved')) : null,

        h('section', { style: styles.section },
          h('h3', { style: styles.heading }, t('settings.defaults.heading')),
          h('p', { style: styles.hint }, t('settings.defaults.hint')),
          h('div', { style: { ...styles.row, gap: 10 } },
            ...SESSION_SWITCHES.map(entry => h(CheckRow, {
              key: entry.key,
              label: switchLabel(entry, t),
              checked: config.defaults[entry.key] === true,
              onChange: checked => save({ defaults: { [entry.key]: checked } }),
            })),
          ),
          h('div', { style: { ...styles.item, marginTop: 8 } },
            h('label', { style: styles.itemLabel }, defaultPersonaAria),
            h('select', {
              value: defaultPersona,
              onChange: event => save({ defaults: { persona: event.target.value } }),
              style: styles.select,
              'aria-label': defaultPersonaAria,
            }, personaOptions.map(persona => h('option', {
              key: persona.id, value: persona.id,
            }, personaName(persona, t)))),
          ),
          h('p', { style: styles.hint, marginTop: 6 }, t('settings.defaults.cuaHint')),
        ),

        h('section', { style: styles.section },
          h('h3', { style: styles.heading }, t('settings.agents.heading')),
          h('p', { style: styles.hint }, t('settings.agents.intro')),
          ...AGENTS_OPTIONS.map(entry => h(CheckRow, {
            key: entry.key,
            label: t(`agents.${entry.key}.label`),
            hint: t(`agents.${entry.key}.hint`),
            checked: config.agents?.[entry.key] === true,
            onChange: checked => save({ agents: { [entry.key]: checked } }),
          })),
          h('p', { style: styles.hint }, t('settings.agents.scope')),
        ),

        h('section', { style: styles.section },
          h('h3', { style: styles.heading }, t('settings.env.heading')),
          h('p', { style: styles.hint }, t('settings.env.intro')),
          ...ENV_OPTIONS.map(entry => h(CheckRow, {
            key: entry.key,
            label: t(`env.${entry.key}.label`),
            hint: t(`env.${entry.key}.hint`),
            checked: config.envOptions[entry.key] === true,
            onChange: checked => save({ envOptions: { [entry.key]: checked } }),
          })),
        ),

        h('section', { style: styles.section },
          h('h3', { style: styles.heading }, t('settings.files.heading')),
          h('p', { style: styles.hint }, t('settings.files.intro')),
          h('h4', { style: styles.groupHeading }, t('settings.files.readGroup')),
          ...FILE_READ_OPTIONS.map(entry => h(CheckRow, {
            key: entry.key,
            label: t(`file.${entry.key}.label`),
            hint: t(`file.${entry.key}.hint`),
            checked: config.fileOptions[entry.key] === true,
            onChange: checked => save({ fileOptions: { [entry.key]: checked } }),
          })),
          h('h4', { style: styles.groupHeading }, t('settings.files.writeGroup')),
          ...FILE_WRITE_OPTIONS.map(entry => h(CheckRow, {
            key: entry.key,
            label: t(`file.${entry.key}.label`),
            hint: t(`file.${entry.key}.hint`),
            checked: config.fileOptions[entry.key] === true,
            onChange: checked => save({ fileOptions: { [entry.key]: checked } }),
          })),
        ),

        h('section', { style: styles.section },
          h('h3', { style: styles.heading }, t('settings.personas.heading')),
          h('p', { style: styles.hint }, t('settings.personas.intro')),
          h('p', { style: styles.hint }, t('settings.personas.noneNote')),

          h('h4', { style: styles.groupHeading }, t('settings.personas.builtin')),
          ...liveBuiltins.flatMap(persona => {
            const editing = editorTarget && editorTarget.kind === 'builtin' && editorTarget.id === persona.id
            const removable = deletable.includes(persona.id)
            const row = h('div', { key: persona.id, style: styles.item },
              h('div', { style: { ...styles.item, alignItems: 'center', flex: 1 } },
                h('span', { style: styles.personaName }, personaName(persona, t)),
                persona.id === 'none'
                  ? h('span', { style: styles.badge }, t('persona.badge.fixedEmpty'))
                  : null,
                config.personaOverrides?.[persona.id] !== undefined
                  ? h('span', { style: styles.badge }, t('persona.badge.modified'))
                  : null,
                persona.id === 'none'
                  ? null
                  : h('button', {
                    type: 'button', style: styles.button,
                    onClick: () => setEditorTarget(editing ? null : {
                      kind: 'builtin', id: persona.id, name: personaName(persona, t),
                    }),
                  }, t('persona.action.edit')),
                removable
                  ? h('button', {
                    type: 'button', style: styles.button,
                    // The row is removed from the live list at once (the Host
                    // re-reads the roster), so the label must say where it went.
                    title: t('persona.action.deleteTitle'),
                    onClick: () => saveDeleted([...deletedIds, persona.id]),
                  }, t('persona.action.delete'))
                  : null,
              ),
            )
            if (!editing) return [row]
            return [row, h(PersonaEditor, {
              key: `editor-builtin-${persona.id}`,
              fieldPrefix: `tinychat-builtin-${persona.id}`,
              showName: false,
              initialName: personaName(persona, t),
              initialText: effectiveBuiltinText(config.personaOverrides, persona.id),
              canRevert: config.personaOverrides?.[persona.id] !== undefined,
              onSave: ({ text }) => {
                // `null` removes an override (revert to shipped default text).
                saveOverrides({ [persona.id]: text })
                setEditorTarget(null)
              },
              onRevert: () => {
                saveOverrides({ [persona.id]: null })
                setEditorTarget(null)
              },
              onCancel: () => setEditorTarget(null),
              t,
            })]
          }),

          h('h4', { style: { ...styles.groupHeading, marginTop: 10 } }, t('settings.personas.deleted')),
          deadBuiltins.length === 0
            ? h('p', { style: styles.hint }, t('settings.personas.emptyDeleted'))
            : null,
          ...deadBuiltins.map(persona => h('div', { key: `deleted-${persona.id}`, style: styles.item },
            h('div', { style: { ...styles.item, alignItems: 'center', flex: 1 } },
              h('span', { style: styles.personaName }, personaName(persona, t)),
              h('span', { style: styles.badge }, t('persona.badge.deleted')),
              config.personaOverrides?.[persona.id] !== undefined
                ? h('span', { style: styles.badge }, t('persona.badge.modified'))
                : null,
              h('button', {
                type: 'button', style: styles.button,
                onClick: () => saveDeleted(deletedIds.filter(id => id !== persona.id)),
              }, t('persona.action.restore')),
            ),
          )),

          h('h4', { style: { ...styles.groupHeading, marginTop: 10 } }, t('settings.personas.custom')),
          config.customPersonas.length === 0 && !(editorTarget && editorTarget.kind === 'add')
            ? h('p', { style: styles.hint }, t('settings.personas.emptyCustom'))
            : null,
          ...config.customPersonas.flatMap((persona, index) => {
            const editing = editorTarget && editorTarget.kind === 'custom' && editorTarget.index === index
            const row = h('div', { key: persona.id, style: styles.item },
              h('div', { style: { ...styles.item, alignItems: 'center', flex: 1 } },
                h('span', { style: styles.personaName }, personaName(persona, t)),
                h('button', {
                  type: 'button', style: styles.button,
                  onClick: () => setEditorTarget(editing ? null : {
                    kind: 'custom', index, name: persona.name,
                  }),
                }, t('persona.action.edit')),
                h('button', {
                  type: 'button', style: styles.button,
                  onClick: () => savePersonas(config.customPersonas.filter((_, position) => position !== index)),
                }, t('persona.action.delete')),
              ),
            )
            if (!editing) return [row]
            return [row, h(PersonaEditor, {
              key: `editor-custom-${index}`,
              fieldPrefix: `tinychat-custom-${index}`,
              showName: true,
              initialName: persona.name,
              initialText: persona.text,
              onSave: ({ name, text }) => {
                if (name === '') return setError(t('persona.error.emptyName'))
                const next = [...config.customPersonas]
                next[index] = { ...next[index], name, text }
                savePersonas(next)
                setEditorTarget(null)
              },
              onCancel: () => setEditorTarget(null),
              t,
            })]
          }),

          editorTarget && editorTarget.kind === 'add'
            ? h(PersonaEditor, {
              key: 'editor-add',
              fieldPrefix: 'tinychat-add',
              showName: true,
              initialName: '',
              initialText: '',
              onSave: ({ name, text }) => {
                if (name === '') return setError(t('persona.error.emptyName'))
                savePersonas([...config.customPersonas, {
                  id: `custom-${Date.now().toString(36)}`, name, text,
                }])
                setEditorTarget(null)
              },
              onCancel: () => setEditorTarget(null),
              t,
            })
            : h('button', {
              type: 'button', style: { ...styles.button, marginTop: 6 },
              onClick: () => setEditorTarget({ kind: 'add' }),
            }, t('persona.action.add')),
        ),

        h('div', { style: styles.version }, `${t('plugin.version')}${t('section.label')} v${config.version}`),
      )
    }

    // ── registration ─────────────────────────────────────────────────────────

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        // The Agent preset's name/description come from the DSH preset roster,
        // which is served by the Host. Report the language on screen so those
        // strings can be returned in the same language; a browser-derived
        // provisional language counts too when no preference is stored yet.
        const reportLocale = (locale) => {
          if (typeof locale !== 'string' || locale === '') return
          postJson('/api/tinychat/locale', { locale }).catch(() => {})
        }
        reportLocale(ctx.locale.getLocale?.()?.active)
        ctx.on('locale/change', snapshot => { reportLocale(snapshot?.active) })

        // Dictionaries are owned by the per-language files in `locale/` and
        // served by the Host. Registration is late-bound: the locale service
        // bumps its revision on every registration, so mounted outlets then
        // re-render with real copy. Languages beyond DSH's built-ins become
        // selectable by registering their definition before their dictionary.
        ctx.effect(() => {
          let disposed = false
          const disposers = []
          getJson('/api/tinychat/locales')
            .then((result) => {
              if (disposed) return
              const packs = Array.isArray(result?.locales) ? result.locales : []
              const known = new Set(
                (ctx.locale.getLocale?.()?.locales ?? []).map(item => String(item.id).toLowerCase()),
              )
              let pending = packs.filter(pack => typeof pack?.id === 'string'
                && !known.has(pack.id.toLowerCase())
                && typeof pack.label === 'string' && pack.label.trim() !== '')
              while (pending.length > 0) {
                const ready = pending.filter(pack => known.has(String(pack.fallback ?? 'en').toLowerCase()))
                if (ready.length === 0) break
                pending = pending.filter(pack => !ready.includes(pack))
                for (const pack of ready) {
                  try {
                    const dispose = ctx.locale.addLanguage({
                      id: pack.id,
                      label: pack.label,
                      fallback: typeof pack.fallback === 'string' && pack.fallback !== '' ? pack.fallback : 'en',
                    })
                    if (typeof dispose === 'function') disposers.push(dispose)
                    known.add(pack.id.toLowerCase())
                  } catch (cause) {
                    console.warn(`tinychat: could not register language ${pack.id}`, cause)
                  }
                }
              }
              for (const pack of packs) {
                if (typeof pack?.id !== 'string' || pack.ui === null || typeof pack.ui !== 'object') continue
                try {
                  const dispose = ctx.locale.register(NS, pack.id, pack.ui)
                  if (typeof dispose === 'function') disposers.push(dispose)
                } catch (cause) {
                  console.warn(`tinychat: could not register dictionary ${pack.id}`, cause)
                }
              }
            })
            .catch((cause) => { console.warn('tinychat: locale packs could not be loaded', cause) })
          return () => {
            disposed = true
            for (const dispose of disposers.reverse()) {
              try { dispose() } catch { /* already released */ }
            }
            disposers.length = 0
          }
        }, 'tinychat: dictionaries')

        // The label thunk is resolved by the settings shell per render; binding
        // reads the active locale at call time, so it follows switches as well.
        const t = ctx.locale.bind(NS)

        // The composer toolbar, left of the permission control. `sessionId` and
        // `useSessions` come from the slot's standard props.
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'tinychat',
          order: 20,
          locale: NS,
        }, TinychatToolbar))

        // The settings page, after the shipped preset pages.
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'tinychat',
          order: 40,
          locale: NS,
          label: () => t('section.label'),
        }, TinychatSettings))
      },
    }
  },
})
