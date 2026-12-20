# WP6 UI-20 验收：E3 八语参数目录真实来源与严格完整性门禁

- 日期：2026-12-20
- 设计：[WP6-UI20-param-copy-integrity.md](../design/WP6-UI20-param-copy-integrity.md)
- 状态：**UI-20 完成（来源声明/严格八语目录测试/gen 边界文档通过）**

## 实现

- `src/client/settings/param-copy.ts` 仅改头部声明：删除不存在的 `_lab/.../emit-param-copy.mjs`、`Emitted by`、`Do not edit by hand` 虚假生成说明；明确它是仓库内 `as const satisfies ...` 的**受评审手写 canonical TypeScript 目录**，与 `params.ts` 同一变更维护，由 `tests/client/settings.test.ts` 强制覆盖。数据与运行时函数零变化，无第二份 JSON/副本、无生成器兼容垫片。
- `packages/scripts/gen.mjs` 仅头部职责说明与随之的 registry 刷新：明确 `gen` 只负责插件页 `meta.title/description` locale JSON、bundle patch、registry；**不生成/不校验** `client/i18n/catalog.*.ts`、`client/settings/param-copy.ts` UI 运行时词典。
- `docs/developer/development.md` 生成物段落同步：24 份 locale JSON 是插件页元数据，UI 八语文案由仓库内类型检查目录 + 客户端行为测试保证，避免误把 `gen --check` 当 UI i18n 门禁。
- `tests/client/settings.test.ts` 新增严格 UI-20 测试：直接读取 `PARAM_COPY`（不经英文 fallback helper），对全部 field label/hint、groups、units、values rows 断言 locale 键集合**恰好等于 `LOCALES`** 且各值为非空字符串；`PARAM_COPY_LANGS` 等于 `LOCALES`；读取源码头断言 canonical hand-maintained 声明且不存在旧 emitter 虚假字符串。

## 验证

- settings 定向（`wp6-ui20-settings.log`）：**10/10 pass**（含新增 UI-20）。
- 客户端全套（`wp6-ui20-client.log`）：**83/83 pass**。
- 全量（`wp6-ui20-full.log`）：**597/597 pass，0 fail，0 skipped**（原 596 + UI-20 新测试 1）。
- `node packages/scripts/gen.mjs --check`：**OK**（24 locale + 2 patches + registry，version 0.71.1，289 lines，generator 269 lines；`wp6-ui20-gen2.log`）。
- `node packages/scripts/verify-generated.mjs`：**PASS**（generated.files 26/30、generated.lines 289/3000、locale 24/24、patches 2/2、generator.lines 269/1000；`wp6-ui20-generated.log`）。
- 预算（`wp6-ui20-budget-final.json`）：`exit=0`、`violations=[]`；`src.shared 2,658/2,712`、`src.platform 3,871/4,000`、`src.client 7,101/7,500`、`src.total 41,160/50,000`、`src.maxFile 598/600`、`tests.lines 22,143/55,000`、`scripts.files 29/30`、`scripts.lines 7,979/8,000`、`generated.files 26/30`、`generated.lines 289/3,000`；相关 diff `git diff --check` 退出 0。
- 刷新 generator 后 `git status` 的生成物只有 `packages/scripts/gen-registry.json` 变化（记录 generator 行数），24 locale JSON 与 2 patch 字节未变。

## 残余边界

- UI 文案的八语存在性/结构完整性由严格测试保证，非母语语义质量仍依赖评审；真实浏览器字体/换行/截断视觉未测，归 WP10 真机验收。未释放、未打 tag。
