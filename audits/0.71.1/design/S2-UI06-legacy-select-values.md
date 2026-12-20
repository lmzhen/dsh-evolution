# S2 单点 UI-06 设计：select 历史值映射到有效选项

- 输入：`06 UI-06（P2）`：schema 兼容 `approvalConfirm:'timeout'`、`reviewNotice:true/false`，但设置页 select 选项只有 auto|ask / errors|all|off，旧值无匹配 option。P3-1 已把 reviewNotice 布尔映射 all/off；本片补 `approvalConfirm:'timeout'` → `'ask'`（与 domain 兼容映射一致），其它值原样。
- 修改：`client/settings/params.ts effectiveValue` 在 reviewNotice 布尔 normalize 旁增加 approvalConfirm timeout→ask。测试 config-schema legacy 测试追加 effectiveValue approvalConfirm timeout→ask、 ask/auto 原样；全量/budget；PROGRESS S2 9/12（UI-05/07/13 剩）。
