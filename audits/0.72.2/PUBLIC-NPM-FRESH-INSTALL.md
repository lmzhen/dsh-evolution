# 公共 npm 0.72.2 新装真机验收

日期：2026-12-20。目标：从 `https://registry.npmjs.org` 全新安装已发布 `0.72.2`，在隔离 home 与真实 Chrome 中验证启动、API、十页工作台与设置，并完成 G09 字节对账。实验目录：`D:\dsh\_lab\evolution-1.0\r93-public-0722`（下称 `lab`），仓库 `D:\dsh\dsh-evolution-1.0`。

## 1. 安装（fresh home / 独立 store）

- 环境：Node `v26.4.0`、DSH `0.3.0-rc.2`（`C:\Users\limengzhen\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\lib\bin.js`）、pnpm `11.17.0`。
- `lab/home-all`：`DSH_HOME=lab/home-all node <dsh bin> --profile web --dump-config` 初始化后，`node <dsh bin> plugin --profile web add @lmzhen/dsh-evolution-all@0.72.2 --save-exact --store-dir lab/pnpm-store-all`。exit 0；`reused 0 / downloaded 9 / added 9`；输出含 pnpm peer 提示 `[WARN] Issues with peer dependencies found`（见 §6 限制）；日志 `lab/logs/all-add.log`。
- `lab/home-host`：同法安装 `@lmzhen/dsh-evolution-host@0.72.2`（独立 `pnpm-store-host`）。exit 0；`reused 0 / downloaded 9 / added 9`；同样有 pnpm peer 提示；日志 `lab/logs/host-add.log`。
- 安装结果：两个 home 的 runtime `package.json` 均为 `0.72.2`；`pnpm-lock.yaml` 中三包 integrity 与公共 npm 元数据一致：
  - runtime `sha512-0LxsPmfo1+G+wJ3lkkUzWz5RP8u5C1Rdo5LQDL98yWX/LDm7ELYVuv+Q5hhIptY1HdWC2X/WqrUC5So1MGyuRg==`
  - all `sha512-lujGK9jPkTFtXo7hg/1BD3ZYpG7dVXBGsVIxGHzyPBgZxfugvkpME+2G5E7PwJ36yeo+NZz6wrLLxH6tdc2P6A==`
  - host `sha512-ZGHRyklGabn28+FGW8pcx5IK6uRE/5uQXcjULraHt4YBSEWg0+SioE9KsxuZCAZM2wpxsnqAuVmudHw6QqR4xQ==`

## 2. 真实宿主启动与只读 API

- all：`DSH_HOME=lab/home-all node <dsh bin> --profile web --port 3272 --no-open` → 启动日志 1 行 `dsh web: http://127.0.0.1:3272/?token=…`，无 warning/error。
- host：同法 `home-host` → `3273`；启动日志 1 行，无 warning/error。
- `lab/boot-api-check.mjs`（`lab/boot-api-evidence.json` → `evidence/0.72.2-boot-api.json`）：
  - 两套均 `loginStatus 303`、root `200`、`content-type: text/html; charset=utf-8`；all root 50711 B，host root 50307 B。
  - 8/8 只读查询均 HTTP 200 / `ok:true` / `rev:0`：`overview`、`doctor.view`、`params.view`、`review.view`、`curator.view`、`maintenance.view`、`merge.view`、`skillHealth.rows`。
- composed config（`lab/make-fresh-profile.mjs` → `evidence/0.72.2-fresh-profile.json`）：
  - all：12 rows = runtime + 10 能力行（memory, skills, skill-authoring, skill-search, skill-health, review, evolution-approval, curator, merge, maintenance）+ ui；bareRoots 1；loadsClient true；boot pass。
  - host：8 rows = runtime + memory, skills, review, evolution-approval, curator, merge, maintenance；bareRoots 0；loadsClient false；boot pass。
  - `source: registry`、`registry: https://registry.npmjs.org/`、`freshHome: true`。

## 3. 真实 Chrome 浏览器验收（公共 npm all）

- Chrome `157.0.8103.81` CDP（`lab/capture-ui.mjs`，1440×900，真实页面操作）；输出 `lab/shots-public/`，归档到 `audits/0.72.2/screenshots/public-npm-fresh/`；完整日志 `lab/logs/browser-all.log`、`public-npm-fresh-capture.json`。
- 平台侧栏「能力进化」真实点开；左侧 10 个导航逐个点击，active 与页面内容对应：总览 / 技能整理 / 记忆 / 复核 / 待我确认 / 合并建议 / 整理 / 维护 / 健康检查 / 诊断与参数。
- 设置弹窗 → 「能力进化」tab：真实渲染 7 张折叠卡 / **44 字段**：写入审批 3、技能自动合并 3、技能写入规则 10、技能整理 12、维护扫描 1、会话回顾 8、长期记忆 7；版本行 `版本 0.72.2 · 能力进化设置与技能历史`；4 个未接入字段 disabled=true（技能自动合并 2、技能写入规则 1、长期记忆 1）；展开「技能自动合并」「长期记忆」核对完整 hint、旧设置节、未接入/默认、禁用输入、help/单位与内嵌诊断卡。截图 `20-settings-top.png`、`21-settings-merge-expanded.png`、`22-settings-memory-expanded.png`。
- 空 home 真实态：总览安静条「现在没有需要你处理的事。」+ 六项 0 计数 + 提示/打开；技能空态；审批空态「没有待处理的写入」；合并空态；整理/维护/健康/诊断空或初始数据；记忆空内容与预算；截图 `01`–`10`、`13`。
- 错误面：`console errors []`、`exceptions []`、`failed requests []`、`HTTP errors []`（含 Evolution 路由与平台后台请求；`public-npm-fresh-capture.json`）。
- 说明：公共新装 home 为空，未写入 seed/fixture；因此长描述折叠/展开、记忆条目、审批决策卡（正常 + 过期）与暗色/980px 窄屏来自候选 seeded 证据（`audits/0.72.2-ui-redesign/screenshots/{candidate,candidate-fixtures,responsive}/`），不在空 home 上冒充。

