# Evolution 0.72.1 发布证据

## 目的与基线纠偏记录

0.72.1 是在用户对 0.72.0 的 UI 漂移提出整改后发布的补丁，当时记录的视觉目标是**已发布 v0.71.1**。它恢复了 v0.71.1 的左侧分组导航、`.evo-skill-desc` 两行基础样式、设置页原灰色标记、记忆页两行事实布局，并保留了 0.72.0 的真实状态/契约修复。

发布完成后，用户指出其记忆中的“原界面”是更早期右上角选择子界面的模式；核对确认那是 **v0.69.1**（v0.70.0 的 1.0 重写改为左侧导航）。因此：**0.72.1 是“对齐 0.71.1”的补丁，不是“回到 0.69.1 外观”的发布**。0.72.1 已发布且不可撤回；后续目标 UI 设计见 [audits/0.72.2-ui-redesign](../0.72.2-ui-redesign/DESIGN.md)。

## 正式版本与 CI

- 正式 annotated tag：`v0.72.1`，tag object `34452f89dda23334c9aef931653f921a357a07a4`，绑定 release commit `829a5748d286a4da28ebde23a4a41e2c29e2c286`（`evolution-1.0`）。发布后 tag 不可移动。
- GitHub Actions release run：[50628715736](https://github.com/lmzhen/dsh-evolution/actions/runs/50628715736)，run number `2133`，event `push`，ref `v0.72.1`，overall `completed/success`。
  - build job `156222397297`（build + verify release）：`success`，`2026-12-20T13:03:35Z` → `13:07:54Z`。
  - publish job `156223838612`（publish to npm (OIDC trusted publishing)）：`success`。`npm-publish` 受保护环境 id `20016144300` 已由用户此前明确授权下批准；三包按 runtime → all → host 顺序通过 OIDC/provenance 发布。
- CI 工件（GitHub artifact）：
  - `evolution-dist` id `17367615725`，zip `941493` bytes，digest `sha256:8bce087d60ecf0f483bc0a22d6e54ae7ab15882e947fec6607e9363041ae0c01`。
  - `evolution-gates` id `17367406710`，zip `3579` bytes，digest `sha256:0cfe21e73ac423a816f7825587e92c0ea2ce25c58828985fdfbf224b6df1a73f`；`gates.json` verdict `pass`，G01–G08 全 PASS。仓库存档：`evidence/0.72.1-gates-ci.json`。

## CI 构建、测试与门禁

- GitHub Actions build job 全步骤成功（含 freeze、overlay、build-lib、prepare-release、family unit tests、G01–G08、artifact upload）。
- 本地 release commit `829a5748d` 全量家族测试：**636/636 pass，0 fail，0 skipped，0 cancelled**（`node --test "packages/evolution/tests/**/*.test.ts"`，175.7 s，隔离 `DSH_HOME`/`TEMP`）。
- 本地 G01–G08（同一 release tree + 本地 Linux/Windows 对照 dist）：**8/8 PASS**；G07 mutations **24/24 anchors killed**；G08 files 274/13/13，rows all=12/host=8。
- freeze：84 files / 31 assets（新增 `packages/evolution/src/client/view-feedback.ts`；allowedPaths/allowedAssets 均为空，无豁免）；CI 第 9 步 `Verify frozen 0.72.1 user surface and embedded assets` 在 Linux 上成功。
- 预算：src.client 6753/7500，src.total 41091/50000，src.maxFile 598/600，tests.lines 23449/55000，tests.specs 134/450，tests.maxSpec 922/1000，scripts.lines 7977/8000。

## 公共 npm 工件字节

以 CI `evolution-dist` 为准（本地 Windows pack 的 runtime `931080 B` 与 Linux CI `931085 B` 不同，不用于绑定公共发布）：

| 包 | 版本 | 字节 | SHA-256 | npm `dist.integrity` | attestations |
|---|---|---:|---|---|---|
| `@lmzhen/dsh-evolution` | 0.72.1 | 931085 | `d2b4eef6110d238ad3040d7c8d46fb3b50045bbbdd5e441468c59feb09f561ce` | `sha512-vfMpyEyiYoTWOBk8tIrqF3bcQ4HNZN7/S8CJAYD7+QETLZ9/wMMGCToyauE+cEVTTCs/h8/S696kOM2IuWzJ2w==` | npm publish + SLSA provenance v1 |
| `@lmzhen/dsh-evolution-all` | 0.72.1 | 4984 | `c1dd58cba05bcc017ca7408884a0cfc14d84e66ce3cc03a8ee91b37f83726059` | `sha512-wLD/5DBMvwYwTWWCHF8Q9XVMQhJXdYh5gDEzJEQoFRyAKkw4nPx9LeBPGEwmyQBOspJzD93NxILR+4EiU64vpQ==` | npm publish + SLSA provenance v1 |
| `@lmzhen/dsh-evolution-host` | 0.72.1 | 3929 | `e6a052b78667e016a0eae8ce10ab6db4ddd897ee212d114da3392d90ee664b74` | `sha512-wj20P+NBz4pGwnLXU3U79REuERz3A8ZIbiFsU9ALxtsr1ogZs5GXwVm8lg4GIWSYWj+2OEndjhLF8jpLOuCc8w==` | npm publish + SLSA provenance v1 |

- 三包 registry `dist-tags.latest` 均为 `0.72.1`；版本可见并带 attestations（`https://registry.npmjs.org/-/npm/v1/attestations/@lmzhen%2f<pkg>@0.72.1`，predicateType `https://slsa.dev/provenance/v1`）。
- 官方 G09 `verify-published.mjs --root . --dist <CI evolution-dist> --version 0.72.1 --registry-url https://registry.npmjs.org --fresh-evidence evidence/0.72.1-fresh-profile.json`：**exit 0**，registry mode `http`，三包 `matches:true`，`dist.integrity`/`dist.shasum` 均 ok，violations 0、cannotDecide 0、rehearsal false。报告存档 `evidence/0.72.1-g09-public.json`。

## 公共 npm 新装真机验收（摘要）

完整记录见 [PUBLIC-NPM-FRESH-INSTALL.md](PUBLIC-NPM-FRESH-INSTALL.md)；截图在 [screenshots/public-npm-fresh](screenshots/public-npm-fresh)。

- 全新隔离 home `r88-public-0721/home-all` 与 `home-host`，Node `v26.4.0`、DSH `0.3.0-rc.2`、pnpm `11.17.0`、独立 store，从 `https://registry.npmjs.org` 安装，均 exit 0、reused 0 / downloaded 9 / added 9，安装版本 0.72.1。
- 两套宿主真实启动（3265/3266）：日志无 warning/error；`loginStatus 303`、root `200`；8 项只读 API 查询两次均 HTTP 200 / ok true（`evidence/0.72.1-boot-api.json`）。
- composed config：all 12 rows（runtime + 10 能力行 + ui），bareRoots 1，loadsClient true；host 8 rows，bareRoots 0，loadsClient false。证据 `evidence/0.72.1-fresh-profile.json`。
- Chrome `157.0.8103.81` CDP 真机打开 all 实例：10 个左侧导航全部可点击并渲染（总览/技能整理/记忆/复核/待我确认/合并建议/整理/维护/健康检查/诊断与参数），设置弹窗进入「能力进化」tab，真实渲染 8 张卡/44 字段，版本行显示 `0.72.1`，4 个未接入字段 disabled=true；console errors `[]`、exceptions `[]`、failed requests `[]`、HTTP 错误 `[]`。截图：`audits/0.72.1/screenshots/public-npm-fresh/01-overview.png`、`.../20-settings-top.png` 等。
- 限制（如实记录）：
  - 本次公共新装是空 home；技能长描述折叠/展开、记忆 token/char 行、旧/新/候选同数据对照的证据在 `audits/0.72.1-ui-restoration/screenshots/` 的 seeded 对照中，不在公共空 home 上重复声称。
  - host 形态本轮验证了启动、8 行/0 bare/0 client 的 composed config 与 API；未另拍 host 浏览器空白页截图（all 形态承担浏览器验收）。
  - 0.72.1 不是独立七轴 receipt；不把 0.71.1/0.72.0 的历史 receipt 冒充 0.72.1。

## 资产路径

- 恢复实现与多模态验收：`audits/0.72.1-ui-restoration/{PLAN.md,PROGRESS.md,ACCEPTANCE.md}`
- 0.72.1 发布后真机记录：`audits/0.72.1/PUBLIC-NPM-FRESH-INSTALL.md`、`audits/0.72.1/screenshots/public-npm-fresh/`
- 机器可读证据：`evidence/0.72.1-fresh-profile.json`、`evidence/0.72.1-g09-public.json`、`evidence/0.72.1-boot-api.json`、`evidence/0.72.1-gates-ci.json`
- 新方向设计稿（未发布、未改产品代码）：`audits/0.72.2-ui-redesign/DESIGN.md`
