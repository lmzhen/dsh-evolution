# Evolution 0.71.1 优化执行章程（Goal Charter）

## 目标

以 `OPTIMIZATION-PLAN.md` 为唯一实施基线，按 WP0–WP11 与 S1/S2 分批执行，持续到**全部优化彻底完成并验收通过**，之后才允许发布新的插件版本。允许忽略短期工程量、允许大范围重写和重构；要求根治问题，不得以过量补丁、平行实现、兼容垫片或屎山代码堆积债务。

## 必读与重要参考文档（执行前及每个 WP 设计前重读相关部分）

### 主计划与架构决策
1. `audits/0.71.1/OPTIMIZATION-PLAN.md` — 工作包、内部步骤、波次、S1/S2 单点、R/D 项、140/140 覆盖索引、完成门。
2. `audits/0.71.1/TARGET-ARCHITECTURE.md` — 第一性原理、I1–I8 不变量、四层目标架构（Store / Domain Core / Application / Platform ACL + Client）、G1–G14 整合机制、反模式。
3. `audits/0.71.1/REMEDIATION-ANALYSIS.md` — 单点/同组判断、无膨胀修复约束、22 条单点清单、防膨胀硬约束。

### 全量审计证据与原始问题
4. `audits/0.71.1/README.md` — 审计总览、原始 140 条统计与索引。
5. `audits/0.71.1/01-vault-change-migrate.md`
6. `audits/0.71.1/02-review.md`
7. `audits/0.71.1/03-memory-skills.md`
8. `audits/0.71.1/04-ops-approval-merge-curator.md`
9. `audits/0.71.1/05-platform-rows-runtime.md`
10. `audits/0.71.1/06-client-ui.md`
11. `audits/0.71.1/07-shared-jobs-contracts.md`
12. `audits/0.71.1/08-architecture-security-debt.md`

### 仓库既有规范与文档
13. `docs/developer/architecture.md` — 既有分层/门禁/设计边界。
14. `docs/features.md`、`docs/tools.md`、`docs/commands.md`、`docs/security-and-operations.md` — 功能、工具、命令、安全与运维契约。
15. `docs/configuration.md`（若存在）、`docs/` 其余与所改 WP 相关的文档。
16. `evidence/` 中与发布/验收相关的既有证据格式与门禁要求。

### 平台与外部契约参考
17. 平台源码：`D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages`（DSH 0.3.0-rc.2：Cordis、LLM、Subagent、Jobs、Settings/ConfigForms、Client、Skill、Session/Storage 等真实类型/实现）。
18. Cordis/cosmokit/schemastery：`D:\dsh\_lab\evolution-1.0\g4-build\overlay\vendor`。
19. 安装态平台证据与发布 profile：`D:\dsh-homes\` 与 `D:\dsh\_lab\evolution-1.0\` 中已有 0.71.1 验收证据（只作对照，不修改用户 profile，除非任务明确要求）。

## 强制工作顺序（每个同组 WP、以及每个 S1/S2 单点）

1. **先读文档**：重读本 WP 覆盖的 OPTIMIZATION-PLAN、TARGET-ARCHITECTURE 不变量、对应原始报告 finding、既有 docs/developer/architecture.md 与功能/安全/命令文档。
2. **定性分析**：先写清问题本质、违反的不变量、同组根因、调用链/数据流、依赖边界、删除目标、预期净复杂度；不先改代码。
3. **再阅读代码**：通读所有相关代码上下文与引用（直接调用者/被调用者、测试、平台真实类型与实现、配置/客户端/文档契约），不得只看单个片段；确认现有行为与审计结论是否仍成立。
4. **详细设计**：在 `audits/0.71.1/design/` 或 WP 设计记录中写清接口/数据模型/状态机/事务边界/失败与回滚/迁移/删除清单/测试与验收/预计净行数；完成设计评审（或独立复核）后再进入实现。
5. **实际代码修改**：按设计实现，先红后绿测试；修复同一不变量时一次集中修，不在调用点加临时分支/补丁。
6. **删除与验收**：删除被替代的旧代码、旧兼容路径与重复实现；跑该 WP 完成门、回归和真实组合测试；更新计划状态与相关文档。
7. **独立复核**：涉及安全/P0/数据/状态机的 WP 必须有独立复核；全部 WP 完成后做全量真实宿主/浏览器/CUA/registry 验收及最终独立复核。

## 不可违背的护栏

- **发布门**：所有 WP（WP0–WP11）、S1/S2、R/D 项完成且验收通过之前，不发布新版本、不打新 tag、不推送发布分支/触发 release。文档和源码可迭代，发布必须等全部优化完成。
- **文档同步**：过程中出现新事实、新约束、新平台行为、设计调整，必须先/同步更新相关文档（原报告保持证据事实；设计/计划/架构文档记录变更）；不得只留在对话或代码中。
- **防漂移**：保持 TARGET/PLAN 的核心不变量与 WP 边界；任何偏离必须记录理由、影响、替代方案与批准/复核记录；禁止顺手加无关重构/新框架。新发现若超出原计划，先补充到对应 WP 或新增 WP 再实施。
- **反屎山**：一个根因只修一处；先删再加；禁止双读/双写/双实现/兼容别名长期并存；禁止增加未消费配置、通用框架层、按调用点堆 if；预算/净行数/重复率/死代码必须下降或至少不膨胀，超预期需先改设计。
- **不得过量补丁**：同组问题未定位根因前不得逐条打局部补丁；不得以放宽测试、豁免门禁、增大预算、删除断言等方式过关。
- **删除旧代码**：被新架构替代的旧文件/分支/错误类/JobManager/租约/重放/校验等必须删除，不接受“先保留兼容”作为长期状态。
- **真实证据**：以真实平台对象、真实 Cordis/Loader、真实 Vault、真实 npm web 与桌面 CUA 实测为准；mock/单测只能补充，不得冒充真机验收。
- **禁止静默失败**：空 catch、默认成功、未知/不完整扫描跳过、投影失败伪成功、UI 假成功等一律修正为显式 typed 结果或可观察状态。

## 进度与证据维护

- 维护 `audits/0.71.1/PROGRESS.md`：每个 WP/S 批次状态（未开始/设计/实现/测试/完成）、设计文档链接、改动 commit/文件、删除清单勾选、验收证据链接、遗留与决策记录。
- 维护设计记录 `audits/0.71.1/design/`（按 WP 命名），每个 WP 先落设计再实施。
- 新信息必须写入相关审计/WP 设计/PROGRESS；保留原审计报告作为初始事实证据，不篡改其历史发现；后续变化以新增章节/文档明确标注。
- 最终发布前：全量覆盖核对 140/140 + R/D 项、全部 WP 完成门、真实宿主/浏览器/CUA/registry 证据、独立复核记录齐全，才进入发布步骤。
