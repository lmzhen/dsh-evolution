# 0.77.0 收口说明

本目录是 `562fae32c`/`e7c7e59c9` 时点的发布前候选证据：28/28 中 `longtasks` 当时为空样本（`tasks: []`），不能作为性能实测；`changes-acceptance-results.json` 的 `meta.otherOnly` 断言当时存在运算符优先级退化；验收脚本当时未入库。

**0.77.0 的最终证据已改写并重跑**：真实 `PerformanceObserver`（70ms 校准 + 20 卡观测 `[60,79,100,112,100]`，max 112ms ≤200ms）、29/29 通过、脚本入库，见 `audits/0.77.0/evidence/`。本目录历史文件保留用于追溯，不用于 0.77.0 发布声明。
