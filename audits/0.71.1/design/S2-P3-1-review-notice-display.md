# S2 单点 02 P3-1 设计：旧布尔 reviewNotice 在设置页映射为 all/off

- 输入：`02 P3-1（P3）`：schema 保留 z.boolean 旧值兼容，runtime 映射 true→all、false→off；client effectiveValue 直接返回 raw 布尔，设置 select 只有 errors/all/off，UI 显示无效值/首项 errors，invalidReason 禁用 Apply。
- 修复：`client/settings/params.ts effectiveValue` 取 raw 后对 `field.key==='reviewNotice' && typeof raw==='boolean'` 返回 `raw?'all':'off'`；其它字段/字符串原样。设置页与 runtime 同映射。
- 测试：config-schema legacy reviewNotice 测试追加 effectiveValue true/false/errors 断言；全量/budget 通过。
