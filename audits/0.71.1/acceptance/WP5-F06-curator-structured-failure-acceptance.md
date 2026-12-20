# WP5 F06 验收：Curator 结构化失败转为 typed error

- 日期：2026-12-20；设计：[WP5-F06-curator-structured-failure.md](../design/WP5-F06-curator-structured-failure.md)
- 状态：**07 F06 完成**

## 修改

- `src/platform/op-kit.ts`：导出唯一 `mapServiceCode`。
- `src/platform/routes.ts`：删除本地映射实现改用 op-kit；`curator.run` 经 `serviceResult`，ok:false→typed OpError，保留 message 与 serviceCode。
- `src/platform/commands.ts`：`curatorResult` 统一处理 run/restore/consolidate；ok:false 输出 `[CODE] {json}` error，未知/空 code 按共享映射，ok:true 仍 formatResult。
- `src/domain/curator/service.ts`：CuratorRunResult 增可选 code；run pass 异常返回 `code: failure.code ?? 'PLAN_INVALID'`。
- `tests/platform/commands.test.ts`：fake 依次返回 PLAN_INVALID(disk error)、PROTECTED(protected target)、SKILL_INVALID(bad name)，断言 kind=error 与 code/message；原成功 run/restore/consolidate 路径保持。
- `tests/platform/routes.test.ts`：fake run 从成功转 `{ok:false,code:'PLAN_INVALID',message:'disk error'}`，断言顶层 error code/params.message/serviceCode。

## 验证

- 定向 commands + routes + curator-service：**32/32 pass**（`wp5-f06-targeted.log`）。
- 初次预算发现 platform 4005/4000，压紧 op-kit 映射与 curatorResult 至等价形式，不调高预算；最终 `src.platform 4,000/4,000`、verdict0（`wp5-f06-budget2.json`）。
- 全量：**597/597 pass，0 fail，0 skipped**（`wp5-f06-full.log`）。
- 预算最终：`src.domain 17,431/30,000`、`src.platform 4,000/4,000`、`src.total 40,537/50,000`、`src.maxFile 598/600`、`tests.lines 22,154/55,000`、`scripts.lines 7,981/8,000`；diff check0。

## 剩余

- WP5 其它平台 Jobs/自动续租等未完成项继续保留；未发布。
