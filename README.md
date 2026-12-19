# 微聊模式（tinychat）

极低开销的 DSH chatbox 替代。注册 `tinychat`（微聊模式）预设，提供四个会话级工具开关、可切换与可删除的人设、环境信息控制与设置页。v1.2.0 适配 **DSH V0.3**（`engines.dsh: ^0.3.0-rc.4`，实测 `0.3.0-rc.4`）。用户介绍见 `docs/DETAIL.md`（英文 `docs/DETAIL.en.md`），设计依据见 `doc/设计方案.md`。

## 功能

- **四个会话级工具开关**：联网、文件、Bash、环境。变更于下一轮请求生效，历史轮次不被改写；状态按会话持久化在 profile 存储域，Host 重启后仍在。
  - 联网 → `web_search` / `web_fetch`
  - 文件 → `read` 固定可用；`read_image`、`glob`、`write`、`edit` 由设置页子项追加
  - Bash → `bash`（Windows 上为 `pwsh`）
  - 环境 → 按子项注入日期、星期、地点占位、设备信息
- **全关首轮零额外上下文**：不加载工具 Schema 或运行时上下文；`cua_run_code` 也不会泄漏。工具由预设作用域的动态根注册表在声明与调用两条路径上统一过滤。
- **工作区路径**：文件或 Bash 开关打开时注入一行 `Workspace root: "<path>".`，两者同开只注入一次。
- **人设**：无 / 助理（默认）/ 架构师 / 程序员 + 自定义人设，会话级切换。内置提示词可编辑、还原默认、删除与恢复；自定义人设可新增/编辑/删除。设置页均为内联表单。
- **AGENTS.md 双开关**：用户级与项目级读取均默认关闭，在「设置 → 微聊模式」中配置，**不再放在输入框工具栏**。设置对所有微聊模式会话生效，下一轮请求起按新设置读取；关闭时对应文件不读取、不注入，打开后由 DSH 原生 `@deepseek-ai/dsh-agent-instructions` 负责发现、字节预算与渲染。
- **预设说明**：`Agent 预设` 页面中的 tinychat 卡片带有「模式说明」与「如何使用」文案（DSH 原生只展示自定义预设的 `description`，完整内容悬停可见；详见 `doc/设计方案.md`）。

## 使用

1. 新建会话时选择「微聊模式」（或设置 → Agent 预设中设为默认）。
2. 输入框工具行出现四个图标开关（🌐 联网 / 📁 文件 / `>_` Bash / 🕐 环境）与人设下拉；鼠标悬停可见说明，点击切换，下一轮请求生效。
3. 设置 → 微聊模式：配置新建会话默认值、工具子项、人设、AGENTS.md 用户级/项目级读取（对所有会话生效）；页尾显示 `插件版本：微聊模式 v<版本号>`。

## 状态与持久化

| 数据 | 层级 | 位置 |
|---|---|---|
| 四个工具开关、人设选择 | 会话级 | profile 存储域 `tinychat` 的 `states` 表，每会话一条记录 |
| 新建会话默认值、AGENTS.md 开关（`agents`）、工具子项、自定义人设、内置人设覆盖（`personaOverrides`）、删除的内置人设（`deletedPersonas`） | profile 级 | `ctx.configEditor` 写入插件配置行 |

存储域不可用时会话开关退化为进程内存储；设置页配置仍持久化。

## AGENTS.md 实现要点

DSH 原生插件的 `dshHome` / `agentsHome` 取自进程环境，没有配置能单独关闭用户级链。本插件不声明 `agent-instructions` 预设行，而由宿主按会话挂载原生插件：

- 用户级关闭时，在 `isolate('fs')` 子上下文用 `fs` 代理隐藏两个用户级路径；
- 项目级关闭时传空候选列表；
- 两条都关闭时不挂载，零开销；
- 把开关对编码进 `maxSourceBytes`，使每个组合成为独立的 `workspaceBaselineIdentity`。

## 架构

- `lib/config.js`：纯配置/状态/人设/工具白名单/环境文本。
- `lib/state-store.js`：会话状态存储与异步存储域就绪处理。
- `lib/instructions.js`：按 profile 级 AGENTS.md 设置挂载/卸载原生指令插件。
- `lib/prompt.js`：人设、环境上下文、工作区路径与宿主目录行遮蔽。
- `lib/dsh-runtime.js`：通过 `profileContext.installAnchor` 定位运行中 DSH（环境变量仅测试回退）。
- `lib/tool-registry.js`：预设作用域动态工具根，实时调用 `tinychatPolicy` 过滤。
- `lib/index.js`：宿主编排、生命周期与 HTTP 路由。
- `lib/client.js`：浏览器工具栏与设置页。

## 测试

```bat
test\run-host-tests.cmd
test\run-agents-tests.cmd
```

宿主测试用真实 `dsh-system-prompt`、`dsh-tools`、`dsh-tool-registry-native`、`dsh-scope` 与插件动态根覆盖核心业务：首轮零开销、联网异步工具、文件子项、Bash/工作区路径、环境开关、人设覆盖/删除、会话状态优先、非 tinychat 隔离、设置局部写入，共 9 场景。`run-agents-tests` 用真实原生插件验证 AGENTS.md 默认关、全开、单链、设置页运行时切换、异预设隔离，共 5 场景。两组均在无 `DSH_INSTALL_DIR`、仅 `profileContext.installAnchor` 的桌面环境中运行。

无头浏览器测试（先启动 `dsh --profile web --no-open` 并设置 `DSH_WEB_TEST_TOKEN`，可用 `DSH_WEB_TEST_BASE`、`DSH_CHROMIUM` 覆盖）：

- `headless-toolbar-test.mjs`：四工具开关、人设下拉、图标/提示/宽度/点击翻转。
- `headless-settings-test.mjs`：环境/文件子项持久化。
- `headless-personas-test.mjs`：人设编辑、覆盖/还原、自定义新增/删除、版本号。
- `headless-agents-settings-test.mjs`：AGENTS.md 仅在设置页配置并持久化；`Agent 预设` 卡片含「模式说明」「如何使用」。
- `headless-chat-token-test.mjs`：真实对话用例，全关首轮发送「只回答：OK」，断言回复完成且总 token 用量 ≤ 64（实测约 9）。

## 已知限制

- 仅支持 DSH V0.3（`engines.dsh: ^0.3.0-rc.4`）；不兼容 DSH 0.2.x。
- DSH 0.3 的 `Agent 预设` 页面仅为内置预设提供独立的「模式说明/如何使用」弹窗；自定义预设只能展示 `description`，因此 tinychat 的说明写在预设描述中（卡片最多显示四行，悬停可看全文）。
- `read_image` 仅读取会话工作区内的图片路径，识图依赖 profile 的视觉桥接插件。
- 目录列表子项映射到 `glob`（DSH 没有原生 `list` 工具）。
- 关闭 AGENTS.md 开关只阻止后续注入；已写入历史的注入消息不会撤回。
- 旧版本保存的会话记录中残留的 AGENTS 字段会被忽略，不影响使用。

详见 `doc/设计方案.md`。
