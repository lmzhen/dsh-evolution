# 0.72.1 公共 npm 新装真机记录

日期：2026-12-20（Asia/Shanghai）。被测版本：公共 npm `0.72.1`（`@lmzhen/dsh-evolution`、`@lmzhen/dsh-evolution-all`、`@lmzhen/dsh-evolution-host`）。

> 说明：这是 0.72.1 发布完成后的真机记录。0.72.1 的视觉目标是当时记录的 `v0.71.1`；之后用户纠偏指出原界面是 `v0.69.1` 的右上角子界面模式，新目标设计见 [audits/0.72.2-ui-redesign](../0.72.2-ui-redesign/DESIGN.md)。两份记录互不覆盖。

## 全新安装

环境：Node `v26.4.0`、真实全局 DSH `0.3.0-rc.2`、pnpm `11.17.0`。两个完全新建的隔离 home，各自独立 pnpm store，只使用 `https://registry.npmjs.org/`：

| 形态 | 命令（摘要） | 结果 |
|---|---|---|
| all | `dsh plugin --profile web add '@lmzhen/dsh-evolution-all@0.72.1' --save-exact --registry=https://registry.npmjs.org/ --store-dir=...` | exit 0；resolved 9 / reused 0 / downloaded 9 / added 9；profile 依赖 `@lmzhen/dsh-evolution-all 0.72.1` |
| host | `dsh plugin --profile web add '@lmzhen/dsh-evolution-host@0.72.1' --save-exact --registry=https://registry.npmjs.org/ --store-dir=...` | exit 0；resolved 9 / reused 0 / downloaded 9 / added 9；profile 依赖 `@lmzhen/dsh-evolution-host 0.72.1` |

安装后的 `node_modules/@lmzhen` 实际 manifest：all home = `dsh-evolution 0.72.1` + `dsh-evolution-all 0.72.1`；host home = `dsh-evolution 0.72.1` + `dsh-evolution-host 0.72.1`。日志在 lab `D:\dsh\_lab\evolution-1.0\r88-public-0721\logs\all-add.log`、`host-add.log`。

## 启动、配置与只读 API

- all 实例：`node <dsh>/lib/bin.js --profile web --port 3265 --no-open`，启动日志仅一行 token URL，无 warning/error；`/?token=` 返回 303，带 cookie 的 `/` 返回 200。
- host 实例：同法在 3266 启动，日志无 warning/error；`/?token=` 303、`/` 200。
- composed config（`--dump-config`，真实 0.72.1 安装）：
  - all：12 rows = `runtime, memory, skills, skill-authoring, skill-search, skill-health, review, evolution-approval, curator, merge, maintenance, ui`；bareRoots 1；loadsClient true。
  - host：8 rows = `runtime, memory, skills, review, evolution-approval, curator, merge, maintenance`；bareRoots 0；loadsClient false。
- 两套实例各自对 8 个只读 query 发真实 HTTP 请求：`overview`, `doctor.view`, `params.view`, `review.view`, `curator.view`, `maintenance.view`, `merge.view`, `skillHealth.rows`，全部 HTTP 200 / `ok:true`。详见 `evidence/0.72.1-boot-api.json` 与 `evidence/0.72.1-fresh-profile.json`。

## 真实浏览器（all 形态）

工具：Chrome `157.0.8103.81` headless + CDP，1440×900，浅色，中文。先用真实指针关闭平台自带的预览/登录 onboarding，再操作能力进化。

- 从平台侧栏「能力进化」进入，左侧 10 个导航（总览、技能整理、记忆、复核、待我确认、合并建议、整理、维护、健康检查、诊断与参数）逐一点击并渲染；新装空库显示各自空态。
- 通过平台账号菜单 → 设置 → 能力进化 tab 打开插件设置页：实际渲染 8 张卡 / 44 字段，版本行显示 `0.72.1`，4 个未接入字段 `disabled=true`。
- 浏览器诊断：console errors `[]`、exceptions `[]`、failed requests `[]`、HTTP 错误 `[]`。
- 完整 capture 与 25 张截图在 [screenshots/public-npm-fresh](screenshots/public-npm-fresh)（含 `capture.json`、`capture.log`）。

关键截图：总览 [01-overview.png](screenshots/public-npm-fresh/01-overview.png)、技能 [02-skills.png](screenshots/public-npm-fresh/02-skills.png)、记忆 [03-memory.png](screenshots/public-npm-fresh/03-memory.png)、设置 [20-settings-top.png](screenshots/public-npm-fresh/20-settings-top.png)、未接入字段所在卡 [22-settings-card.png](screenshots/public-npm-fresh/22-settings-card.png)。

说明：本次公共新装为空 home，截图中技能列表没有 seeded lab 里的 `r20-demo` 长描述；长描述折叠/展开、有数据总览、token/char 记忆行等对照证据来自 [audits/0.72.1-ui-restoration/ACCEPTANCE.md](../0.72.1-ui-restoration/ACCEPTANCE.md) 的真实候选/旧版 seeded 对照。host 形态本轮验证配置/启动/API，不重复拍浏览器空白页。

## 字节与 provenance 复核

- CI `evolution-dist`（artifact `17367615725`，zip 941493 B，SHA-256 `8bce087d…0c01`）下载解压后三包：runtime `931085 B` / `d2b4eef6…61ce`；all `4984 B` / `c1dd58cb…6059`；host `3929 B` / `e6a052b7…664b74`。
- 公共 npm 实际下载三包与 CI 工件逐包相同；registry `dist.integrity`、`dist.shasum` 校验全部 ok；三包 `dist-tags.latest` = `0.72.1`，均带 npm publish / SLSA provenance v1 attestations。
- 官方 G09（`verify-published.mjs`）exit 0、violations 0、cannotDecide 0、rehearsal false；报告 `evidence/0.72.1-g09-public.json`。

## 限制

- 0.72.1 不声称独立七轴 review receipt；不把 0.71.1/0.72.0 历史 receipt 冒充本版本。
- 本记录不改变已发布 tag/工件；不回写 0.72.0 历史证据。
