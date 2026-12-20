# WP5 F06 设计：Curator 结构化失败不得被路由/命令当成功

## 依据与定性

`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、报告 `07-shared-jobs-contracts.md` F06（P1）。CuratorService 的 run/restore/consolidate 以 `{ok:false, code?, message}` 返回业务拒绝/失败；路由 `curator.run` 原样 `ok:true data:{ok:false,...}`，命令 run/restore/consolidate 只 formatResult 标 success，机器码丢失。

## 决策

1. 将路由已有的 `mapServiceCode`（已知码保留，空码→BAD_REQUEST，未知→VALIDATION_FAILED）抽到 platform/op-kit 单一实现；routes 与 commands 共用，不复制第二套映射。
2. route `curator.run` 返回 `serviceResult(...)`：ok:false 转 typed OpError（message/serviceCode 进 params），ok:true 保持原 ack。
3. commands 新增 `curatorResult`：仅对 `ok===false` 转 `fail(mappedCode,{command:'curator',message})`，成功仍 `formatResult`；用于 run/restore/consolidate。`skipped` 等 ok:true 语义保持成功。
4. CuratorService.run pass 失败返回 `code: failure.code ?? 'PLAN_INVALID'`，成功/skip 形态不变，使真实失败也有稳定机器码。
5. 压紧新增代码保持 platform 预算不调高。

## 验收

commands/routes/curator 定向、全量、budget；测试 fake 业务失败覆盖 PLAN_INVALID/PROTECTED/SKILL_INVALID，routes 检查 code/message/serviceCode，成功路径保持。
