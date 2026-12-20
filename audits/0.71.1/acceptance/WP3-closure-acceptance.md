# WP3 总结验收：规则内核与写管线（报告 03 全部 18 项闭环）

- 日期：2026-12-20
- 依据：`PROGRESS.md` 各 WP3/S1/P2 记录、报告 `03-memory-skills.md`；本轮为证据核对与正式核销，不新增功能代码，不改原始报告事实。
- 状态：**WP3 完成（18/18 finding 均有修复与验收记录）**

## Finding → 完成证据

| Finding | PROGRESS 完成记录 | 范围 |
|---|---|---|
| M-01 | line 201 WP3 M-01 完成 | 单一 memory token/char 预算口径、审批重验 |
| M-02 | line 199 WP3 M-02 | 超限只读恢复/读证据 |
| M-03 | line 72 WP3 Slice 3F | replace 不制造重复条目 |
| M-04 | line 69 WP3 Slice 3B | memory.addDatePrefix 本地日期 |
| S-01 | line 70 WP3 Slice 3C | extract owner_covers 显式契约 |
| S-02 | line 68 WP3 Slice 3A | 空支撑文件 EOF 读证据 |
| S-03 | line 74 WP3 Slice 3G | 资源级 read_evidence schema v4 |
| S-04 | line 34 WP2/WP3 | NUL 不绕威胁扫描 |
| S-05 | line 71 WP3 Slice 3D | extract 两步参数/schema/docs 一致 |
| G-01 | line 195 WP3 G-01 | Health rows/assess verdict 同源 |
| G-02 | line 197 WP3 G-02 | LearningGraph 单快照读取 |
| P-01 | line 36 S1 完成（`acceptance/S1-acceptance.md`） | RevisionWatcher 基线/首个 tick 漏失效 |
| P-02 | line 39 WP1 Slice 3A（`acceptance/WP1-slice3a-acceptance.md`） | syncExternal 透传真实报告 issues |
| D-03 | line 193 WP3 D-03 | validatePlan 纯预检不写孤儿 blob |
| R-01 | line 36 S1 完成（`acceptance/S1-acceptance.md`） | skill_search AND→OR 回退后 allowed 过滤 |
| H-01 | line 73 WP3 Slice 3E/line 191 收尾 | Health probe detail 显式/阈值同源 |
| D-01 | line 215/217/223 | 删除 SkillBodyMap 死路径、scopeKey、use 伪生产者 |
| D-02 | line 219 | tools/docs 与实际行为对齐 |

## 当前验证基线

- 最新产品全量（Job lease 修改后）：**600/600 pass，0 fail，0 skipped**（`wp5-lease-full.log`）。
- 最新预算 verdict0：`src.domain 17,429/30,000`（M-01 后未回退）、`src.jobs 752/1,000`、`src.vault 1,767/2,600`、`src.total 40,549/50,000`、`src.maxFile 598/600`、`tests.lines 22,210/55,000`（`wp5-lease-budget2.json`）。
- 最新静态/变异门禁：G01/G02/G03/G04/G06/G07/G10 PASS；G05 在显式唯一适配器白名单修正后复验 PASS（`round775-gates.json`、`round775-g05.json`）。G08/G09/G11/G12 仍需真实发布/独立复核，不属 WP3。

## 说明

- 本轮仅做完整性与状态核销；各 finding 的技术细节保留在原始 design/acceptance 与 PROGRESS 对应行。整体目标仍未完成，未发布。
