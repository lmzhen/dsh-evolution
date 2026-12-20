# WP3 G-02 验收：GraphService.readGraph()/node() 在单次 home.read 快照内读技能树、正文、记忆

- 日期：2026-12-20；状态：**G-02 完成（实现层面；未新增读次数专项断言，由现有 learning-graph 全测试验证行为）**
- 根因：readGraph 先 `skills.list()`（一次 home.read），每个技能 `skills.readDoc()` 又各自一次 home.read，记忆 entries 再单独一次；并发写会产出混合图。node(skill) 读 doc 与失败后 list 也分两次 read。
- 修改：
  - `src/domain/skills/skill-service.ts`：
    - `list(reader?: HomeReader)`：内部 read 闭包；提供 reader 时直接在同一 snapshot 查询，不提供时原 `host.home.read(read)` 行为不变
    - `readDoc(skillId, reader?: HomeReader)`：同上，内部 read(snapshot) 读 path/content/parse doc；外部可传 reader
  - `src/domain/skills/learning-graph.ts`：
    - `readGraph()`：整个技能 names/list + 每个 readDoc + related 提取 + memory/user `readMemoryEntries(reader,...)` + `buildLearningGraph` 全部包在一次 `this.#host.home.read((reader)=>{...})`；返回 `{graph,unreadable}`，诊断 record 在 read 回调结束后按 unreadable 记录
    - `node(id)` skill 分支：单次 `home.read((reader): GraphNodeRead => {...})`，在同一 reader 上 readDoc；doc null 时用同一 reader 的 `skills.list(reader)` 判断 unreadable/not-found；成功构造 node 返回
    - memory 分支原本已是单次 home.read；其余 parsed 逻辑不变
- 验证：全量（lab `wp3-g02-graph-snapshot-full.log`）**589/589 pass**；budget verdict 0（src.domain 17,668/30,000、src.total 41,139/50,000、src.maxFile 598/600、tests.lines 21,974/55,000）；`learning-graph.test` + `health-service.test` 定向 21/21 pass。
- 剩余：可补“monkeypatch home.read 计数===1”压力/结构性测试；WP3 M-01/M-02 记忆预算/证据口径等仍待。
