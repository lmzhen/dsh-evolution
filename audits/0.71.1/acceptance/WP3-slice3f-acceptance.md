# WP3 Slice 3F 验收：健康 probe 显式正常/不完整/known-empty detail

- 日期：2026-12-19；设计：[WP3-slice3f-health-probe-details.md](../design/WP3-slice3f-health-probe-details.md)
- 状态：**Slice 3F 完成（H-01 部分收口）**；WP3 仍进行中
- 覆盖：`03 H-01` 的 dup_heading/overlong_line/narrow_name 正常文案、pointer partial、demand known-empty vs unknown

## 修改（`src/domain/skills/health/health-probe.ts`）

- `dup_heading`：无重复时返回 `['dup_heading=none']`（不再 `[]`）
- `overlong_line`：无超长行时返回 `['overlong_line=none']`
- `narrow_name`：无窄名 shape 时返回 `['narrow_name=none']`
- `probePointer`：`facts.partial` 时无论 missing 是否为空都显式 unknown：
  - missing>0：原 `unpointed=N so far` + 行 + “missing pointer is not proven”
  - missing=0：`pointer_missing=unknown (support scan incomplete; no missing pointers found so far)` + `support scan incomplete — completeness not proven`
- `probeDemand`：
  - `supportFiles === null`（未知）→ `not-enumerated (support files unknown)`
  - `supportFiles.length === 0`（已知枚举为空）→ `support-files=empty (enumerated)`

## 测试

`tests/domain/health-service.test.ts` 更新/新增断言：

- dup_heading/overlong_line/narrow_name 正常与 broken 目标均返回对应 `=none`
- pointer partialAllPointed 返回 partial unknown 两条提示（不宣称干净）
- known-empty demand 返回 `support-files=empty (enumerated)`；null unknown 测试保持
- 全量 health-service / health-legacy-feedback 回归

## 验证（2026-12-19）

- 定向：health-service + health-legacy-feedback：通过；health-service 18/18
- 全量默认测试：**578/578 pass，0 fail，0 skipped**（lab `wp3-slice3f-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,873/50,000`、`src.domain 17,534/30,000`、`src.maxFile 599/600`、`tests.lines 21,693/55,000`
- 未发布、未打 tag

## 剩余 / 未做部分

- H-01 未改 `body_size` probe 阈值/limit 比较输出（仍 `body=N chars`，facts 侧有阈值信号）；与 M-01 token 预算口径一起后续统一。
- WP3 其余：M-01/M-02、S-03 资源级读证据、G-01/G-02 健康/图单快照、D-03 preflight blob 等。
