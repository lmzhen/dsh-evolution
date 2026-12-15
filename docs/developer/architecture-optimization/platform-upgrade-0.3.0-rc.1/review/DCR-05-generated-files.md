# DCR-05：P0-3 剩余 12 个非 inject 生成物的收口

- 状态：已决定（2026-12-15）；待第三轮复核确认。
- 背景：P0-3 要求清退「剩余 12 个非 inject 生成物 + 71 个 `*Like` 影子」。`*Like` 已按真实声明口径从 63 清到 **0**（见 04 §99）。此 DCR 处理 12 个生成物。

## 事实核查（逐文件，2026-12-15）

| 生成物 | 生成器 | 输入/来源 | 校验 | 消费者/边界 |
|---|---|---|---|---|
| `evolution-client-kit/src/generated/contracts.generated.ts` | `gen-client-seam.mjs` | core `HOST_ROUTES` / 命令/诊断契约 | gate-50 `gen-client-seam --check`（fresh ✓） | client-kit 导出，UI/merge/skill-health 类型 |
| `.../fallbacks.generated.ts` | `gen-client-seam.mjs` | core `COMMAND_FALLBACKS` / route fallback 表 | gate-50；`verify-client-ui-i18n` | UI 失败提示（唯一 fallback 文案源） |
| `.../routes.generated.ts` | `gen-client-seam.mjs` | core `HOST_ROUTES` | gate-50 | client-kit `ROUTES` / 所有 fetch 调用点 |
| `.../states.generated.ts` | `gen-client-seam.mjs` | 状态/失败 UI 原语表 | gate-50 | UI `FailureBlock` / `Block` |
| `.../route-client.generated.ts` | `gen-client-seam.mjs` | 由同一 HOST_ROUTES/契约生成的 typed exact-fetch 客户端 | gate-50 | **唯一 exact fetch 客户端**（全 UI/merge/skill-health 走 `requestJson`） |
| `.../retrieval.generated.ts` | `gen-retrieval-contract.mjs` | `evolution-merge` 的 retrieval contract 定义 | gate-80 `gen-retrieval-contract --check`（fresh ✓） | client-kit 的 Settings `RetrievalCard`（浏览器分发） |
| `.../i18n.generated.ts` | `gen-i18n.mjs` | `packages/scripts/i18n/catalog` 4 个 UI namespace | `verify-i18n.mjs`（运行 gen-i18n，fresh ✓） | client-kit locale 类型 + 各 client messages |
| `evolution-core/src/capability-report.generated.ts` | `gen-capability-report-facts.mjs` | `capability-graph.json` / `platform-services` facts | `guard-scripts.spec.ts` 的 `--check`（fresh ✓） | doctor `buildCapabilityReport` fallback |
| `evolution-core/src/capability-services.generated.ts` | `gen-doctor-capabilities.mjs` | `capability-graph.json` 的 C1 图 | `guard-scripts.spec.ts` 的 `--check`（fresh ✓） | doctor 能力视图 fallback |
| `evolution-core/src/platform-line.generated.ts` | `gen-platform-line.mjs` | 根 `platform-line.json` | `platform-line.spec.ts` 的 `--check`（fresh ✓） | 版本/兼容窗口冻结常量 |
| `evolution-core/src/platform-services.generated.ts` | `gen-platform-services.mjs` | `platform-service-copy.json` + C1 图 | `guard-scripts.spec.ts` 的 `--check`（fresh ✓） | 平台服务文案表（供 capability-services/doctor 视图；doctor 直接消费的是 capability-services） |
| `evolution-merge/src/domain/retrieval-contract.generated.ts` | `gen-retrieval-contract.mjs` | 同一 retrieval contract 定义 | gate-80（fresh ✓） | Host merge 引擎 / doctor 平台视图（Node 侧） |

新鲜度实测（2026-12-15，mirror + overlay）：`gen-client-seam --check`、`gen-retrieval-contract --check`、`gen-capability-report-facts --check`、`gen-doctor-capabilities --check`、`gen-platform-services --check`、`verify-i18n` 在 mirror 全部 exit 0；`gen-platform-line --check` 在 overlay exit 0（mirror 无 root `semver` 依赖，属运行环境差异；`platform-line.spec.ts` 在 overlay 运行）。

## 定性分析

