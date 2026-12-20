# S2 单点 UI-06 验收：select 历史值映射到有效选项

- 日期：2026-12-19；设计：[S2-UI06-legacy-select-values.md](../design/S2-UI06-legacy-select-values.md)
- 状态：**UI-06 完成**；S2 进行中（9/12）
- 覆盖：`06 UI-06`

## 修改

- `src/client/settings/params.ts` `effectiveValue`：
  - 在已有 reviewNotice 旧布尔映射（true→all/false→off）旁，新增 `field.key==='approvalConfirm' && raw==='timeout'` → 返回 `'ask'`
  - 与 domain 的 `timeout→ask` 兼容映射一致
  - `auto`/`ask` 及其它值原样返回

## 测试

`tests/rows/config-schema.test.ts` legacy 测试追加：

- `effectiveValue({value:{approvalConfirm:'timeout'}}, confirmField) === 'ask'`
- `effectiveValue({value:{approvalConfirm:'auto'}}, confirmField) === 'auto'`
- `effectiveValue({base:{approvalConfirm:'ask'}}, confirmField) === 'ask'`
- 既有 reviewNotice effectiveValue/schema/resolve 测试保持

## 验证（2026-12-19）

- 定向：config-schema.test：**8/8 pass**
- 全量默认测试（lab `s2-ui06-full.log`）：**579/579 pass，0 fail，0 skipped**
- `verify-budget`：`verdict 0`，violations=[]；`src.client 6,994/7,500`、`src.total 40,970/50,000`、`src.maxFile 598/600`、`tests.lines 21,723/55,000`
- 未发布、未打 tag

## 剩余

- S2 剩余：UI-05/07/13（3 条）。
