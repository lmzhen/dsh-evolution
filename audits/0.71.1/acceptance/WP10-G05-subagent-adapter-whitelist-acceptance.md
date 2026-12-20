# WP10 验收：G05 subagent 单一结构适配器白名单

- 日期：2026-12-20；设计：[WP10-G05-subagent-adapter-whitelist.md](../design/WP10-G05-subagent-adapter-whitelist.md)
- 状态：**G05 PASS；无产品代码/预算变更**

## 修改与原因

- `scripts/verify-platform-contract.mjs`：`SUBAGENT_OUTSIDE_PLATFORM` 仍禁止非 platform 文件直接调用 `startActivation(`，仅显式允许已存在的 `jobs/subagent-jobs.ts` 结构适配器；错误文案说明公开 API 与唯一适配器边界。
- 新信息：F13 将间接 cast 调用改为直接调用后门禁才识别；原代码仅靠语法规避，不是架构满足。未恢复 cast 规避。

## 验证

- `run-gates --only G05`：**PASS exit0**，`summary.violations=[]`（`round775-g05.json`）。
- 同轮前置门禁 G01/G02/G03/G04/G06/G07/G10 均 PASS（`round775-gates.json`）；G05 修复后单独复验 PASS，完整静态+变异矩阵恢复 8 PASS（release 四门仍待真实产物/发布/独立复核，不在本轮伪造）。
- 本轮只改门禁脚本，无产品源码改动；上一轮产品全量 **600/600 pass** 保留 `wp5-lease-full.log`。预算上轮 verdict0，脚本行数未增（同一行替换）。

## 剩余

- 整体目标仍未完成，WP10 真机/发布证据与 WP11 等仍开放；未 release/tag/push。
