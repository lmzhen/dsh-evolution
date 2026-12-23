# DCR-CHANGES-01 — 版本差异「改动预览」冻结面变更

- 日期：2026-12-23（Asia/Shanghai）
- 状态：已实施（未发布 0.77.0；版本锁/expiry/gen-registry/tag 均未动；`scope.version` 保持 0.76.0）
- 依据：`CHANGES-PREVIEW-DESIGN.md` **v3.3**（Round 1–3 全轮 + Round 3 delta + v3.2 delta 回帖，两位回帖均 `sound with fixes` 并明确按给定最小修正落回后放行、无需再开轮；见 `REVIEW-ROUND-1/2/3.md`、`REVIEW-CLOSURE.md`）
- 范围：`allowedPaths = { dcr: 'DCR-CHANGES-01', paths: [] }`；除下表 14 项外不改其它冻结文件。`shared/skilldoc.ts` 不在账本（本轮加 `strictRoot`，未入账）；`domain/history-changes/*` 为新增非冻结域文件；`domain/history.ts`、`shared/frontmatter-block.ts` 等见下表或说明。

## 1. 为什么必须改冻结面

- 正常版本差异默认“改动预览”需新增客户端模型、组件、文案与样式，并接入 `SkillDetail.tsx`、`SkillDetailReading.tsx`、`queries.ts`/`api.ts`、`reading.ts`、`i18n/index.ts`、`catalog/reading.ts`、`styles/extra.css.ts`（均为冻结的客户端资产）。
- 服务端 `history.diff` 需可选 `includeChanges` 与 `changes` DTO（`shared/contract.ts` 冻结）、`HistoryPort.changePreview` required 与 `queryHistoryDiff` 可选字段（`platform/routes.ts` 冻结）；`strictRoot` 需在严格 frontmatter 成功分支携带根映射（`shared/frontmatter-block.ts` 冻结；`shared/skilldoc.ts` 不在账本）。
- 不能在不改冻结面的前提下交付；`rows/runtime.ts`、`API_LIMITS/API_ROUTES/API_ERROR_CODES`、op 注册、路由数、依赖均未改（`check-assets` 通过）。

## 2. 账本变更（旧哈希来自 `HEAD` 的 `packages/scripts/freeze/ledgers.json`，新哈希以当前账本/文件 sha256 为准）

| 文件（`packages/evolution/` 下） | 类别 | 变更 | 旧 sha256 | 新 sha256 |
|---|---|---|---|---|
| `src/client/core/api.ts` | ui-i18n | 更新 | `2c1c8b69d1214ab3…` | `5b9a593e41b70287…` |
| `src/client/core/queries.ts` | ui-i18n | 更新 | `d5722a5898eba551…` | `7c7da5eb6f18b2f7…` |
| `src/client/i18n/catalog/changes.ts` | ui-i18n | 新增 | — | `077badc8c17116f4…` |
| `src/client/i18n/catalog/reading.ts` | ui-i18n | 更新 | `7bff69b7564d384e…` | `539b73fb202ae2b8…` |
| `src/client/i18n/index.ts` | ui-i18n | 更新 | `0c05b968a44cc3f5…` | `946f025f20ff5372…` |
| `src/client/styles/extra.css.ts` | ui-i18n | 更新 | `f38c81ed2d26cd62…` | `a08e0916aee63ca9…` |
| `src/client/ui/markdown/changes.ts` | ui-i18n | 新增 | — | `f9d70d3572666cce…` |
| `src/client/ui/markdown/reading.ts` | ui-i18n | 更新 | `3d335a1b25f52b96…` | `350908e5855d7d54…` |
| `src/client/workbench/pages/SkillDetail.tsx` | ui-i18n | 更新 | `9c6744ed76dfe9ef…` | `cefa1d63e004e577…` |
| `src/client/workbench/pages/SkillDetailChanges.tsx` | ui-i18n | 新增 | — | `3a304c27d8004389…` |
| `src/client/workbench/pages/SkillDetailReading.tsx` | ui-i18n | 更新 | `79e3e0de36bff8f3…` | `163e14ba3f01a6cc…` |
| `src/platform/routes.ts` | platform | 更新 | `639da4d7c79c10c4…` | `72cd3bc61dba59d3…` |
| `src/shared/contract.ts` | contracts | 更新 | `5f99e53acf7c1aeb…` | `9233b47657a1462a…` |
| `src/shared/frontmatter-block.ts` | contracts | 更新 | `e97f370327f9d0a6…` | `e0193a7694508b07…` |

- 完整 64 位哈希见 `packages/scripts/freeze/ledgers.json`；当前 `checked=130`（locale 8 + ui-i18n 85 + prompts 7 + entry 3 + platform 9 + rows 12 + contracts 6），`changed=[]`、`missing=[]`、`approved=[]`。
- `check-freeze.mjs`、`check-assets.mjs` 均 exit 0（证据：`evidence/freeze-check.json`、`evidence/assets-check.json`）。
- 说明：`contract.ts`/`frontmatter-block.ts`/`routes.ts` 的旧值分别对应 v3 设计前基线；新值包含 `includeChanges`/`changes`/`strictRoot`。`shared/skilldoc.ts` 虽改未入账；`domain/history-changes/{scan,probe,focus,diff,build}.ts` 属新增非冻结域代码。

## 3. 预算与门禁（最终树）

- G01 budget：shared 2659/2712、platform 3891/4000、domain 18846/30000、client 8186/10000、total 44206/50000、rows 0 改动、`fn.ge80 29/30`、`fn.over100 0/0`、`src.maxFile 598/600`、`tests.maxSpec 922/1000`、`tests.specs 136/450`。
- G05（`DSH_EVOLUTION_PLATFORM=upstream rc.4 packages`）：platform anchors live（12 live checks；最终 G05 重跑见 `evidence/gates-G05-live.json`）；G06 parity `259 implemented, 95 deleted, 0 pending`；G07 mutations `25/25` killed。
- 全量 `node --test`：624 tests（623 pass / 1 skipped / 0 fail；较旧 614 增加 10：domain 新增 7 个用例 + client `changes.test.ts` 3 个；routes 新断言并入现有 `routes.test.ts`）。

## 4. 发布与回滚边界

- **不发布 0.77.0**：`package.json` 版本仍 0.76.0；未触碰版本锁/expiry/gen-registry/tag；未跑 G08–G12。
- 3080 保持原 PID 232160、0.76.0，未重启/未改其 home；隔离验收宿主 3127 已停（`Get-NetTCPConnection -State Listen -LocalPort 3127` 为空）。
- 回滚：默认 flip 为独立 commit **`e7c7e59c9`**（实现提交 `562fae32c`，含 v3.3 设计、证据与文档），`git revert e7c7e59c9` 即回旧默认（正常差异与首版默认“原文”；改动预览 tab 仍在，作为可选入口），服务端可选 `changes` 字段可保留（旧客户端不发送 `includeChanges` 时响应与旧版逐字段一致）；整功能回滚 revert 实现提交 `562fae32c`（`SkillDetail.tsx`/`SkillDetailReading.tsx`/新增客户端文件/样式/i18n 及 `reading.ts` 读取模型恢复；服务端 DTO/domain 可独立保留或一并 revert，不影响旧调用）。回滚后需重跑 G01–G07/全量测试并重打本地包；发布需后续明确批准（npm 2FA 指纹）。
