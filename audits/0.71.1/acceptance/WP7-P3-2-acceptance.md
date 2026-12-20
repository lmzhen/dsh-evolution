# WP7 P3-2 验收：health 分析失败时 citations.error 透传

- 日期：2026-12-19；设计：[WP7-P3-2-citations-error.md](../design/WP7-P3-2-citations-error.md)
- 状态：**P3-2 完成（现状已修复 + 回归锁定）**；WP7 仍进行中
- 覆盖：`02 P3-2`

## 代码现状核对（`src/domain/review/analyzers.ts`）

- `AnalyzerReport['citations']` 类型含 `error?: string`
- `analyzeReview` 构造 citations 后：
  - 若 `switches.citations` 且 `health.error !== undefined` → `citations.error = health.error`
  - 若 `!switches.health` → `citations.error = 'health analyzer is disabled'`
  - `healthOf()` 捕获 assessHealth 异常返回 `{report:null,error:message}`
- 结论：P3-2 失败透传已在当前代码存在，无需重复改源码；本片补回归测试锁定

## 测试

`tests/review/review-service.test.ts` 新增 `WP7 P3-2: health analyzer failure surfaces citations.error instead of clean zero findings`：

- `new ReviewService(f.host, { health: { assessHealth(){ throw new Error('scan failed') } } })`
- `analyze().citations.error === 'scan failed'`，findings 为空数组
- 注：analyzerSwitches 当前 health/citations 恒 true，disabled 分支为防御式；未新增禁用开关

## 验证（2026-12-19）

- 定向 review-service.test：**13/13 pass**（测试改名后未重跑全量，语义断言未变）
- 全量（lab `wp7-p3-2-full.log`）：**583/583 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.total 41,023/50,000`、`src.maxFile 598/600`、`tests.lines 21,812/55,000`
- 未发布、未打 tag

## 剩余

- WP7：P2-3/4/8 剩余项/9/10/11/12、P3-3 等
- 其它 WP 见 PROGRESS
