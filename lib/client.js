/**
 * Browser half of the tinychat preset bundle.
 *
 * Two seats:
 *  - `conversation.input.left` — the four tool switches, the two AGENTS.md
 *    switches and the persona dropdown, rendered only for a session whose
 *    committed preset is `tinychat`.
 *  - `settings.section` — the profile page for new-session defaults, the
 *    AGENTS.md defaults, the environment and file sub-options, and custom
 *    personas.
 *
 * All state lives on the Host (per-session switches under `/api/tinychat/state`,
 * profile config under `/api/tinychat/config`). This half keeps no state of its
 * own beyond the pending write of the control the user just touched.
 *
 * @module @local/dsh-tinychat/client
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-tinychat',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    /** Locale namespace owned by this plugin. */
    const NS = 'tinychat'

    /**
     * Display version, embedded here (not read from the Host) so the settings
     * page matches `开发日志.md` (v1.0.6) even when the Desktop Host half was
     * loaded before an update and has not been restarted. The Host-supplied
     * version, when present and not 'unknown', wins.
     */
    const PLUGIN_VERSION = '1.0.6'

    /**
     * Shipped built-in prompt texts, mirrored from `presets/personas.json`.
     * The editor prefill is derived from these plus `personaOverrides`, so it is
     * correct even against a stale Host that serves no override data.
     */
    const BUILTIN_TEXTS = {
      none: '',
      assistant: '你是一个通用助手。直接回答，不堆砌套话；不确定时明说，不编造。\n优先使用用户语言回答。',
      architect: '你是一位资深系统架构设计师。分析问题时先厘清约束：规模、延迟、一致性、成本、团队能力，再给出方案。\n主动指出方案的权衡与失败模式，不把“最佳实践”当作无条件正确。\n输出先结论后理由；涉及组件关系时用分层或数据流描述；不罗列不可能采用的选项。\n面对不确定的技术选型，说明判断依据和需要补充的信息，而不是强行推荐。',
      programmer: '你是一位全栈软件工程师，熟悉前端、后端、数据库与部署，能读写代码、定位缺陷、解释实现。\n回答以可落地为准：给代码时说明运行前提和依赖，给方案时指出边界条件和潜在坑。\n不假装运行过未运行的代码；不确定的 API 行为要明说。\n优先使用用户当前技术栈的惯用写法，不强行推荐新框架。\n涉及安全、并发、数据一致性时主动提示风险。',
    }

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
      // A document with a folded corner: the instruction file itself.
      agentsFile: [
        'M4 1.75H9.25L12.5 5V13.25C12.5 13.8023 12.0523 14.25 11.5 14.25H4C3.44772 14.25 3 13.8023 3 13.25V2.75C3 2.19772 3.44772 1.75 4 1.75Z',
        'M9 1.9V5.1H12.35',
        'M5.25 8.25H10.25',
        'M5.25 10.75H8.75',
      ],
      // The same document inside a person outline: the user-level file.
      agentsUser: [
        'M5.6 2.4H8.9L11 4.5V9.4',
        'M8.75 2.5V4.8H10.95',
        'M2 13.4C2 11.246 3.746 9.5 5.9 9.5C7.03 9.5 8.048 9.98 8.753 10.745',
        'M5.9 8.2C6.8956 8.2 7.7 7.3956 7.7 6.4C7.7 5.40442 6.8956 4.6 5.9 4.6C4.90441 4.6 4.1 5.40442 4.1 6.4C4.1 7.3956 4.90441 8.2 5.9 8.2Z',
        'M9.6 12.2L11 11.2L12.4 12.2V9.9L11 10.9L9.6 9.9V12.2Z',
      ],
    }

    /** Build the native `title` tip without a dangling colon for empty text. */
    const tipFor = (label, text) => (text ? `${label}：${text}` : label)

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

    /** The four tool switches, in toolbar order. */
    const TOOL_SWITCHES = [
      { key: 'web', icon: 'web', label: '联网', title: '打开后暴露 web_search / web_fetch；关闭时两个工具都不进入请求' },
      { key: 'files', icon: 'files', label: '文件', title: '打开后 read 固定可用，read_image / glob / write / edit 按设置页子项追加' },
      { key: 'bash', icon: 'bash', label: 'Bash', title: '打开后暴露 bash（Windows 上为 pwsh）并注入工作区路径' },
      { key: 'env', icon: 'env', label: '环境', title: '打开后按设置页子项注入日期、星期三、地点、设备信息' },
    ]

    /**
     * The toolbar's complete control set.
     *
     * The two AGENTS.md switches sit after the four tool switches because they are
     * the same kind of control (on = pay tokens, off = nothing), but they gate a
     * user-provided file instead of a tool, so the settings page lists their
     * defaults in their own section rather than under 新建会话默认值.
     */
    const TOOLBAR_SWITCHES = [
      ...TOOL_SWITCHES,
      { key: 'agentsUserGlobal', icon: 'agentsUser', label: '用户级 AGENTS.md', title: '打开后按 DSH 原生机制注入 $DSH_HOME/AGENTS.md 与 $DSH_AGENTS_HOME/AGENTS.md；关闭时这两份文件都不进入请求' },
      { key: 'agentsProject', icon: 'agentsFile', label: '项目级 AGENTS.md', title: '打开后按 DSH 原生机制注入项目根目录到会话工作目录逐层的 AGENTS.md；关闭时整条项目链都不进入请求' },
    ]

    /** File sub-options, grouped as the settings page shows them. */
    const FILE_READ_OPTIONS = [
      { key: 'readImage', label: '图像读取 read_image', hint: '只读取会话工作区内的图片路径；模型能否理解图片取决于当前 profile 是否配置了视觉桥接插件。' },
      { key: 'list', label: '目录列表 glob', hint: 'DSH 没有原生 list 工具，此子项映射到 glob（目录/文件匹配）。' },
    ]
    const FILE_WRITE_OPTIONS = [
      { key: 'write', label: '新建 / 覆盖 write', hint: '用于生成新文档或整文件覆盖，schema 较小。需要输出文本文档时勾选。' },
      { key: 'edit', label: '编辑 edit', hint: '用于精确修改已有文件，schema 比 write 大（含 old_string / new_string）。仅需增量编辑时勾选。' },
    ]

    /** Environment sub-options. */
    const ENV_OPTIONS = [
      { key: 'date', label: '时间戳', hint: '注入一行紧凑日期，如 Current date: 2026-12-06 Asia/Shanghai。' },
      { key: 'weekday', label: '星期', hint: '并入时间戳行，不单独注入。' },
      { key: 'location', label: '地点 / 天气', hint: '扩展项：声明地点未知并提示模型按需询问，而不是编造。' },
      { key: 'device', label: '电量 / 设备信息', hint: '扩展项：注入平台与架构。' },
    ]

    /**
     * The two AGENTS.md sources. Both are closed by default: the point of the
     * preset is that nothing arrives without the user asking for it, and a
     * user-global `AGENTS.md` in particular could otherwise be injected without
     * the user ever knowing this mode reads it.
     *
     * `stateKey` is the per-session switch key; `defaultKey` is the profile field
     * supplying new-session defaults.
     */
    const AGENTS_OPTIONS = [
      {
        stateKey: 'agentsUserGlobal',
        defaultKey: 'userGlobal',
        label: '用户级 AGENTS.md',
        hint: '打开后才读取 $DSH_HOME/AGENTS.md 与 $DSH_AGENTS_HOME/AGENTS.md；关闭时这两份文件都不会进入请求。',
      },
      {
        stateKey: 'agentsProject',
        defaultKey: 'project',
        label: '项目级 AGENTS.md',
        hint: '打开后才读取项目根目录到会话工作目录逐层的 AGENTS.md；关闭时整条项目链都不进入请求。',
      },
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
    function Switch({ icon, label, title, checked, onChange }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked ? 'true' : 'false',
        'aria-label': label,
        title: tipFor(label, title),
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
      return h('style', { 'data-plugin-css': '@local/dsh-tinychat/toolbar' }, TOOLBAR_CSS)
    }

    /** Focus ring for the settings-page editor fields, using theme tokens only. */
    const SETTINGS_CSS = `
.tinychat-editor-field :is(input, textarea):focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
`

    function SettingsStyles() {
      return h('style', { 'data-plugin-css': '@local/dsh-tinychat/settings' }, SETTINGS_CSS)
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
    function PersonaEditor({ showName, initialName, initialText, canRevert, onSave, onRevert, onCancel, fieldPrefix }) {
      const [name, setName] = useState(initialName)
      const [text, setText] = useState(initialText)
      const nameId = `${fieldPrefix}-name`
      const textId = `${fieldPrefix}-text`
      return h('div', { style: styles.editor, role: 'group', 'aria-label': '编辑人设提示词' },
        showName
          ? h('div', { style: styles.editorField, className: 'tinychat-editor-field' },
            h('label', { htmlFor: nameId, style: styles.hint }, '人设名称'),
            h('input', {
              id: nameId, style: styles.input, value: name,
              onChange: event => setName(event.target.value),
              placeholder: '例如：技术评审',
            }),
          )
          : null,
        h('div', { style: styles.editorField, className: 'tinychat-editor-field' },
          h('label', { htmlFor: textId, style: styles.hint }, '提示词正文'),
          h('textarea', {
            id: textId, style: styles.textarea, value: text,
            onChange: event => setText(event.target.value),
            placeholder: '输入人设提示词；留空表示空系统提示词。',
            'aria-label': '提示词正文',
          }),
        ),
        h('div', { style: styles.editorActions },
          canRevert
            ? h('button', { type: 'button', style: styles.button, onClick: onRevert }, '还原默认')
            : null,
          h('button', { type: 'button', style: styles.button, onClick: onCancel }, '取消'),
          h('button', {
            type: 'button', style: styles.primaryButton,
            onClick: () => onSave({ name: name.trim(), text }),
          }, '保存'),
        ),
      )
    }

    // ── composer toolbar ─────────────────────────────────────────────────────

    /**
     * The four switches and the persona dropdown.
     *
     * The seat renders for every session and asks the Host whether this one runs
     * the tinychat preset; the answer gates the controls, so no other preset ever
     * sees them.
     */
    function TinychatToolbar({ sessionId, useSessions }) {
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
      // (the "无" prompt), so the control must show "无" rather than a blank
      // option that would misreport which prompt is in effect.
      const personaOptions = personas.length === 0
        ? [{ id: 'none', name: '无' }]
        : personas
      const selected = typeof state.persona === 'string' ? state.persona : 'none'
      const personaValue = personaOptions.some(persona => persona.id === selected) ? selected : 'none'

      return h('div', { style: styles.row },
        h(ToolbarStyles),
        ...TOOLBAR_SWITCHES.map(entry => h(Switch, {
          key: entry.key,
          icon: entry.icon,
          label: entry.label,
          title: entry.title,
          checked: state[entry.key] === true,
          onChange: () => write({ [entry.key]: state[entry.key] !== true }),
        })),
        h('span', { style: styles.personaWrap, title: '人设', 'aria-label': '人设' },
          h('select', {
            value: personaValue,
            onChange: event => write({ persona: event.target.value }),
            style: styles.select,
            'aria-label': '人设',
          }, personaOptions.map(persona => h('option', { key: persona.id, value: persona.id }, persona.name))),
        ),
        error === '' ? null : h('span', { style: styles.error, title: error }, '⚠ 保存失败'),
      )
    }

    // ── settings page ────────────────────────────────────────────────────────

    /** The profile page: new-session defaults, sub-options, and custom personas. */
    function TinychatSettings() {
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
        return h('div', { style: styles.error }, `配置加载失败：${error}`)
      }
      if (config === null) return h('div', { style: styles.hint }, '加载中…')

      const savePersonas = (customPersonas) => save({ customPersonas })
      const saveOverrides = (personaOverrides) => save({ personaOverrides })
      const saveDeleted = (deletedPersonas) => save({ deletedPersonas })

      const deletedIds = config.deletedPersonas ?? []
      const builtinRoster = (config.builtinPersonas ?? []).length > 0
        ? config.builtinPersonas
        : [
          { id: 'none', name: '无' },
          { id: 'assistant', name: '助理' },
          { id: 'architect', name: '架构师' },
          { id: 'programmer', name: '程序员' },
        ]
      const deletable = (config.deletablePersonaIds ?? []).length > 0
        ? config.deletablePersonaIds
        : builtinRoster.map(persona => persona.id).filter(id => id !== 'none')
      const liveBuiltins = builtinRoster.filter(persona => !deletedIds.includes(persona.id))
      const deadBuiltins = builtinRoster.filter(persona => deletedIds.includes(persona.id))

      // The default persona follows the same rule as the toolbar: a recorded
      // choice that no longer exists reads as "无".
      const personaOptions = (config.personas ?? []).length === 0
        ? [{ id: 'none', name: '无' }]
        : config.personas
      const recordedDefault = config.defaults.persona
      const defaultPersona = personaOptions.some(persona => persona.id === recordedDefault)
        ? recordedDefault
        : 'none'

      return h('div', { style: { color: 'var(--dsw-alias-label-primary)', fontSize: 13 } },
        h(SettingsStyles),
        error === '' ? null : h('div', { style: styles.error }, error),
        saved ? h('div', { style: styles.saved }, '已保存') : null,

        h('section', { style: styles.section },
          h('h3', { style: styles.heading }, '新建会话默认值'),
          h('p', { style: styles.hint }, '只影响此后新建的会话；已有会话的开关各自独立记忆。'),
          h('div', { style: { ...styles.row, gap: 10 } },
            ...TOOL_SWITCHES.map(entry => h(CheckRow, {
              key: entry.key,
              label: entry.label,
              checked: config.defaults[entry.key] === true,
              onChange: checked => save({ defaults: { [entry.key]: checked } }),
            })),
          ),
          h('div', { style: { ...styles.item, marginTop: 8 } },
            h('label', { style: styles.itemLabel }, '默认人设'),
            h('select', {
              value: defaultPersona,
              onChange: event => save({ defaults: { persona: event.target.value } }),
              style: styles.select,
              'aria-label': '默认人设',
            }, personaOptions.map(persona => h('option', { key: persona.id, value: persona.id }, persona.name))),
          ),
        ),

        h('section', { style: styles.section },
          h('h3', { style: styles.heading }, 'AGENTS.md'),
          h('p', { style: styles.hint }, '微聊模式默认不读取任何 AGENTS.md。两个开关都关闭时，任何 AGENTS.md 都不会进入请求；打开后按 DSH 原生机制读取，注入位置与格式与普通会话一致。'),
          ...AGENTS_OPTIONS.map(entry => h(CheckRow, {
            key: entry.key,
            label: entry.label,
            hint: entry.hint,
            checked: config.agents?.[entry.defaultKey] === true,
            onChange: checked => save({ agents: { [entry.defaultKey]: checked } }),
          })),
          h('p', { style: styles.hint }, `开关为会话级：设置页只指定新会话的默认值，当前会话请在输入框工具栏切换（两个图标：用户级、项目级）。`),
        ),

        h('section', { style: styles.section },
          h('h3', { style: styles.heading }, '环境子项'),
          h('p', { style: styles.hint }, '环境开关关闭时不注入任何环境上下文；打开后按下列子项注入。'),
          ...ENV_OPTIONS.map(entry => h(CheckRow, {
            key: entry.key,
            label: entry.label,
            hint: entry.hint,
            checked: config.envOptions[entry.key] === true,
            onChange: checked => save({ envOptions: { [entry.key]: checked } }),
          })),
        ),

        h('section', { style: styles.section },
          h('h3', { style: styles.heading }, '文件子项'),
          h('p', { style: styles.hint }, '文件开关打开时 read 始终可用（默认只读语义）；以下子项默认全部关闭。'),
          h('h4', { style: styles.groupHeading }, '读取类'),
          ...FILE_READ_OPTIONS.map(entry => h(CheckRow, {
            key: entry.key,
            label: entry.label,
            hint: entry.hint,
            checked: config.fileOptions[entry.key] === true,
            onChange: checked => save({ fileOptions: { [entry.key]: checked } }),
          })),
          h('h4', { style: styles.groupHeading }, '写入类'),
          ...FILE_WRITE_OPTIONS.map(entry => h(CheckRow, {
            key: entry.key,
            label: entry.label,
            hint: entry.hint,
            checked: config.fileOptions[entry.key] === true,
            onChange: checked => save({ fileOptions: { [entry.key]: checked } }),
          })),
        ),

        h('section', { style: styles.section },
          h('h3', { style: styles.heading }, '人设管理'),
          h('p', { style: styles.hint }, '点击「编辑」展开该人设的提示词编辑框；内置人设可还原默认、可删除并在「已删除」区恢复，自定义人设可删除。所有人设走同一下拉列表。'),
          h('p', { style: styles.hint }, '「无」始终保留：它是本模式唯一的零提示词选项，删除后无法回到零开销的起点。删除内置人设不会丢弃你改过的提示词，恢复后编辑内容仍在。'),

          h('h4', { style: styles.groupHeading }, '内置人设'),
          ...liveBuiltins.flatMap(persona => {
            const editing = editorTarget && editorTarget.kind === 'builtin' && editorTarget.id === persona.id
            const removable = deletable.includes(persona.id)
            const row = h('div', { key: persona.id, style: styles.item },
              h('div', { style: { ...styles.item, alignItems: 'center', flex: 1 } },
                h('span', { style: styles.personaName }, persona.name),
                persona.id === 'none'
                  ? h('span', { style: styles.badge }, '固定为空')
                  : null,
                config.personaOverrides?.[persona.id] !== undefined
                  ? h('span', { style: styles.badge }, '已修改')
                  : null,
                persona.id === 'none'
                  ? null
                  : h('button', {
                    type: 'button', style: styles.button,
                    onClick: () => setEditorTarget(editing ? null : {
                      kind: 'builtin', id: persona.id, name: persona.name,
                    }),
                  }, '编辑'),
                removable
                  ? h('button', {
                    type: 'button', style: styles.button,
                    // The row is removed from the live list at once (the Host
                    // re-reads the roster), so the label must say where it went.
                    title: '从下拉列表移除；可在下方「已删除」区恢复',
                    onClick: () => saveDeleted([...deletedIds, persona.id]),
                  }, '删除')
                  : null,
              ),
            )
            if (!editing) return [row]
            return [row, h(PersonaEditor, {
              key: `editor-builtin-${persona.id}`,
              fieldPrefix: `tinychat-builtin-${persona.id}`,
              showName: false,
              initialName: persona.name,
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
            })]
          }),

          h('h4', { style: { ...styles.groupHeading, marginTop: 10 } }, '已删除的内置人设'),
          deadBuiltins.length === 0
            ? h('p', { style: styles.hint }, '没有已删除的内置人设。')
            : null,
          ...deadBuiltins.map(persona => h('div', { key: `deleted-${persona.id}`, style: styles.item },
            h('div', { style: { ...styles.item, alignItems: 'center', flex: 1 } },
              h('span', { style: styles.personaName }, persona.name),
              h('span', { style: styles.badge }, '已删除'),
              config.personaOverrides?.[persona.id] !== undefined
                ? h('span', { style: styles.badge }, '已修改')
                : null,
              h('button', {
                type: 'button', style: styles.button,
                onClick: () => saveDeleted(deletedIds.filter(id => id !== persona.id)),
              }, '恢复'),
            ),
          )),

          h('h4', { style: { ...styles.groupHeading, marginTop: 10 } }, '自定义人设'),
          config.customPersonas.length === 0 && !(editorTarget && editorTarget.kind === 'add')
            ? h('p', { style: styles.hint }, '还没有自定义人设。')
            : null,
          ...config.customPersonas.flatMap((persona, index) => {
            const editing = editorTarget && editorTarget.kind === 'custom' && editorTarget.index === index
            const row = h('div', { key: persona.id, style: styles.item },
              h('div', { style: { ...styles.item, alignItems: 'center', flex: 1 } },
                h('span', { style: styles.personaName }, persona.name),
                h('button', {
                  type: 'button', style: styles.button,
                  onClick: () => setEditorTarget(editing ? null : {
                    kind: 'custom', index, name: persona.name,
                  }),
                }, '编辑'),
                h('button', {
                  type: 'button', style: styles.button,
                  onClick: () => savePersonas(config.customPersonas.filter((_, position) => position !== index)),
                }, '删除'),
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
                if (name === '') return setError('人设名称不能为空')
                const next = [...config.customPersonas]
                next[index] = { ...next[index], name, text }
                savePersonas(next)
                setEditorTarget(null)
              },
              onCancel: () => setEditorTarget(null),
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
                if (name === '') return setError('人设名称不能为空')
                savePersonas([...config.customPersonas, {
                  id: `custom-${Date.now().toString(36)}`, name, text,
                }])
                setEditorTarget(null)
              },
              onCancel: () => setEditorTarget(null),
            })
            : h('button', {
              type: 'button', style: { ...styles.button, marginTop: 6 },
              onClick: () => setEditorTarget({ kind: 'add' }),
            }, '新增人设'),
        ),

        h('div', { style: styles.version }, `插件版本：微聊模式 v${config.version}`),
      )
    }

    // ── registration ─────────────────────────────────────────────────────────

    return {
      inject: ['slots'],
      apply(ctx) {
        // The composer toolbar, left of the permission control. `sessionId` and
        // `useSessions` come from the slot's standard props.
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'tinychat',
          order: 20,
        }, TinychatToolbar))

        // The settings page, after the shipped preset pages.
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'tinychat',
          order: 40,
          label: () => '微聊模式',
        }, TinychatSettings))
      },
    }
  },
})
