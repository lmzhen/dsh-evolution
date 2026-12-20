# S2 单点 02 P3-1 验收：旧布尔 reviewNotice 在设置页映射为 all/off

- 日期：2026-12-19；设计：[S2-P3-1-review-notice-display.md](../design/S2-P3-1-review-notice-display.md)
- 状态：**02 P3-1 完成**；S2 进行中（8/12）
- 覆盖：`02 P3-1`

## 修改（`src/client/settings/params.ts` effectiveValue）

- 从 snapshot.value/base 取出 raw 后：若 `field.key==='reviewNotice' && typeof raw === 'boolean'` 返回 `raw ? 'all' : 'off'`
- 设置页 select 的 value 与运行时 `resolveReviewSettings` 的 True→all / False→off 映射一致；不再显示无效 'true'/首项 errors
- 非布尔字符串/其它字段原样返回

## 测试

`tests/rows/config-schema.test.ts` legacy reviewNotice 测试追加：

- `effectiveValue({value:{reviewNotice:true}}, noticeField) === 'all'`
- `effectiveValue({base:{reviewNotice:false}}, noticeField) === 'off'`
- `effectiveValue({value:{reviewNotice:'errors'}}, noticeField) === 'errors'`
- 既有 schema validate(true/false)、resolveReviewSettings 映射测试保持

## 验证（2026-12-19）

- 定向：config-schema.test：**8/8 pass**
- 全量默认测试（lab `s2-p3-1-full.log`）：**579/579 pass，0 fail，0 skipped**
- `verify-budget`：`verdict 0`，violations=[]；`src.client 6,993/7,500`、`src.total 40,969/50,000`、`src.maxFile 598/600`、`tests.lines 21,718/55,000`
- 未发布、未打 tag

## 剩余

- S2 剩余：UI-05/06/07/13（4 条）
