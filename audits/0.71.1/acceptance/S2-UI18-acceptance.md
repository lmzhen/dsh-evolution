# S2 单点 UI-18 验收：参数表 React key 使用唯一 legacy alias

- 日期：2026-12-19；设计：[S2-UI18-param-key.md](../design/S2-UI18-param-key.md)
- 状态：**UI-18 完成**；S2 进行中（1/12）
- 覆盖：`06 UI-18`

## 修改

- `src/client/views/diagnostics.ts` 参数表 tbody 行 key：`row.id` → `row.alias ?? row.id`
  - 同一 target（如 skills.root）的多个 legacy alias 行由各自 alias 唯一标识
  - 无 alias 行沿用 id；消除重复 React key 警告与协调错配

## 验证（2026-12-19）

- 全量默认测试（lab `s2-ui18-full.log`）：**579/579 pass，0 fail，0 skipped**
- `verify-budget`：`verdict 0`，violations=[]；`src.client 6,948/7,500`、`src.total 40,924/50,000`、`src.maxFile 598/600`、`tests.lines 21,713/55,000`
- 未发布、未打 tag

## 说明

- 仅单行 key 修正，未新增 renderer 测试（既有全量测试通过；React key 唯一性由 alias 构造保证）。
- S2 剩余：UI-05/06/07/08/11/13/14/16/17/19 与 02 P3-1。
