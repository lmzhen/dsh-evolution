# WP7 P2-4 第一部分设计：completion 累计仅计 completed 回合

- 输入：`02 P2-4`：`#cumulative` 对所有 turnEnd 无条件累加 input.signals.toolCalls（包括 aborted/error），aborted 工具调用进入 completion 阈值；累计与 completionFired 仅内存重启丢失。
- 本片先修最直接的阈值污染：service.ts turnEnd `cumulative = (this.#cumulative.get(sessionId) ?? 0) + (completed ? input.signals.toolCalls : 0)`；非 completed 边界仍返回既有 cumulative 值但不增加。
- 剩余（P2-4 未完成）：将 completionToolCalls 持久化到 review.state 并跨 service 实例恢复；completionFired 持久化/rollback 语义；补重启/aborted 回归测试。验收：review 定向 + full + budget。
