# B9 设计：门禁、文档、发布

- 日期：2026-11-30
- 状态：vendor test 入口已落地；gate 合并/schema/发布待续
- 范围：21 的 B9（P1-16/17 + P2/P3）
- 不变量：门禁脚本数量下降、规则声明式、发布证据与 claim 同层、vendor test 进门禁、fresh profile 验收。

## 1. 现状

- 家族有 6 个 `verify-*-single-source` 脚本 + 一套 `guards.mjs`/`gate-manifest`；
- `verify-io-single-default` 已被扩展为 IO/锁/分层/barrel/fallback/文案/locale 的复合门禁；
- vendored engine 有 `node --test`，但需要 `mergeModelsRoot` 的 int8 模型；当前本机模型根缺失，vendor 套件不能直接跑；
- `bundle-rows.json` 与 host/all spec 体积大；
- 文档仍含历史批次描述，未生成当前包/层/path 图；
- 发布链：tag CI + OIDC，scope `@lmzhen`，不建 GitHub Release。

## 1.1 已实施（2026-11-30）

- 新增 `packages/scripts/vendor-engine-test.mjs`；
- 有模型时跑 `node --test`，无模型时输出 `SKIP — model root missing ...` 并退出 0；
- `package.json` 增加 `test:vendor`；
- 当前本机缺 `potion-multilingual-128M-int8`，所以状态是显式 SKIP，不是 pass。

## 2. 门禁收敛

### 2.1 声明式 scanner

把 6 个 `verify-*-single-source` 合并为一个 `verify-single-source.mjs`：

```
rules: [
  { id, globs, forbidden?: regex, required?: regex, allow?: globs, note }
]
```

- 规则表数据化，不再一脚本一逻辑；
- 每条规则保留原 drill 语义；
- gate id 数量下降：6 个脚本 gate → 1 个；退役的脚本删除。

### 2.2 删除无行为 gate

- 只断言“函数存在/字符串出现”的 gate 删除；
- 保留：
  - 运行器 gate；
  - 变异/drill gate；
  - 发布字节/证据 gate；
- gate 总数目标：≤ 90（当前 103）。

### 2.3 vendor test

- `node --test vendor/skill-merge-pipeline/test/*.test.js` 进入 `pre-tag` 车道；
- 需要模型时，测试启动前检查 `mergeModelsRoot`，缺失则 **skip + 明确原因**，不伪造 pass；
- release evidence 记录 vendor 测试状态和模型根；
- 当前本机模型根缺失，登记为发布前阻塞项（需恢复 `potion-multilingual-128M-int8`）。

### 2.4 bundle schema

- `bundle-rows.json` 用 zod/JSON-Schema 校验；
- host/all `cordis.patch.yml` 大 spec 收敛为：
  - schema 校验；
  - 闭包/互斥两条行为测试。

## 3. 文档

- `docs/developer/architecture.md` 拆“当前/历史”；
- 生成包/层/path 图，删死 path；
- 发布 evidence、迁移/回退、UI 验收同层；
- `packages/INSTALL.md` 更新 v1→v2 自动迁移、两 provider、fallback 表、locale。

## 4. 发布

- 旧 family 小版本；不发布新包；
- 版本号由用户确认；
- tag CI + OIDC，scope `@lmzhen`，不建 GitHub Release；
- fresh npm profile：
  - 安装、诊断、合并建议；
  - Key 空/有/无效/清除；
  - 降级可见；
- UI 真机截图：主面板、设置、merge；
- 回退演练：旧版本读取 v1 字节/MVCC head 边界写入 release notes。

## 5. 验收

- 全量 gates 绿；
- vendor test 状态有证据；
- bundle schema；
- release evidence 与 claim 同层；
- 全量 spec、构建、CI static/unit/release 绿；
- 独立复核 P0/P1=0。