1. **没有重复的 exact fetch 客户端**：`route-client.generated.ts` 是唯一实现；UI / merge / skill-health 全部经它（`requestJson`，以及为 merge 原始 wireVersion 信封新增的 `requestRaw`）调用。**2026-12-15 修正**：此前“`src` 内无直接 `fetch(`”的声明不实（`evolution-merge-ui/src/client/api.ts` 的 `requestWire`/`decide` 与 `evolution-client-kit/src/merge-count.ts` 曾直连 fetch）；本轮已把两者改走 `requestRaw`，并在 `evolution-*/src` 复算 `fetch(` / `fetchImpl(` 均 0 命中（仅 generated route-client 内部调用 `doFetch`）。**2026-12-15 再修正**：reviewer4 复验发现 `evolution-ui/src/panels/history/client/index.ts:96` 仍以 `(input, init) => fetch(input, init)` 透传 `doFetch`（非绕过）；已改为 `createApprovalApi(fetch)`，复算直连 `fetch(`/`fetchImpl(` 真 0 命中。
2. **没有无引用生成物**：12 个全部有生产消费者（上表）；`*.inject.generated.ts` 已 0（23 个删除，入口直接 export）。
3. **host/client 双份是分发边界，不是重复实现**：`retrieval.generated.ts`（browser bundle，不能 import Host/Node 包）与 `retrieval-contract.generated.ts`（Host merge）来自同一个 `gen-retrieval-contract` 输入与同一 generator；两侧值由 gate-80 一次 `--check` 同时校验，漂移即红。
4. **`platform-services` vs `capability-services`**：前者是 doctor 的平台服务表（feature/side 文案 copy），后者是 capability graph 的服务→能力事实；输入不同（`platform-service-copy.json` vs `capability-graph.json`），不是同一事实的两份拷贝。二者都由 `guard-scripts.spec.ts` 的 `--check` 钉住。
5. **`platform-line` / `capability-report`**：分别来自 `platform-line.json` 与 C1 图；都是运行期冻结事实，不能从平台 `inspect` 在无宿主时推导，因此必须生成 fallback；`doctor` 有 inspect provider 时优先用实时 inspect，生成事实仅作 fallback（05 §4.1 的「inspect provider + 生成事实 fallback」）。

## 决定

- **保留这 12 个生成物**，不删除；删除会破坏 client bundle（浏览器侧无法在构建期/运行期读取 Host 的 `HOST_ROUTES` 或 Node 模块）或 doctor 无宿主 fallback。
- 它们满足 05 §4.1 的生成物规则：有生成命令/输入、`--check` 校验、无手改、无无引用生成物、无重复 exact fetch 客户端。
- P0-3 的「清退」在本项按「按事实收口：删除真正的重复层（23 inject 生成物、`*Like` 影子），保留单源可复现的生成事实」执行；若独立复核仍要求物理删除任意一个生成物，需先给出替代的浏览器/Host 分发方案（属于 G6/G7 架构变更，不在本轮静默豁免）。

## 验收/复核点

1. 上表 12 个文件与 generator/check 一一对应；运行对应 `--check` 全部 exit 0；
2. `grep 'fetch('` 在 `evolution-*/src` = 0（除 generated route-client 内部实现）；
3. `*.inject.generated.ts` = 0；`*Like` 真实声明 = 0；
4. 独立复核可在 release 前对任一生成物手改一字节，确认对应 `--check` 变红后还原（drill）。

## 残留边界

- `D:\dsh\dsh-evolution-mirror` 无 root `semver`，`gen-platform-line --check` 需在 overlay 运行；CI/release 在 overlay 侧执行。
- 生成物清单/校验目前分散在 gate-50、gate-80、verify-i18n、`guard-scripts.spec`、`platform-line.spec`，未新造「生成物总管」脚本（遵守脚本只减不增）；若后续新增生成物，必须先在对应 gate/spec 有 `--check`。

## 追加：第四轮复核 P1-1 修正（2026-12-15）

- 第四轮复核指出 DCR-05 的 exact-fetch 声明与代码不符（merge-ui / merge-count 直连 fetch）。已修：
  - 生成模板 `packages/scripts/templates/client/route-client.ts.tmpl` 增加 `requestRaw`（与 `requestJson` 共用 401/403 准入分类，保留原始 status + body 给 merge 的 wireVersion/blocked 信封）；`gen-client-seam` 重新生成（5 文件 in sync，gate-50 通过）。
  - `evolution-merge-ui/src/client/api.ts` 的 `requestWire` / `decide` 改用 `requestRaw`；`evolution-client-kit/src/merge-count.ts` 改用 `requestRaw`；保留原合并错误分类（E-323、blocked、body-missing、bad-query、wire-version）。
  - 复算：`evolution-*/src` 中 `fetch(` / `fetchImpl(` **0 命中**（仅 route-client 内部 `doFetch`）；merge-ui + client-kit **75 tests passed**。
- 生成物计数修正：源生成物仍 12 个；另有测试侧 `evolution-core/tests/capability-tests.generated.ts`（1 个，generator `gen-capability-tests`，`guard-scripts.spec.ts` 校验；当前 untracked，发布前必须提交，不能漏进 12 个的统计）。
