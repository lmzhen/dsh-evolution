# B8 设计：命令/UI/i18n/client 单源

- 日期：2026-11-30
- 状态：P1-1/P1-2 已关闭（命令输出全走 catalog、fallback 单源）；UI 截图/8 语快照待续
- 范围：21 的 B8（P1-10/11/18 + P2）
- 不变量：一套 command fallback；人类输出统一 locale 出口；client-kit 收编纯函数；8 语言 catalog 不重做。

## 1. 现状

- `evolution-commands/command-catalog.ts` 与 `command-fallback.ts` 已是 command surface/fallback 的单一来源；UI 侧已有 `fallbacks.generated.ts`；
- host 人输出有 `host-locale.ts` 统一出口，但源码仍有大量中文硬编码；
- `client-kit` 已有 locale seam、TOKENS、workbench/panel；
- `evolution-ui` 有 `settings-locale-fallback` 等生成/字典机制；
- 8 语言 catalog 生成链已在。

审计问题：

- 部分面板/health 仍可能自写 fallback 表；
- 中文硬编码在 `skill-usage`、`tool-skill-manage`、`evolution-commands`、`evolution-ui` 等 UI/错误文案里；
- `zh/en/ja` 快捷常量与生成字典存在双口径；
- core 纯函数与 client-kit 同名小函数重复；
- 未做 8 语言命令输出快照/UI 真机截图。

## 1.1 已实施（2026-11-30）

- 删除 `evolution-merge-ui/src/client/fallbacks.ts`；
- merge 面板 fallback 改为从 client-kit 生成的 `FALLBACKS.merge.command` 派生；
- merge-ui `messages.ts` 删除 `zh/en/ja` 快捷常量，测试改用 `dictionaries[locale]`；
- merge fallback 的 doctor 入口补进 `COMMAND_FALLBACKS.merge`，生成表统一；
- `panel.client.spec.ts` 13/13 通过。
- skill-health / history / settings 的 `zh/en/ja` 快捷常量删除，测试改用 `dictionaries[locale]`；
- gate 增加“不得保留 locale 快捷常量”检查。
- `verify-io-single-default` 增加“UI 不得保留静态 fallback 表”检查。

## 1.2 已实施（2026-11-30）

- `packages/scripts/hardcoded-copy-baseline.json` 固化当前 1222 条中文文案；
- `verify-io-single-default` 扫描非 generated/locale/test 源码，新增中文文案即红；
- 删除已有条目允许，门禁只减不增。

## 1.3 命令输出 locale 化（2026-11-30）

- `host.commands.json` 增至 **270 key × 8 locale**（新增 194 条，`{slot}` 逐 locale 对拍）；
- `gen-host-commands --strict --check`、`verify-i18n`、`verify-command-table` 全绿；
- `doctor-view` 删四张中文表，facts/runtime/install form 全走 catalog；
- `index.ts` / params / handlers 人类输出改 `hostCommandText`；
- 全角冒号改为 `doctor.factLine`/`doctor.runtimeDetail` key；
- `evolution-commands` CI-only 套件 **178/178**；
- 剩余中文：`migration.ts` 启动日志、`preset-source.ts` 不渲染文案、doctor 报告英文 findings（翻译 pass 留后续）。

## 1.4 fresh web profile 真机验收（2026-11-30）

- lab profile：`D:\dsh-homes\lab-b9\profiles\b9`，依赖从 overlay `dist` 的 20 个 tarball 安装；DSH 0.2.2-rc.5；
- 模型：DeepSeek-V4.1-Flash（API key 来源为现有 credentials，未改模型/种子/降级）；
- merge 模型根：`D:/dsh/skill-merge/models`，通过 profile `evolution-merge` config 配置；
- `/evolution merge scan` 成功启动并 settled：runId `9b19e7a4…`，`phase=settled`、`stopReason=completed`、`pairCount=0`（fresh lab 技能库为空），`reportRef` 已写 reports；
- 会话：`hi` 正常返回；`/evolution doctor`、`/evolution merge doctor` 在 UI 渲染为 `evolution · 诊断/state` 行；
- 截图：`D:\dsh\_lab\b9-session.png`、`b9-merge-doctor.png`、`b9-plugin-page.png`、`b9-plugin-detail.png`；
- 插件页（`evidence/b9-plugin-page.png`）：`能力进化插件 v0.61.3`、`@lmzhen/dsh-evolution-all`、32 个组件 / 31 运行 / 1 停用，toggle 开启；
- 插件详情（`evidence/b9-plugin-detail.png`）：中文说明、`/evolution pending|doctor|maintain|curator` 入口、设置入口说明均正常渲染；
- 发现的 fresh-profile P1：
  1. 平台 `ctx.fs` 默认 workspace-write sandbox 拒绝写 `$DSH_HOME/evolution/merge/...` → B3 已 supersede 为 io-node 唯一 default；
  2. fresh profile 无 merge 目录时 `normalizePairLedger` 先读 v3 再 bootstrap → 已修，新增 fresh-profile 测试。

## 2. 目标

### 2.1 command fallback 单源

- 唯一来源：`CommandDef.fallback` → `command-catalog.ts` → 生成的 `fallbacks.generated.ts`；
- 面板/health 删本地 fallback 表；
- gate：扫描 UI 包内的 `fallback` 常量，只允许 `generated/`。

### 2.2 locale 出口

- 人类输出只走：
  - host 命令：`hostCommandText` / `hostErrorText`；
  - UI：`bindLocale`/`t`；
- 禁止在输出路径直接拼中文；扫描规则：
  - 排除注释/locale/generated/test；
  - 命中即红或 allowlist 只减。
- 删除 `zh/en/ja` 快捷常量；从生成字典按 locale 取。
- 8 语言 catalog 生成链保留，不重做 i18n。

### 2.3 client-kit 收编

- `client-kit` 从 core 导入纯函数：
  - data-table/format/merge-count/presentation 等；
  - `EmptyState`/`renderMarkdown` 单源；
- core 与 UI 同源，不复制实现；
- gate：同名小函数扫描，client-kit 不得再定义 core 已有实现。

### 2.4 UI

- 主面板、设置、merge 面板：
  - 常用项优先；
  - 无冗余标签/装饰；
  - 版本/用途摘要可见；
- 真机截图：web profile 主面板 + 设置 + merge。

## 3. 影响文件

- `evolution-commands/src/command-catalog.ts`、`command-fallback.ts`、`host-locale.ts`；
- `evolution-ui/src/fallbacks*.ts`、`states.generated.ts`、`settings-*`；
- `evolution-client-kit/src/*`；
- `evolution-merge-ui/src/Panel.ts`、`fallbacks.ts`；
- `evolution-skill-health/src/routes.ts`；
- locale catalogs / generators；
- tests: command fallback 对拍、8 语言输出快照、同名函数扫描、UI 截图。

## 4. 失败负例

| 场景 | 期望 |
|---|---|
| 面板自写 fallback | gate 红 |
| 输出路径硬编码中文 | scan 红 |
| client-kit 复制 core 函数 | gate 红 |
| 缺失 locale key | 回退 en，不显示 key |
| UI 主路径不可用 | 截图验收失败 |

## 5. 回退

- 先加扫描 allowlist，只减不增；
- locale 改造按包分批，每批保持英文/中文输出等价；
- fallback 生成器保留旧输出，回退生成即可。

## 6. 验收

- fallback 单一来源对拍；
- 8 语言命令输出快照；
- 同名函数扫描；
- 主面板/设置/merge 真机截图；
- fast/full lane 绿，独立复核 P0/P1=0。
