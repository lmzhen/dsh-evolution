# WP3 G-01 验收：HealthService.rows() 与 assessHealth().rows 对同一技能同一 verdict

- 日期：2026-12-20；状态：**G-01 完成**（G-02 GraphService 单快照仍未做）
- 根因：rows() 把 skill-level drift over 信号 promotion 到 healthy/warn 行（→warn）；assessHealth() 直接 buildHealthRows 原始行，没有 promotion，导致同技能两入口 verdict 不同。
- 修改（`src/domain/skills/health/health.ts`）：
  - 抽出私有 `#healthRows(snapshot, thresholds, drift = computeDriftSignals(...))`：buildHealthRows + 对 drift.skills 任意 signal verdict==='over' 的技能，把 healthy/warn 行提升为 warn；返回行数组
  - `rows()`：单次 snapshot + thresholds，调用 `#healthRows(snapshot, thresholds)`
  - `assessHealth()`：使用其本次 snapshot 与已计算的 drift，调用 `#healthRows(snapshot, thresholds, drift)`，不再直接 buildHealthRows；单快照内 rows 与 library/skills/warned 一致，不增加额外 snapshot/阈值读取
- 测试（`tests/domain/health-service.test.ts` rows promotion S3-01 用例）：
  - 对 narrow_name over 的 pr-123，`report.rows` verdict 也 === 'warn'
  - `assert.deepEqual(report.rows, health.rows())` 两入口完整行数组一致（无写入下）
- 验证：health-service.test **18/18 pass**；全量（lab `wp3-g01-health-rows-full.log`）**589/589 pass**；budget verdict 0（src.domain 17,664/30,000、src.total 41,135/50,000、src.maxFile 598/600、tests.lines 21,974/55,000）。
- 剩余：G-02 GraphService.readGraph()/node() 多 home.read 单快照；M-01/M-02 等见 PROGRESS。
