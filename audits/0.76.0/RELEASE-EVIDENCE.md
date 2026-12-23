# 0.76.0 发布证据

状态：**本地修复与门禁完成，待 CI 构建/发布**（2026-12-23）。发布后在本文件补齐 CI、npm、registry 与 fresh-profile 验收事实。

## 范围

纯插件侧根治 GitHub Issue #34、#35 与 PR #36 修复的问题；不依赖、不修改上游平台（平台线保持 DSH `0.3.0-rc.4`）。

- **Issue #35 citation 扫描误报**：citation 扫描从 `shared/references.ts` 拆到 `diagnosis/reference-citations.ts`；按文件类型分派（Markdown：真实链接/图片/引用定义 destination + 显式 support 路径；非 Markdown：只认显式 support 根路径或 `./`/`../` 相对路径）。删除 `isLinkDestination` 字符相邻启发式与代码文件上的裸 `name.ext` token 扫描；保留相对所在文件目录解析、fence/inline-code、URL/prose 语义与 pass-through rewrite。`reference-rewrite.ts` 归位到 `domain/skills/reference-rewrite.ts`，消除 shared 旧实现。回归见 `tests/domain/references.test.ts` 的 issue #35 用例。
- **Issue #34 support 读证据**：新增 `shared/support-read.ts` 的完整内容证明观察器 `observeSupportRead`：路径来自参数（解析 JSON 字符串）/meta/banner，内容来自官方 `read` 信封/meta、raw 文本或通用完整行号视图（banner + 1..N 行号），要求逐字节与 DB 当前内容及 hash 相等、目标唯一；拒绝截断/片段/歧义/越界。`platform/tool-evidence.ts` 不再有工具名白名单；`platform/tool-events.ts` 删除 `DEFAULT_SUPPORT_READ_TOOL_NAMES`/`pathArgumentOf`；`usage-model.ts`/`usage-service.ts`/`rows/skill-authoring.ts` 删除 `supportReadToolNames` 双 owner；`PARAM_CATALOG` 保留 99 行但将 `skill-usage.supportReadToolNames` 标为 retired（`verify-parity.mjs` 的 `PARAM_RETIRED`），文档 `docs/configuration.md`/`docs/tools.md` 同步。回归见 `tests/platform/tool-events.test.ts`（dsh-ops 风格 banner、PTC、截断、snippet 负例）。
- **PR #36 aux review message source**：新增 `platform/llm-messages.ts` 统一构造请求消息：assistant 前缀 `{id, role:'assistant', content, source:{kind:'model', provider, model}}`（新 id、无 replayState），user 前缀/history/fallback 保持 request-only `{role:'user', content}`（无 id/source），provider/model 与 stream 同源；`curator-model.ts` 的用户输入复用同一构造器。回归见 `tests/platform/review-aux.test.ts` 的 rc.4 `forAdapter` 契约测试（含 user 无 id/source 与 assistant 无 replayState 断言）。

## 本地验证（0.76.0 工作树）

- 研究结论先行存档：[issue triage 报告](../issue-triage/2026-12-23-ISSUES-34-35-PR-36.md)（提交 `49f72aefc`，先于代码修复提交）。
- 根治实现提交：`61d13a726`（`fix: root-cause fixes for support-read evidence, citation scanning and aux review messages`）。
- 单元测试：`node --test "packages/evolution/tests/**/*.test.ts"` → **608/608 pass，0 fail**（版本 bump 前；bump 后复跑见下文/CI）。
- 静态/契约/发布门禁（隔离 overlay `upstream-rc4`，`prepare-release --version 0.76.0` 后）：**G01–G08 8/8 PASS**
  - G01 budget：0 violation（1 pending section，为预期）
  - G02 structure：0 violation；G03 generated：0 violation
  - G04 expiry：0 violation（`targetVersion=0.76.0`，`migrate-v1-e2` 续期至 `0.77.0`，零 waiver）
  - G05 platform-contract：11 live anchors @ `0.3.0-rc.4`，rows 12/8，client envelope=true
  - G06 parity：259 implemented / 95 deleted / 0 pending / 0 violation（`supportReadToolNames` 退役）
  - G07 mutations：25/25 anchors killed
  - G08 release-artifacts：3/3 tarballs；`evolution` 800882 B、`evolution-all` 5284 B、`evolution-host` 4092 B；文件数 316/13/13
- Freeze/assets（0.76.0）：`check-freeze` 122/122 checked，changed/missing/approved 为空；`check-assets` approved 为空（退休资产仅既有列表，无新增资产变更）。
- 发布准备：版本 0.76.0（root + 3 package manifests + `FAMILY_VERSION` + `release-common` + `gen-registry.familyVersion` + workflow label）；`expiry-registry` 续期至 0.77.0；freeze ledger 以 0.76.0 工作树重基线（122 files）。
- 独立复核：见 `audits/0.76.0/` 复核记录（待补）。

## CI / npm / fresh 验收

（发布后补齐：workflow run id、build/publish job、artifact digest、npm 版本/时间、fresh-profile 安装与 `--dump-config` 结果、GitHub issue/PR 处理。）

## 未验证 / 边界

- 仓库内没有 dsh-ops 插件源码；#34 回归以 issue 描述/常见 banner+行号形态构造 fixture，采用通用完整行号解析 + DB 内容/hash 精确匹配。真实 dsh-ops 的完整结果若格式不同，仍会被内容证明拒绝（不会误记）；需以真实样本补 adapter 才可扩展识别。
- 未做真实模型 live aux review E2E；PR #36 的 rc.4 `forAdapter` 契约由真实上游源码路径分析 + mock 边界单测证明。
- 未重启/修改用户当前运行的 host；未发布前不声称 registry 已可见。
