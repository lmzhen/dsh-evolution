# WP7 P3-2 设计/核对：health 分析失败时 citations.error 透传，不伪装零发现

- 输入：`02 P3-2`：health.assessHealth 抛错时 review citations 保持 enabled:true/findings:[]/incomplete:[] 无 error，读模型误以为检查干净。
- 现状核对：`domain/review/analyzers.ts analyzeReview` 已构造 `citations={enabled:switches.citations,findings:[],incomplete:[]}`，并在 `switches.citations` 下：
  - `health.error !== undefined` → `citations.error = health.error`
  - `!switches.health` → `citations.error='health analyzer is disabled'`
  - `healthOf()` catch → `{report:null,error:message}`；`AnalyzerReport['citations']` 类型已含 `error?:string`。
- 结论：P3-2 建议的失败 error 透传已在当前代码存在；本片仅补回归：review-service.test 新增 P3-2 用 fake health.assessHealth 抛 Error('scan failed') → analyze().citations.error='scan failed' 且 findings=[]。注意 analyzerSwitches 当前 health/citations 恒 true（disabled 分支为防御式，不新增未承诺的禁用开关）。
- 验收：review-service 13 pass；全量 583 pass；budget。PROGRESS 记 P3-2 完成。
