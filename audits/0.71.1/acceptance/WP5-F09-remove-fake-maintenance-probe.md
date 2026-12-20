# WP5 F09 验收：删除虚假 Maintenance probe 与死配置

- 日期：2026-12-20；设计：[WP5-F09-remove-fake-maintenance-probe.md](../design/WP5-F09-remove-fake-maintenance-probe.md)
- 状态：**07 F09 完成（产品语义收敛为真实 run/facts 两模式）**

## 修改

- `src/platform/routes.ts`：`maintenance.run` 枚举仅 `run|facts`；`probe` 显式请求返回 `BAD_REQUEST`，不再静默成为完整 run。
- `src/platform/commands.ts`：裸 `/evolution maintain` 明确发送 `mode:'run'`，`--facts` 保持 facts；`--timeout` 仅非 facts 使用。
- `src/client/api.ts`：请求类型移除 probe。
- `src/domain/ops/maintenance.ts`、`src/platform/config-schema.ts`：删除从未使用的 `probeTimeoutMs` 默认/类型/reader/schema；service 只有真实 `run` 与 `factsOnly`。
- `src/shared/contract.ts` + `scripts/verify-parity.mjs`：旧 `evolution-maintenance.probeTimeoutMs` 参数 target 空并入 PARAM_RETIRED，保持 99 行 C2 历史台账，不兼容读取旧键。
- `docs/commands.md`、`docs/configuration.md`、`docs/features.md`：裸 maintain=完整 run、--facts=只读；删除 probe 不落盘/120s 的虚假承诺，记录旧 probe 返回 BAD_REQUEST、probeTimeoutMs 退役。
- 测试：config-schema 移除 probeTimeout 默认/配置/live 投影断言；rows fixture 移除死键；routes 新增显式 run→timeout 传参、probe→BAD_REQUEST 断言；commands 原裸 maintain/facts/timeout 成功路径保持并验证 service 入参。

## 验证

- 定向 config-schema + ops/rows + commands + routes + maintenance：**45/45 pass**（`wp5-f09-targeted.log`）。
- G06 parity：**PASS exit0**（`wp5-f09-g06.json`）。
- 全量：**597/597 pass，0 fail，0 skipped**（`wp5-f09-full.log`）。
- 预算（`wp5-f09-budget.json`）：exit0、violations=[]；`src.shared 2,685/2,712`、`src.domain 17,428/30,000`、`src.platform 3,998/4,000`、`src.total 40,532/50,000`、`src.maxFile 598/600`、`tests.lines 22,155/55,000`、`scripts.lines 7,981/8,000`；diff check0。

## 说明

- 选择删除虚假 probe 而非新增半成品只读并发模式；真实只读预览由 facts 提供，完整 run 的 timeout/cooldown/report 语义不变。WP5 其它平台 Jobs 项仍开放，整体未完成未发布。
