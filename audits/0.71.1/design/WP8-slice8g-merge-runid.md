# WP8 Slice 8G 设计：Merge 计划/提交保存 authoring runId，undo --run 可用

- 输入：`04 P2-10`。authoring runId 未写入 plan/commit，History 按 runId 永远查不到。
- 方案：MergePlanMeta 增加可选 runId；author 路径（Job author 返回 run.id / legacy opened.runId）通过 withAuthoringRun 写入 plan.meta.merge.runId；stageMergeJobDraft 若带 draft.runId 同样写入；apply 将 plan runId 作为 opts.runId 传给 VaultMemoryHome.apply（legacy.tx.meta runId）；propose 的 plan.meta 保存在 proposalMeta；approve 的 #proposalEvents 识别 meta.meta.merge.runId 并附加 legacy.tx.meta {runId} 事件，使 commit runId 可被 History/undo --run 查到。无 runId 旧计划保持无关联，不伪造。
- 测试：MergeService author port 返回 runId 时 plan.meta.merge.runId 为该 id；submit 直接应用后 home.read listTx({runId}) 可查到且 merge.undo({runId}) 成功；审批路径 approve 后 tx runId 同样保存。Job author port 成功结果返回 run.id。