## 4. G09 官方字节/新鲜度门禁

命令（`lab/logs/g09-public.log`；报告 `evidence/0.72.2-g09-public.json`）：

```
NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:7897 \
node packages/scripts/verify-published.mjs --root . \
  --dist D:\dsh\_lab\evolution-1.0\r93-public-0722\ci\evolution-dist \
  --version 0.72.2 --registry-url https://registry.npmjs.org \
  --fresh-evidence evidence/0.72.2-fresh-profile.json \
  --json --json-out evidence/0.72.2-g09-public.json
```

结果：**exit 0**；registry mode `http`；三包 `status=published`、`matches=true`，`dist.integrity` / `dist.shasum` metadataChecks 均 ok；violations `[]`、cannotDecide `[]`；fresh `found:true`、`rehearsal:false`、`source:registry`、`freshHome:true`，all 12/1/true、host 8/0/false。实下载字节与 CI `evolution-dist` 一致：

| 包 | registry 字节 | SHA-256 |
|---|---:|---|
| runtime | 935997 | `52aef57f2b40b875d78eb4c25ed7d141a3c7d39b6987e3b69578f4b2bf82114a` |
| all | 4984 | `ed2719a39e107f4aa68b2cb9153ab743f4065edfdd8246cfb0e8be45ca5d6bc8` |
| host | 3929 | `8ec0c2e86402f43e0c50749fc6c29f88d2bf0c8198f48ee0678548ccc09396b1` |

## 5. CUA 真机补充（真实前台 Chrome 窗口）

按用户要求另做一轮 **CUA 工具驱动的真机安装测试**：全新隔离 `r94-cua-public-0722/home-all` 从公共 registry 重装 `@lmzhen/dsh-evolution-all@0.72.2`（exit 0，`reused 0 / downloaded 9 / added 9`，runtime 0.72.2，integrity 与公共 npm 一致），真实宿主启动 `3274`，真实非无头 Chrome 157 专用窗口（`Chrome.chromeprofile.Default`，窗口 `28117514`）通过 `cua_run_code` 的 `getScreenshot` / 可信 `click(useSystemInput:true)` / `pressKey(Escape)` 操作：打开能力进化、逐页点击 10 个导航、账号菜单→设置→能力进化，核对版本 `0.72.2`、7 卡/44 字段、4 未接入禁用；展开「技能自动合并」看到完整 hint 与禁用字段；切换「合并审批」看到 `已保存。`/`已修改`，再「恢复默认」看到 `已恢复默认值。`/`默认`/off。19 张 CUA 窗口截图在 `audits/0.72.2/screenshots/cua-public/*.webp`。

完整记录：[CUA-REAL-MACHINE.md](CUA-REAL-MACHINE.md)、`cua-public-evidence.json`。边界：全新空 home；可选「用户画像」pill 一次点击遇 CUA `WINDOW_OBSCURED` 未重试（该 tab 仍由 §3 无头公共新装截图覆盖）；CUA 本轮未挂控制台监听（控制台/网络零错误见 §3 的 `public-npm-fresh-capture.json`）。

## 6. 结论

公共 npm `0.72.2` 新装、双形态启动、composed config、只读 API、真实 Chrome 十页与设置（7 卡/44 字段、版本 0.72.2、4 未接入 disabled）、官方 G09 字节对账，以及 CUA 真实前台窗口安装测试全部通过；未发现插件侧 console/异常/请求错误。0.72.2 达到发布验收。

## 7. 限制与如实记录

- `pnpm add` 输出含 `[WARN] Issues with peer dependencies found`；安装 exit 0、锁文件/版本正确、宿主启动日志无 warning/error、8/8 只读 query 通过。该警告为 pnpm peer 检查输出，未在本轮进一步定位或消除（非 0.72.2 UI 变更引入的锁定依赖改动；0.72.2 未改依赖清单）。
- 公共新装为干净空 home；seed/fixture 截图只用于候选验收（`r92-candidate-0722`），不装入公共 fresh home。
- host 形态验证启动/配置/API，未另拍浏览器画面；浏览器验收由 all 形态承担。
- 0.72.2 不声明独立七轴 review receipt；不把旧版本 receipt 冒充本版本。
