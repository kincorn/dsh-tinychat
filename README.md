# 微聊模式（tinychat）

极低开销的 DSH chatbox 替代。注册 `tinychat`（微聊模式）预设，提供六个会话级开关、可切换与可删除的人设、环境信息控制与设置页。用户向介绍见 `docs/DETAIL.md`（英文 `docs/DETAIL.en.md`），设计依据见 `doc/设计方案.md`。

## 功能

- **四个会话级工具开关**：联网、文件、Bash、环境。变更于**下一轮请求**生效，历史轮次不被改写。开关状态按会话持久化在 profile 的存储域中，Host 重启后仍在。
- **工具按需暴露**（开关关闭时对应工具完全不进入请求）：
  - 联网 → `web_search` / `web_fetch`
  - 文件 → `read` 固定可用；`read_image`、`glob`（目录列表子项）、`write`、`edit` 由设置页子项追加
  - Bash → `bash`（Windows 上为 `pwsh`）
- **工作区路径**：文件或 Bash 开关打开时注入一行 `Workspace root: "<path>".`，两者同开只注入一次。
- **环境**：关闭时压制所有可选运行时上下文（时间戳快照、harness checkout 路径、GUI URL）；打开后按子项注入紧凑日期行、星期、地点占位、设备信息。
- **人设**：无 / 助理（默认）/ 架构师 / 程序员 + 自定义人设，会话级切换，取值为系统提示词的全部内容（人设为「无」时系统提示词为空）。**内置人设提示词可修改并还原默认**；除「无」外的内置人设可**删除并在「已删除」区恢复**（删除不销毁已改提示词，指向被删人设的会话回退为「无」）；自定义人设可新增/编辑/删除。设置页均为内联表单，无需浏览器弹窗。
- **AGENTS.md 双开关**（v1.0.6，默认全关）：用户级（`$DSH_HOME/AGENTS.md` + `$DSH_AGENTS_HOME/AGENTS.md`）与项目级（项目根到会话工作目录逐层）各一个会话级开关。关闭时该链完全不读取、不注入；打开后仍由 DSH 原生 `@deepseek-ai/dsh-agent-instructions` 负责发现、字节预算与渲染。实现方式见「实现要点」。
- **仅对 `tinychat` 生效**：所有人设、工具限制、上下文过滤、AGENTS.md 挂载都注册在目标 Agent 自己的 Cordis 作用域内，其他预设不受影响。

## 使用

1. 新建会话时选择「微聊模式」（或设置 → Agent 预设中设为默认）。
2. 输入框工具行出现六个图标开关（🌐 联网 / 📁 文件 / `>_` Bash / 🕐 环境 / 📄+人 用户级 AGENTS.md / 📄 项目级 AGENTS.md）与人设下拉（如 `[助理 ▾]`）；鼠标悬停开关可见「中文标题：说明」提示词，点击即时切换、下一轮请求生效。
3. 设置 → 微聊模式：配置新建会话默认值、AGENTS.md 默认值、环境子项、文件子项与人设管理（点击某人设的「编辑」后编辑框直接展开在该行下方并预填当前提示词；内置人设可还原默认、删除/恢复，可新增自定义人设）；页尾显示 `插件版本：微聊模式 v<版本号>`。

## 状态与持久化

| 数据 | 层级 | 位置 |
|---|---|---|
| 四个工具开关、两个 AGENTS.md 开关、人设选择 | 会话级 | profile 存储域 `tinychat` 的 `states` 表，每会话一条记录 |
| 新建会话默认值、AGENTS.md 默认值（`agents`）、子项、自定义人设、内置人设提示词覆盖（`personaOverrides`）、删除的内置人设（`deletedPersonas`） | profile 级 | `ctx.configEditor` 写入插件配置行 |

存储域不可用的启动方式下，会话开关退化为进程内存储（本进程有效，重启回到默认值），设置页配置仍持久化。

## 实现要点：AGENTS.md 为什么由宿主按会话挂载

原生插件的配置只有 `maxBytes`、`projectRootMarkers`、`instructionFileCandidates`、`localInstructionFileCandidates`；它的 `dshHome` / `agentsHome` 直接取自进程环境，**没有任何配置能单独关掉用户级链**（`maxBytes: 0` 会把两条链一起关）。因此：

1. 预设行不再声明 `agent-instructions`；
2. 宿主半边在会话进入 tinychat 组合时，按开关状态挂载运行中 DSH 安装里的同一份包：用户级关闭时在 `isolate('fs')` 的子上下文提供 `fs` 代理，把两个用户级路径映射为不可 `stat` 的 identity；项目级关闭时传空候选列表；
3. 两条都关闭时不挂载，零开销；
4. 开关对编码进 `maxSourceBytes`，使每个组合成为独立的 `workspaceBaselineIdentity`——否则只打开用户级时标识不变，原生会认为旧基线仍有效而静默跳过。

## 测试

```bat
test\run-host-tests.cmd
test\run-agents-tests.cmd
```

前者用真实的 `dsh-system-prompt`、`dsh-tools`、`dsh-scope`、`dsh-tool-executor-native` 组装最小 Host，断言模型真正收到的内容，覆盖首轮零开销、四个工具开关、文件子项组合、环境子项、工作区路径去重、人设遮蔽、人设删除/恢复、AGENTS.md 会话级状态、非 tinychat 预设不受影响、设置页顺序写入持久化，共 25 场景。

后者专门验证 AGENTS.md 双开关：用**真实**的 `@deepseek-ai/dsh-agent-instructions` 跑四条象限、基线不重复注入、运行时反复 off/on、记录优先于 profile 默认、异预设隔离，共 8 场景。

无头浏览器验证见 `test\headless-settings-test.mjs`（设置页勾选与持久化）、`test\headless-toolbar-test.mjs`（图标工具栏：六开关数量/顺序、空文本、单 SVG、提示词、可访问性、宽度、点击翻转、浅/深色截图）、`test\headless-personas-test.mjs`（人设管理：覆盖/还原、新增/删除自定义人设、版本号、无原生弹窗）与 `test\headless-agents-test.mjs`（v1.0.6：AGENTS.md 分区与默认关、删除/恢复内置人设、工具栏六开关与点击写会话状态）。都需先启动 `dsh --profile web --no-open`，并通过 `DSH_WEB_TEST_TOKEN` 传入启动日志中的 token；另支持 `DSH_WEB_TEST_BASE` 与 `DSH_CHROMIUM` 覆盖默认值。测试结束会恢复原始配置、自建会话再切回标准模式，不污染用户 profile。

## 已知限制

- `read_image` 仅读取会话工作区内的图片路径；模型能否识图取决于 profile 是否配置了视觉桥接插件。
- DSH 没有原生 `list` 工具，目录列表子项映射到 `glob`。
- `time-context` 未挂载到本预设；时间戳由环境开关经 `systemPrompt.context()` 注入，以免每步注入消息破坏首轮零开销、并在开关关闭后继续注入。
- 关闭 AGENTS.md 开关只阻止**后续**注入；已写入会话历史的注入消息不可回溯删除（与 DSH 原生行为一致）。
- 若 DSH 未来重命名原生插件的用户级文件名或改用非 `fs` 读取，`fs` 代理将失去作用；届时开关会退化为「不隐藏」，设置页文案已说明其语义，不会误报成功。
- profile 的 `cordis.patch.yml` 若已有 `- id: tinychat` 配置行，其 `config` 会覆盖本 bundle 的默认值（profile 层优先级更高）。

详见 `doc/设计方案.md`。