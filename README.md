# 微聊模式（tinychat）

极低开销的 DSH chatbox 替代。注册 `tinychat`（微聊模式）预设，提供四个会话级开关、可切换人设、环境信息控制与设置页。用户向介绍见 `docs/DETAIL.md`（英文 `docs/DETAIL.en.md`），设计依据见 `doc/设计方案.md`。

## 功能

- **四个会话级开关**：联网、文件、Bash、环境。变更于**下一轮请求**生效，历史轮次不被改写。开关状态按会话持久化在 profile 的存储域中，Host 重启后仍在。
- **工具按需暴露**（开关关闭时对应工具完全不进入请求）：
  - 联网 → `web_search` / `web_fetch`
  - 文件 → `read` 固定可用；`read_image`、`glob`（目录列表子项）、`write`、`edit` 由设置页子项追加
  - Bash → `bash`（Windows 上为 `pwsh`）
- **工作区路径**：文件或 Bash 开关打开时注入一行 `Workspace root: "<path>".`，两者同开只注入一次。
- **环境**：关闭时压制所有可选运行时上下文（时间戳快照、harness checkout 路径、GUI URL）；打开后按子项注入紧凑日期行、星期、地点占位、设备信息。
- **人设**：无 / 助理（默认）/ 架构师 / 程序员 + 自定义人设，会话级切换，取值为系统提示词的全部内容（人设为「无」时系统提示词为空）。**内置人设提示词可修改并还原默认**，自定义人设可新增/编辑/删除；设置页均为内联表单，无需浏览器弹窗。
- **AGENTS.md**：完全遵循 DSH 原生 `@deepseek-ai/dsh-agent-instructions` 机制，预设中显式启用；本插件不实现读取，也不提供开关。
- **仅对 `tinychat` 生效**：所有人设、工具限制、上下文过滤都注册在目标 Agent 自己的 Cordis 作用域内，其他预设不受影响。

## 使用

1. 新建会话时选择「微聊模式」（或设置 → Agent 预设中设为默认）。
2. 输入框工具行出现四个图标开关（🌐 联网 / 📁 文件 / `>_` Bash / 🕐 环境）与人设下拉（如 `[助理 ▾]`）；鼠标悬停开关可见「中文标题：说明」提示词，点击即时切换、下一轮请求生效。
3. 设置 → 微聊模式：配置新建会话默认值、环境子项、文件子项与人设管理（点击某人设的「编辑」后编辑框直接展开在该行下方并预填当前提示词；内置人设可还原默认，可新增自定义人设）；页尾显示 `插件版本：微聊模式 v<版本号>`。

## 状态与持久化

| 数据 | 层级 | 位置 |
|---|---|---|
| 四个开关、人设选择 | 会话级 | profile 存储域 `tinychat` 的 `states` 表，每会话一条记录 |
| 新建会话默认值、子项、自定义人设、内置人设提示词覆盖（`personaOverrides`） | profile 级 | `ctx.configEditor` 写入插件配置行 |

存储域不可用的启动方式下，会话开关退化为进程内存储（本进程有效，重启回到默认值），设置页配置仍持久化。

## 测试

```bat
test\run-host-tests.cmd
```

用真实的 `dsh-system-prompt`、`dsh-tools`、`dsh-scope`、`dsh-tool-executor-native` 组装一个最小 Host，挂载本插件的宿主行，然后断言模型真正收到的内容：系统提示词、运行时上下文、可见工具名。覆盖首轮零开销、四个开关、文件子项组合、环境子项、工作区路径去重、人设遮蔽、非 tinychat 预设不受影响、设置页顺序写入持久化，共 21 场景 / 71 项断言。

无头浏览器验证见 `test\headless-settings-test.mjs`（设置页勾选与持久化）、`test\headless-toolbar-test.mjs`（v1.0.3 图标工具栏：开关数量、空文本、单 SVG、提示词、可访问性、宽度、点击翻转、浅/深色截图）和 `test\headless-personas-test.mjs`（v1.0.4 人设管理：内置人设提示词覆盖/还原、新增/删除自定义人设、版本号显示、无原生弹窗）。都需先启动 `dsh --profile web --no-open`，并通过 `DSH_WEB_TEST_TOKEN` 传入启动日志中的 token；另支持 `DSH_WEB_TEST_BASE` 与 `DSH_CHROMIUM` 覆盖默认值。测试结束会恢复原始配置、自建会话再切回标准模式，不污染用户 profile。

## 已知限制

- `read_image` 仅读取会话工作区内的图片路径；模型能否识图取决于 profile 是否配置了视觉桥接插件。
- DSH 没有原生 `list` 工具，目录列表子项映射到 `glob`。
- `time-context` 未挂载到本预设；时间戳由环境开关经 `systemPrompt.context()` 注入，以免每步注入消息破坏首轮零开销、并在开关关闭后继续注入。
- profile 的 `cordis.patch.yml` 若已有 `- id: tinychat` 配置行，其 `config` 会覆盖本 bundle 的默认值（profile 层优先级更高）。

详见 `doc/设计方案.md`。
