# WP5 F10 验收：HealthRowsData.scan 完整 DTO（partial + unreadable/supportUnknown/supportIncomplete/truncated/reasons）

- 日期：2026-12-20；状态：**F10 完成（契约/路由/测试；docs/features.md 若仍只写 complete|unavailable 另行同步）**
- 根因：shared/contract.ts HealthRowsData.scan 仅 `{status:'complete'|'unavailable'}`，但 routes querySkillHealthRows 返回 HealthService.assessHealth().scan 真实对象（status complete|partial + fields）；客户端也读取 partial/unreadable；强转掩盖。
- 修改：
  - `src/shared/contract.ts`：新增导出 `HealthScan { status:'complete'|'partial'|'unavailable'; unreadable:string[]; supportUnknown:string[]; supportIncomplete:string[]; truncated:boolean; reasons:string[] }`；HealthRowsData.scan 改为 HealthScan
  - `src/platform/routes.ts` querySkillHealthRows：去掉 `toJsonValue(scan ?? {status:'unknown'}) as`；无 scan 时显式 fallbackScan `{status:'unavailable',unreadable:[],supportUnknown:[],supportIncomplete:[],truncated:false,reasons:[]}`；有 scan 原样作为 HealthScan 返回（不再强转 unknown）
  - `tests/platform/routes.test.ts` skillHealth.rows 用例类型改为完整 scan 字段，并 deepEqual status complete 的完整对象（数组空、truncated false、reasons []）
- 验证：routes.test 5/5 pass；全量（lab `wp5-f10-health-contract-full.log`）**591/591 pass**；budget verdict 0（src.shared 2,659/2,712、src.platform 3,978/4,000、src.total 41,202/50,000、src.maxFile 598/600、tests.lines 22,037/55,000）。
