# B1-2 部分：结构写入输入树绑定 + delete 预览

范围：02-tool-skill-manage P1-2 的第一步。目标：审批预览与回放至少绑定同一组输入字节，避免“批准时重读当前库”落到另一份树；delete 不再盲批。

## 1. 已读依据

- `audit-2026-11-22/02-tool-skill-manage.md:46-52`：delete/restructure/extract 无 plan/anchor；extract 预览与回放不同字节；restructure 预览不可用。
- `packages/tool-skill-manage/src/index.ts`：
  - staging 只为 update/patch/write_file/remove_file 写 `staged_from_sha256`；
  - `planFromStaged` 不覆盖 delete/restructure/extract；
  - `previewSkillWrite` 对 delete/restructure 返回 no preview；extract 预览按 staged 时字节计算。
- `SkillLibrary`：`read`/`listSupportFiles`/`readSupportFile` 三态；`archive`/`restructure`/`extract` 在回放时从当前库重读。
- `approval-preview.spec.ts` 现有 preview 真实注册测试。

## 2. 定性

| 问题 | 不变量 | 定性 | 风险边界 |
|---|---|---|---|
| 结构动作回放重读当前树 | I4 因果顺序/I7 | 操作者批准的是暂存时字节，回放可能执行另一棵树；delete/restructure 还盲批 | 仅结构动作的审批回放；不损坏未审批内容 |

完整修法是 PlanService 把结构动作也 plan 化；本轮先做**输入绑定**（tree digest）和 delete 预览，作为可独立回退的安全收敛。

## 3. 设计

### 3.1 tree digest

新增 `stagedTreeDigest(library, names)`：

- 对每个 skill：
  - body：`read(name)`；null → `absent`；
  - support：`listSupportFiles(name)` 三态；unknown → 整体 unknown；
  - 每个 support path 排序后 `readSupportFile`，null → absent；
- 汇总为 `contentHash(parts.join('\n'))`。

staging（delete/restructure/extract）：
- names = 目标 skill；extract 额外收集 `extract[].to_skill`；
- digest 不可读 → 拒绝暂存；
- `operation.staged_tree_sha256 = digest`。

replay：
- action 是结构动作且 args 带 digest；
- 重新计算 digest；不一致 → `SKILL_STALE_VERSION: 结构写入的输入树...`，不执行。

这保证“预览时读到的树”和“回放时读到的树”同一组字节（预览本身仍由 staging 时库计算）。

### 3.2 delete 预览

`previewSkillWrite` 对 `delete`：
- 读当前 body；absent → unavailable；
- 返回 `{available:true,path:'SKILL.md',before,after:null}`。

### 3.3 结构 plan 的落点

- restructure：预览与 store 共用 `projectRestructureMarkdown`，回放仍用同一 moves + tree digest 校验。
- extract：暂存时 `buildExtractPlanFromLibrary` 生成 `ExtractPlanDraft`，写入 `operation.staged_extract_plan`；回放直接 `library.extract(plan)`，不再重读重建。plan 自带 source/target anchors，漂移由 library 拒绝。
- 至此 delete/restructure/extract 的审批都绑定到“操作者看到的字节/plan”，B1-2 收口。

## 4. 测试

- `approval-preview.spec.ts`：delete 预览 before=BODY、after=null。
- `approval-preview + tool-skill-manage`：53 tests passed。
- tree digest 的拒绝路径由代码+现有结构动作测试覆盖；后续 PlanService 组补 staged→mutate→approve 的端到端负例。

## 5. 实现结果（2026-11-22，未发布）

- 新增 `stagedTreeDigest`；delete/restructure/extract 暂存写入 `staged_tree_sha256`，回放重算比对。
- delete 预览返回 before body / after null。
- 追加 restructure 预览：核心导出 `projectRestructureMarkdown`，预览给出 SKILL.md after 与每个 references 文件 before/after；与 store 共用同一 planner。
- approval-preview + tool-skill-manage：10 files / 121 tests passed；build 0。
- extract 追加：暂存保存 `ExtractPlanDraft`，回放直接执行该 plan；`staged_tree_sha256` 覆盖 source/target。
- tool-skill-manage 全量 10 files / 121 tests passed；build 0。

## 6. 后续（2026-12-05，#29）：restructure 计划化，tree digest 退出 restructure

issue #29 的 2b 根因是 restructure 只绑定“整树 digest”：任何兄弟写入都让记录永久不可批，且没有恢复动作。长期方案（`D:\dsh\_lab\issues\issue-29.json`）已经落地：

- staging 调 `SkillLibrary.planRestructure`，把 `RestructurePlan` 转成完整 `SkillWritePlan`（body 写 op + 每个目标文件写 op，各自带 `expect` 当前版本 hash/absent；`plan.auditAction=restructure`、`hostSummary` 保留历史口径），存入 pending 的 `args.plan`。`RestructurePlan.source` 是计划输入字节，body 的 `expect` 即它的 contentHash，所以计划自带 CAS 锚。
- preview 只校验并投影该 plan 的字节，不再按当前 body 重规划；失配返回 `{available:false, code:'STALE_VERSION'}`。
- approval service 的失败改为结构化 `{ok:false, code, message}`（route 原样透传），删除中文正则猜确定性；`STALE_VERSION` 之外的重放失败统一 `REPLAY_FAILED`。
- 新增 `ApprovalFace.restage(id)` + `POST /api/dsh-evolution/approval/restage` + `HOST_ROUTES.approval.restage`（20 endpoints）：在 claim 内按当前字节重算 plan，成功原地更新同一 pending 记录（保留 id、刷新 createdAt），失败不改记录；preview 校验不通过则拒绝；永不自动批准。UI 在 `STALE_VERSION` 时把卡片主操作换成“重新暂存”，成功后刷新并展示新预览。
- restructure 的 `staged_tree_sha256` 分支与固定文案“请重新预览并暂存”已删除。

**仍未计划化（明确退出条件）**：delete 与 extract 仍绑定输入树 digest——它们的写路径 plan 形态是 archive 与跨技能 `ExtractPlanDraft`，`SkillWritePlan` 尚无对应 op。等 `SkillWritePlan` 增加 archive 且 extract 暂存整技能 plan 后，`SkillWriteArgs.staged_tree_sha256`、`stagedTreeDigest` 与回放树校验一并删除；restructure 不得再回到该路径。
