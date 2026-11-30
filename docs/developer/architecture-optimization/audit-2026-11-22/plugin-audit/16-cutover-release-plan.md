# DCR-86 cutover 与发布接入设计

- 日期：2026-11-30
- 状态：设计，未执行
- 前置：`15-release-readiness.md`
- 目标：把 `@lmzhen/dsh-evolution` 从 refactor 包接入现有 release 链，替换旧 family，且可回退。

## 1. 当前阻碍

1. 新包在 `packages/evolution` 根目录；`build-lib.mjs` / `build-client.mjs` / `prepare-release.mjs` 只扫描 `packages/evolution/<child>`。
2. 新包 `private:true`、版本 `0.0.0-refactor`；release 以旧 family 的 `evolution-host/package.json` 为版本源。
3. 旧 20 包仍是生产路径；新包只有 host+client 最小面板。
4. release evidence 仍按旧包矩阵生成。

## 2. 结构性选择

### 2.1 不移动包，扩展构建入口（推荐）

在三个脚本里新增一个"根包"入口：

- `build-lib.mjs`：若 `packages/evolution/package.json` 是产品包，执行 `tsc -p tsconfig.json`（已有 `build` 脚本）；
- `build-client.mjs`：扫描 `packages/evolution` 根 `dsh.client` 并调用 `packages/evolution/scripts/build-client.mjs`；
- `prepare-release.mjs`：把根包加入 sourceDirs，包名 `@lmzhen/dsh-evolution`；
- `family-facts/lint` 等按包名读取，新增根包映射。

优点：不移动 40+ 文件、不改所有脚本相对路径。

风险：根包与旧 family 目录共享 `packages/evolution`，`prepare-release` 的 staging 目录可能误扫旧子目录；用显式包名白名单隔离。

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
