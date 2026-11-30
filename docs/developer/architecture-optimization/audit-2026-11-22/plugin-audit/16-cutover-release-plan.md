# DCR-86 cutover 与发布接入设计

- 日期：2026-11-30
- 状态：设计，未执行
- 前置：`15-release-readiness.md`
- 目标：把 `@lmzhen/dsh-evolution` 从 refactor 包接入现有 release 链，替换旧 family，且可回退。

## 1. 当前阻碍（2026-11-30 核对源码后修订）

1. `build-lib.mjs` / `build-client.mjs` / `prepare-release.mjs` 的 `evolutionRoot` 是 `packages/`，它们扫描 `packages/<child>`；新包 `packages/evolution` 正好是直接 child，**已被自动发现**，不需要移动包或改扫描规则。
2. 新包 `private:true`、版本 `0.0.0-refactor`；`prepare-release` 不删除 `private`，发布前必须置 false 并由 `--version` 覆盖版本；release 版本源仍是 `evolution-host`。
3. 旧 20 包仍是生产路径；新包只有 host+client 最小面板。
4. release evidence / gate 仍按旧包矩阵生成；tarball audit 可能不认识新包名。
5. ~~尚未跑 build-lib + prepare-release 干跑~~ **2026-11-30 已跑**：`build-lib.mjs` 全量成功；`prepare-release --dev-build --scope @lmzhen --version 0.0.0-dev` 打包 21 包，新包 `@lmzhen/dsh-evolution` 94 文件，含 `lib/client.js`、`lib/index.js`、`lib/types/index.js`、`cordis.patch.yml`。首次干跑暴露 prepare-release 的 YAML 同 scope 误报（新包名已是 @lmzhen），已修：release scope 与源 scope 相同的包跳过“未重写 scope”检查。

## 2. 结构性选择

### 2.1 保持位置，零扫描改动（已验证）

`packages/evolution` 是 `packages/` 的直接子目录，因此：

- `build-lib.mjs` 自动把它列入 `packages`，执行 `tsc -b` + tsdown；
- `build-client.mjs` 自动发现其 `dsh.client` 并生成 `lib/client.js`；
- `prepare-release.mjs` 的 `publishableDirs(packages)` 自动纳入它。

不需要 "根包入口" 改动。需要补的只有：

- 最终版本 / `private:false`；
- tarball/gate 对新包名的识别；
- dry-run 验证。

风险：tsdown 的 `entriesFromExports` 会把 `./client` 当 code entry 额外产 `lib/client/index.js`；不影响 `lib/client.js` loader artifact，但 tarball audit 需要允许两者。

### 2.2 移动包到 `packages/evolution/evolution`

- 移动 `src/tests/package.json/tsconfig/cordis.patch.yml/scripts`；
- `build-lib`/`build-client`/`prepare-release` 零改动；
- 代价：overlay 路径、文档、测试命令全部改；旧 family 根目录仍需保留其他包。

结论：优先 2.1；若 release 脚本改动超过 3 处，再移动。

## 3. 版本与 scope

- 最终版本：请用户确认；不得在 cutover 前发中间版。
- 包名：`@lmzhen/dsh-evolution`。
- 发布：tag CI + OIDC，scope `@lmzhen`，不建 GitHub Release。
- 旧包最后一版保留在 npm，不删除已发布版本；只从 profile bundle/依赖移除。

## 4. Cutover 步骤

1. 新包 `private:false`，版本设为最终号；`package.json` files 保留 `lib/**/*.js`、`lib/types/**/*.d.ts`、`cordis.patch.yml`。
2. 构建：`pnpm -r build` 或直接 `node packages/evolution/scripts/build-client.mjs` + tsc；确认 tarball 92 文件。
3. release 脚本加根包入口；本地 `node packages/scripts/prepare-release.mjs` 干跑，检查：
   - tarball 包含 `lib/types/index.js|d.ts`、`lib/client.js`、`cordis.patch.yml`；
   - 无旧 family 20 包进入新 release。
4. 迁移：
   - 旧 home 只读导入（已验 102 条）；
   - 新 store root `<profile.home>/dsh-evolution`；
   - 旧 `evolution/` sidecar 不动；标记 `legacyImport` commit；
   - 回退：删除新 store/新 bundle，恢复旧 profile bundle 即可，旧 state 未改。
5. profile 切换：
   - 新 profile 只装 `@deepseek-ai/dsh-base` + `dsh-web-app` + 新包；
   - 旧 profile 并行保留只读一段时间；
   - 命令名冲突：新包 `evolution`，旧 family 同命令；切换时只启用其一。
6. 真机验收：
   - 首启、升级、回退三次；
   - 命令/tool/route、client 设置页、旧 home 导入、Key 空/有/无效/清除、降级可见；
   - 截图入 `evidence/`。
7. CI：static/unit/release 全绿；release evidence 与 claim 对齐。

## 5. 回退边界

- 新包只写 `<home>/dsh-evolution`，不写旧 `evolution/`；
- 旧 family 继续可读旧 state；
- 新包卸载/删 profile 不影响旧 state；
- 原版本 tag 不移动。

## 6. 验收判据

- `npm pack` 92 文件，main/types/client 可解析；
- fresh registry install 后 `dsh web` 启动、设置页出现 `自我进化`、技能列表可读；
- 旧 home 导入 102 条、二次 0/102/0；
- 独立复核 P0=0/P1=0；
- 回退演练成功。
