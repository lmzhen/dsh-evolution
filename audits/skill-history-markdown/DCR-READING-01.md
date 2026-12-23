# DCR-READING-01 — 技能 Markdown 阅读功能的 UI 冻结面变更与账本重基线

- 日期：2026-12-23（Asia/Shanghai）
- 范围：`@deepseek-ai/dsh-evolution` 客户端工作台（包发布版本仍为 **0.76.0**；**未发布 0.77.0**）
- 依据：设计 v3.1（[SKILL-HISTORY-MARKDOWN-DESIGN.md](./SKILL-HISTORY-MARKDOWN-DESIGN.md)）与 Round 1–3 独立评审（[REVIEW-ROUND-1.md](./REVIEW-ROUND-1.md)、[REVIEW-ROUND-2.md](./REVIEW-ROUND-2.md)、[REVIEW-ROUND-3.md](./REVIEW-ROUND-3.md)）
- 变更类型：用户可见 UI/阅读面行为 + 新的平台客户端依赖（G05 家族登记）；不涉及服务端/路由/DTO/数据库。

## 1. 为什么需要冻结面变更

`packages/scripts/freeze/ledgers.json` 的 `ui-i18n` 类别冻结工作台客户端资产（本轮前 122 个文件）。实现“技能正文/历史版本 Markdown 预览 + 版本整篇对照 + 首版整篇新增”必须修改冻结的 `SkillDetail.tsx`、`styles/extra.css.ts`、`i18n/index.ts`，并新增阅读组件/样式/文案文件。独立评审 Round 1–3 确认该功能不能在不改冻结面的前提下交付。

## 2. 改动文件与重基线（旧 → 新 sha256）

| 文件 | 类型 | 旧 sha256 | 新 sha256 |
|---|---|---|---|
| `packages/evolution/src/client/i18n/index.ts` | 改 | `f719370e12273e8bd88c43953f79e0d33c5d867aee8a5f4333429a68d6d492fa` | `0c05b968a44cc3f50ff358e2ad7b01e1b6cf454e529f07b9d791ae9299d2c7a0` |
| `packages/evolution/src/client/styles/extra.css.ts` | 改 | `cff6702f7909073d4cfb01668e39c70d023cad9b03e56164803abd71d7df251f` | `f38c81ed2d26cd62961c0c229b3118c14acd80a3c386497fe666484e304af6ca` |
| `packages/evolution/src/client/workbench/pages/SkillDetail.tsx` | 改 | `4bbee2fed17ee3037cf4b21b71c5a5c5a6f92dd34dc98b6cb8a2dde85d5e1aff` | `9c6744ed76dfe9efb05bbe6b637dc22fd95c9d9cabcd11ca1ed72968cc3009ef` |
| `packages/evolution/src/client/i18n/catalog/reading.ts` | 新 | — | `7bff69b7564d384ef78ebcd317e6c8f0ca95c7b76cf2d4db4a3777abee00226c` |
| `packages/evolution/src/client/ui/markdown/MarkdownDocument.tsx` | 新 | — | `21cbbd437e67a53ba4f6f6853ed8010f7aec4ec5ec940a886e61447820a5792e` |
| `packages/evolution/src/client/ui/markdown/ReadingToggle.tsx` | 新 | — | `af63196e052ea875ac54d2b2e87cf8e3c6fdf0db27b3f088a33ad6cd89c9ec4b` |
| `packages/evolution/src/client/ui/markdown/reading.ts` | 新 | — | `3d335a1b25f52b96747b556a1d270ed7eb0801099ab6c0db675bac8e1d88c805` |
| `packages/evolution/src/client/workbench/pages/SkillDetailReading.tsx` | 新 | — | `79e3e0de36bff8f34b0488ffc46fc9468c7b3465bd380ce4a70e5ec10a5d5eb5` |

账本结果：`scope.files` **127** 条（`ui-i18n` **82** 条，新增 5 个文件全部纳入 `ui-i18n`）；`scope.version` 保持 `0.76.0`；`allowedPaths = { dcr: "DCR-READING-01", paths: [] }`（终态零放行）。

> 与设计 v3.1 的偏差：设计把 8 语文案放在 `i18n/catalog/target.ts`；实现改为新增独立 `i18n/catalog/reading.ts` 并在 `i18n/index.ts` 合并（同样 8 语言、同样 `CATALOG`，避免改动 71 行 target 表；`target.ts`/`pages.ts` 原样未改）。`check-freeze` 已验证。

## 3. 执行方式（不是 `prepare-release`）

- `prepare-release.mjs` 不写 `freeze/ledgers.json`；本 DCR 不依赖它。
- 一次性重算脚本在 lab（`D:\dsh\_lab\upgrade-3080-20261223\rebaseline-freeze-reading.mjs`，不入库、不占 `packages/scripts` 29/30 名额），只对上述 127 个账本文件重算 sha256、将 5 个新 client 文件加入 `ui-i18n`、清空 `allowedPaths.paths`；执行日志见 [evidence/freeze-rebaseline-log.json](./evidence/freeze-rebaseline-log.json)。
- 验证：`node packages/scripts/freeze/check-freeze.mjs` → `checked: 127, changed: [], missing: [], approved: []` exit 0；`check-assets.mjs` 在 `DSH_EVOLUTION_TYPESCRIPT=<overlay>/node_modules/typescript/lib/typescript.js` 下通过（本轮未改受资产门禁保护的常量）。
- 独立复核：设计经 Round 1/2/3 三组上下文独立评审（Round 3：架构 `sound`、协议 `sound with fixes` 已落 v3.1、产品 `adopt with changes` 已落 v3.1 且明确可进入实施）；实现与真机验收证据见 [IMPLEMENTATION-AND-ACCEPTANCE.md](./IMPLEMENTATION-AND-ACCEPTANCE.md)。

## 4. 发布状态与回滚

- 本轮**未发布** 0.77.0：包版本、根 `package.json`、`RELEASE_VERSION`、`FAMILY_VERSION`、`expiry-registry.json`、`gen-registry.json`、CI/tag 均未改；3080 仍运行原 0.76.0（PID 232160，未重启/未修改其 home）。
- 若后续决定发布 0.77.0：按设计 v3.1 Phase 4 路径 B 一次性 bump 根 + 3 子包、`RELEASE_VERSION`/`FAMILY_VERSION`/`contract.test.ts`、`targetVersion=0.77.0`、`migrate-v1-e2.expires=0.78.0`、在 flat 树重生成 `gen-registry.json` 并 `--check`、把本 ledger 重基到 0.77.0（保留 127 条含新文件）、G05 证据、CI release、fresh registry 与 3080 升级；不得半 bump。
- 回滚：纯客户端 + 平台契约接线；回滚上述改动与 ledger 即可（无数据迁移）。
