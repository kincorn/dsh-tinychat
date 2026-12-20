本项目为 DSH 插件，提供一个零额外开销的聊天模式，用户可灵活开启联网、文件、命令等工具，预设多角色系统提示词。

项目重要文档：

- `doc/设计方案.md` ：与项目代码保持一致的设计文档
- `doc/开发日志.md` ：本项目开发历程的接要
- `doc/history`：历次开发迭代详情目录
- `doc/版本发布说明.md` ：后续版本的提交、tag、npm 发布与 dsh-market 同步操作指南（发布前先读）
- `.agents/skills/release-tinychat/SKILL.md` ：自动发版 skill（日常发版入口，使用 `scripts/release.mjs`）

## 开发规程

测试验证规范：

- 使用无头浏览器，在 web profile 中测试
- 小版本开发只需要运行相关测试用例，大版本需要运行所有测试用例

每次迭代开发完成且测试通过后，都应该：

- 如果涉及到功能或业务变更，应更新到 `设计方案.md`
- 把本次开发过程总结为一个md文档，存放在 `doc/history` 目录，文件命名格式：“版本号-一句话概要”，同时总结百字摘要放在 `开发日志.md` 中
- 除非有明确指令，不要修改插件和预设的简介文本

## 开发环境与测试边界

- 允许读取 DSH 安装目录与 profile 目录，用于确认插件 API 和机制。
- 允许将本插件安装/链接到 DSH 的插件目录进行测试，但只允许写本插件相关的条目，不得改动其他插件的配置。
- 允许执行安装、构建、类型检查类命令；不得执行会修改 DSH 全局配置、删除用户数据、或影响其他预设的命令。
- 涉及 `~/.dsh/` 下非本插件路径的写操作，先说明目的再执行。

## 代码提交

- 本项目托管地址： https://github.com/kincorn/dsh-tinychat
- 本机已安装 GitHub CLI，且已登录
- 发布新版本时**执行项目级 skill `release-tinychat`**：先调用 `skill` 工具加载 `.agents/skills/release-tinychat/SKILL.md`，再按 skill 用 `node scripts/release.mjs prepare ...` 与 `node scripts/release.mjs publish` 完成；不要手动逐步发版。
- 只有在自动脚本失败需要排障时，才查阅 `doc/版本发布说明.md`；release skill 会自动测试、提交、打并推送 `vX.Y.Z` tag、触发 npm Trusted Publishing 工作流并验证实装。
