# Evolution 0.72.0 release evidence

Recorded from GitHub Actions API/artifacts and the public npm registry on 2026-12-20 (Asia/Shanghai).

## Identity

- Branch: `evolution-1.0`.
- Release commit: `b895993f511578a8c042ecf4093cf6407d72dbc2` (`fix(release): declare Cordis for real-plugin contract tests`).
- Preceding release-prep commit: `04824308094a5cecd29249e161b73e2a4ac4520a`.
- Formal annotated tag: `v0.72.0`, tag object `ee03a6757cd121bb57c86e9b6f5c8862fde3a4d9`, bound to the release commit. The tag was replaced once before any publication: its first target `048243080` failed the CI unit-test step; no npm version had been published. After the successful run below, this tag is immutable.
- GitHub Actions release run: [50616972734](https://github.com/lmzhen/dsh-evolution/actions/runs/50616972734), run number `2132`, event `push`, branch/tag ref `v0.72.0`, overall `completed/success`.
- Build job: `156185835282` `build + verify release`, `completed/success`.
- Publish job: `156187251964` `publish to npm (OIDC trusted publishing)`, `completed/success`, after the `npm-publish` required-reviewer environment was approved under the user's explicit release instruction.

## CI verification and artifacts

- Build log: `r82-ci-build-final.log`, 648291 bytes, SHA-256 `a33367441888f4966d15f2806a47404982f7a578acde9492b1445c0214a0f297`.
- Publish log: `r82-ci-publish-final.log`, 42557 bytes, SHA-256 `8657ffc1ef75b6f95d53af36906d2b1cbfbec1c8aec83fcf1ad90ca8754121fd`.
- Build: `check-freeze` 83 files and `check-assets` 31 symbols passed with the TypeScript supplied by the upstream checkout.
- Unit tests: total 631, pass 629, fail 0, skipped 2. The two skips are optional WP0 real-platform lanes reporting that the CI overlay did not auto-resolve `DSH_EVOLUTION_PLATFORM_SOURCE` (source anchors) and `DSH_EVOLUTION_PLATFORM_NODE_MODULES` (real LocalJobRegistry). They are not claimed as executed by CI. Local flat/overlay Windows checks independently ran 631/631, but are not substituted for the CI result.
- Gates artifact `evolution-gates`, id `17362970494`, GitHub digest `sha256:d5d713f4cb0209ec13e2ee4f7016bd4f599e91d9efcb1dc46ef29b46f3a1e52f`. Its `gates.json`: `verdict=pass`, `exit=0`; G01–G08 all `PASS`.
- Dist artifact `evolution-dist`, id `17362034978`, GitHub digest `sha256:055e3af3a8034f14183c6412cd1a3c1b3b026d1112804002fefdac8840374a6a`, 935717 bytes. Extracted manifest: version `0.72.0`, audit violations 0, publish order runtime -> all -> host.

## Published registry objects

Downloaded from `https://registry.npmjs.org` and hashed locally; all three npm `dist-tags.latest` values equal `0.72.0`.

| Package | Bytes | SHA-256 (CI artifact, manifest, registry download) | npm SHA-512 integrity |
|---|---:|---|---|
| `@lmzhen/dsh-evolution@0.72.0` | 925321 | `5ce1a235f8130d71e25b2ef8798c6fcdb2057c4e50828f01e98def31462653aa` | `sha512-VvxKqYiH6xfKYWpyifKm7eGwrRkMgDhq9KtPyVs6JPyr6uCm9C5mE//Dc50b9bHdcTZFOWC1Ir1ruBMTMrVbvw==` |
| `@lmzhen/dsh-evolution-all@0.72.0` | 4982 | `3c094fc0c7420ff4cf563a051eab8b5189539ae85e6472004d7e1c60043d54c9` | `sha512-rerGxvk65NdywiIKKM1xwptVYhyuNdYR+IyHN8+UXUXJIqMoap7F1g5LLgb8ESSHdkv/v52K2SHOEZQrMKua6g==` |
| `@lmzhen/dsh-evolution-host@0.72.0` | 3928 | `503db89d9f5505ed9ac35df28ea627bf8d1dbc345081a77fa54674b145b1323e` | `sha512-OZyR/lHHKKbJpK8agtIl70Loh0rhbyx7wOcfF3DG29d0+FeZ+w/UU853W1aBKT36gB9sZBgsSSfBE6m70T4dfA==` |

Registry `dist.attestations.provenance.predicateType` is `https://slsa.dev/provenance/v1` for each package. The publish log records three GitHub OIDC provenance statements signed and published to the transparency log (indices 4509427432, 4509428472, 4509429935), in runtime -> all -> host order.

The public-registry tarballs are byte-for-byte equal to the CI artifact. The Windows local candidate (`925315 B`, SHA-256 `ba9060e08aefd538f555a853f69fe33fc9ffdeb0c3c888e37b385803cc9aae82`) differs from the Linux CI runtime pack only as a separately packed candidate; it is not the published object. Historical `evidence/release-evidence.json`, `evidence/review-receipt.json`, and `evidence/host-readings.json` remain untouched and are not reused as evidence for this release. No new seven-axis independent receipt is claimed here.

## Post-publication real-machine acceptance

Later on 2026-12-20, the public npm release was installed into two brand-new isolated DSH homes on this Windows machine (`D:\dsh\_lab\evolution-1.0\r83-public-072\home-all` and `home-host`) using the actual global DSH `0.3.0-rc.2` CLI, Node `v26.4.0`, pnpm `11.17.0`, and a separate new pnpm store for each install. Both `dsh plugin --profile web add` commands explicitly targeted `https://registry.npmjs.org` and reported `reused 0 / downloaded 9 / added 9`. The fresh lockfiles contain the public registry integrity for runtime (`sha512-VvxK…Vbvw==`), all (`sha512-rerGx…Kua6g==`) and host (`sha512-OZyR/…4dfA==`), matching npm metadata; installed manifests report `0.72.0`.

- Composed config: all profile has 12 rows in canonical order `runtime,memory,skills,skill-authoring,skill-search,skill-health,review,evolution-approval,curator,merge,maintenance,ui`, one bare root, client loaded. Host profile has 8 rows `runtime,memory,skills,review,evolution-approval,curator,merge,maintenance`, zero bare roots, no client row.
- Real `dsh --profile web --port 3258 --no-open` and `--port 3259 --no-open` booted both profiles. Boot logs had only the local web URL, no warning/error. Token login returned 303, authenticated root returned 200, and each instance returned HTTP 200 with `ok:true` for all eight read-only Evolution queries: `overview`, `doctor.view`, `params.view`, `review.view`, `curator.view`, `maintenance.view`, `merge.view`, `skillHealth.rows`. Raw results: `r83-public-072\boot-api-evidence.json`.
- Headless Chrome `157.0.8103.81` opened the npm-installed all instance at 1440×900. The sidebar exposed “能力进化”; activating it rendered the workbench overview with seven live cards (skills/memory/approval/merge/review/health reminders, all zero on the fresh home). The ten navigation entries were present and clickable; health and diagnostics rendered scanned content. No console errors, uncaught exceptions, or non-cancelled failed network requests were observed. The host instance showed no “能力进化” entry and the same clean browser diagnostics. Screenshots and browser result JSON are under `r83-public-072\browser-evidence`; the clean overview is archived as [public-all-overview.png](public-all-overview.png).
- The official `verify-published` G09 was run with the public registry URL, the extracted CI `evolution-dist` artifact, and the new fresh-profile evidence: **exit 0**, registry mode `http`, source `https://registry.npmjs.org`, `freshFound:true`, `rehearsal:false`, violations 0, cannotDecide 0. All three downloaded registry tarballs reported `matches:true` and verified `dist.integrity` and `dist.shasum`. Persisted report: `evidence/0.72.0-g09-public.json`; fresh evidence: `evidence/0.72.0-fresh-profile.json`. Detailed record: [PUBLIC-NPM-FRESH-INSTALL.md](PUBLIC-NPM-FRESH-INSTALL.md).
- Cleanup: only the test-owned DSH Node processes and test-profile Chrome processes were stopped; ports 3258, 3259, 9263 and 9264 are closed. The user's existing DSH home/profile was not used for install or boot tests.
