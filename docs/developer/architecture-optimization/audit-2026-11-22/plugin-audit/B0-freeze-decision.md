# B0 冻结决定（ADR）：允许进入 B1，native/CI 基线后移

- 日期：2026-11-30
- 状态：Accepted（有约束）
- 决策：B0 能力矩阵/入口清单冻结，B1 可以开始；本地镜像只以 overlay lane 为基线，native fast lane 与全量 gate 绿作为 **B1 合并前/发布前硬门**，不是 B1 编码前置。
- 理由：
  1. mirror 是发布载体，`node_modules` 只有部分链接、无 lockfile；原生 lane 在本地不可复现（直接缺模块；junction 后缺 client-kit generated alias）。
  2. overlay lane 已提供 804 fast / 2575 full 的可用信号；测试路径契约已修；剩余失败是 flake/gate 环境（已分类）。
  3. 继续以“本地无法跑 native”阻塞 B1 不会提高正确性，只会把风险推给以后。
- 约束（违反即回退本 ADR）：
  - B1 代码只改旧 family，不碰平台；不发布。
  - CI/native 的正式布局是“平台 checkout + `packages/evolution` overlay”；B0 的 overlay lane 就是该布局。`harness-rc5` overlay fast 817/817、full 2589/2589 已从提交 SHA 取得，作为 B2 前置证据；mirror 原生布局只是发布载体，不作为 CI 替身。
  - B1 已在本地提交（8c92b2d3a）并完成独立复核；B2 可以开始，但正式 CI 全绿仍是发布前硬门。
  - local gate 7 fail 中唯一非环境项 `gen-retrieval-contract` 必须在 B1 前处理或在 B1 同批修复；其余 6 项环境失败必须在 CI 复跑。
  - 两个 flake（target-claim、skill-observations）登记为 B1/B9 测试债；不得把单次绿色写进 release evidence。
- 回退：如果 native CI 暴露 B0 矩阵/入口错误，回退到本 ADR 之前，重新冻结；B1 未合并时直接丢弃分支。
- 到期：B1 合并前；过期未取得 native/CI 绿则本 ADR 失效，B1 不得继续。
