# DCR-44：C3 CapabilityReport 增加事件边/死提供/死座位（G6）

## 背景

G5 债务 `C3-REPORT-EVENTS`、`C3-REPORT-SEATS`、`C4-DEAD-PROVIDES` 要求单一报告覆盖事件边、死提供与死座位；当前 `CapabilityReport.deadProvides/deadSeats` 恒为空数组，事件只有图审计，没有进入 C3 报告。

## 决定

1. `CapabilityReport` 增加/替换以下只读字段：
   - `eventEdges: readonly CapabilityEventEdge[]`：每行 `emits`/`consumes` 一条（direction、mode、policy）。
   - `deadEvents: readonly CapabilityEventEdge[]`：family 内无人 emit 且非平台事件的 consume 边。
   - `deadProvides: readonly CapabilityDeadProvide[]`：family `provides` 但无人 `requires/optional` 的服务（排除内部握手）。
   - `deadSeats: readonly CapabilityDeadSeat[]`：client entry 声明但平台 provider 缺失的座位；`remote.*` 嵌套命名空间不按 Context 服务判死。
2. 这些字段由**生成物**提供（`capability-report.generated.ts`，从 C1 图生成），不手写；生成器缺失/多余即红。
3. 现有 doctor 消费者继续只读 `missing/degraded/warnings`，不强制 UI 立即渲染新字段；字段是 C3 单一报告面，不是新诊断面。
4. 这是 C3 DTO 扩展，不影响 C2 访问器/C1 契约；旧的空实现删除。

## 回滚

删除生成的 facts 与四个字段即可回退到 G5 形态；不涉及持久数据。

## 验收

- generator `--check` green；
- `capability-report.spec.ts` 覆盖 event/dead 字段非空与分类；
- local/ci-static/full 绿。
