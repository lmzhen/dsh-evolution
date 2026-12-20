# WP3 Slice 3F 设计：HealthService.probe 显式正常/不完整/known-empty detail，不再是空数组或 unknown

## 输入

`03 H-01（P3）`：computeProbe 多项“无问题”返回空 detail；known-empty support files 与 null unknown 同输出 not-enumerated；partial 但 missing 为空返回空 lines，无法区分干净与采集失败。目标：dup_heading/overlong_line/narrow_name 无问题输出显式 `=none`；pointer partial 且无 missing 输出 partial unknown 提示（不宣称完整）；demand: supportFiles===null → unknown；supportFiles.length===0 → `support-files=empty (enumerated)`（known-empty 与 unknown 区分）；保留有 finding 的现有逐条输出和其他 probe 行为（body_size 阈值细节留在后续 M-01/阈值统一）。

## 修改

- `health-probe.ts`：dup_heading/overlong_line/narrow_name map 空时返回 `['...=none']`；probePointer partial 分支 (当前只在 partial && missing>0 返回) 改为 partial 总返回（missing=0 时 lines=[]，追加 `pointer_missing=unknown (support scan incomplete; no missing pointers found so far)` + `completeness not proven`）；probeDemand 区分 null/empty。
- 测试 `health-service.test.ts`：更新 dup/overlong/narrow 正常期望为 `=none`；partialAllPointed detail 新提示；已知空 support demand 期望 `support-files=empty (enumerated)`，unknown null 保持原样；其余回归。
- 验收：定向 health tests + full；budget；PROGRESS WP3 更新。
