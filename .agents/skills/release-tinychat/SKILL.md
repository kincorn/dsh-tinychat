---
name: release-tinychat
description: 自动发布 dsh-tinychat 新版本（发版 / 发布新版本 / 发布 npm / release / publish）。同步版本号与发布文档，运行包、宿主与无头 UI 测试，提交并打 tag，推送 GitHub，触发 npm Trusted Publishing 工作流并生成带 tgz 附件的 GitHub Release，校验 registry、Release 与一次性 DSH profile 实装。
---

# 发布 dsh-tinychat

统一入口是 `node scripts/release.mjs`。正常发版只用脚本；不要逐步手跑文档里的长流程，也不要读取整份发布文档。只在脚本失败需要排障时读 `doc/版本发布说明.md` 的错误段。

## 快速路径

1. **确定版本**：根据用户请求和最近提交选择 `patch` / `minor` / `major`（或明确的 `x.y.z`）。只读：
   ```powershell
   git status --short
   git log -5 --oneline
   ```
   用一两句话概括本版改动，作为 `--title`（文件名用）与 `--summary`（开发日志摘要）。

2. **同步版本与发布文档**：
   ```powershell
   node scripts/release.mjs prepare <patch|minor|major|x.y.z> --title "<一句话概要>" --summary "<本版摘要>"
   ```
   脚本会更新 `package.json`、`lib/client.js` 的 `PLUGIN_VERSION`、无头测试版本断言、设计方案版本行，新建 `doc/history/vX.Y.Z <概要>.md` 并插入 `doc/开发日志.md`。只检查生成结果，不必复述全文；若摘要不准确，仅最小修改生成的摘要。

3. **自动发布**（用户已要求发版，此步骤已获授权）：
   ```powershell
   node scripts/release.mjs publish
   ```
    默认依次执行：`npm test` → Windows 宿主测试 → 7 套无头 UI 测试 → `git add/commit` → annotated tag → push `main` 与 tag → 触发 `publish.yml`（npm Trusted Publishing + 生成带 `dsh-tinychat-X.Y.Z.tgz` 附件与本版历史说明的 GitHub Release）→ 等待 GitHub Actions → 等待 npm 自动审核与 `latest` → 下载 tarball 校验 SHA-1/SHA-512 并校验 GitHub Release 附件 → 创建 `tinychat-release-*` 一次性 profile 安装 npm 包并跑工具栏测试 → 停止服务并删除该 profile。成功以 `RELEASE_OK` 结束。

   运行 `publish` 前若尚未说明，用一句话告知用户：脚本会创建并清理 `~/.dsh/profiles/tinychat-release-*` 一次性 profile 做 npm 实装验证。

4. **回报**：成功后只报告版本与 npm 链接、tag、GitHub Release 链接、workflow 链接、实装校验结果；失败时只看并转述 `[release] ERROR` 末尾的错误块与下一步处理。

## 参数与恢复

- `--dry-run`：仅打印计划，不改文件、不提交、不发布。
- `node scripts/release.mjs test [--quick]`：只跑测试，不改 Git 也不发布，适合提交前验证。
- `--quick`：只跑 `npm test`，跳过宿主和无头 UI 测试；仅用于确认没有运行时/UI 变化的发布。
- `--skip-install`：跳过发行后的临时 profile 实装验证；除非本机 DSH 不可用，否则不建议使用。
- `--wait-minutes N`：等待 npm 自动审核的最长时间（默认 20 分钟）。
- `--resume`：仅在**代码已提交、tag 已推送**，而工作流/registry/实装验证失败后使用；要求工作区干净且 HEAD 就是该 tag。若需要改代码，必须 `prepare` 新版本重新发布，不能移动已推送的 tag。

`publish` 会把当前工作区改动一起提交。运行前务必看 `git status --short`，确保没有无关或敏感文件；不要丢弃用户已有改动。测试失败时脚本不会提交或打 tag。

## 关键约束

- 发布只走 `.github/workflows/publish.yml` + npm Trusted Publishing（OIDC 短期凭据），**不要**执行本机 `npm publish`、不要创建或索要长期 npm token，也不要把 token 写进输出。
- 前置条件：`gh` 已登录 `kincorn`、仓库为 `kincorn/dsh-tinychat`、npm 包的 Trusted Publisher 绑定有效（GitHub Actions、workflow `publish.yml`、允许 `npm publish`）。新建绑定须在 2 天内成功发布一次，否则过期需在 npm 网页重建。
- tag 为 `vX.Y.Z`，已推送的 tag 不可移动/重写；npm 版本发布后不可覆盖，内容有误只能发新 patch 版本。
- `prepare` 不是幂等的：若目标 tag 或历史文档已存在会报错；需要重新生成时先确认未被使用，不要暴力覆盖。
- 正常新版本**不需要**向 dsh-market 或 awesome-dsh-plugin 再提 PR，目录会自动关联 npm；只有首次收录或仓库地址、描述、分类、图标路径等条目信息变化时才更新 `awesome-dsh-plugin/awesome-dsh-plugin` 的 YAML。
- 中断后若残留 `tinychat-release-*` 临时 profile，确认不是正在运行的验证后手动删除；不要删除其他 profile。
