# 0.72.0 public npm real-machine installation acceptance

Date: 2026-12-20 (Asia/Shanghai). This is a post-publication acceptance run on the real Windows test machine, not the earlier local isolated-registry rehearsal.

## Scope and source

- Release under test: `@lmzhen/dsh-evolution@0.72.0`, `@lmzhen/dsh-evolution-all@0.72.0`, `@lmzhen/dsh-evolution-host@0.72.0`, published by GitHub Actions run 50616972734 with npm OIDC provenance.
- Client: global `dsh` `0.3.0-rc.2`, Node `v26.4.0`, pnpm `11.17.0`, Windows.
- Source: public `https://registry.npmjs.org` only, explicitly passed to `dsh plugin`; each home used a brand-new store under the lab root. No local isolated registry or local tarball was served or installed.
- Lab root: `D:\dsh\_lab\evolution-1.0\r83-public-072`. `home-all` and `home-host` did not exist before the run; all acceptance installs, dumps and boots used one of these isolated lab homes.

## Fresh installs

Commands (separate process environment per home; `DSH_HOME` pointed to the new lab home so the existing user home/profile was untouched):

```powershell
dsh plugin --profile web add '@lmzhen/dsh-evolution-all@0.72.0' --registry=https://registry.npmjs.org/ --store-dir=<lab>\pnpm-store-all
dsh plugin --profile web add '@lmzhen/dsh-evolution-host@0.72.0' --registry=https://registry.npmjs.org/ --store-dir=<lab>\pnpm-store-host
```

Observed results:

| Home | Result | pnpm output | Installed direct / runtime |
|---|---|---|---|
| `home-all` | exit 0, `web` profile initialized by DSH | resolved 9, reused 0, downloaded 9, added 9, done 6.6s | `@lmzhen/dsh-evolution-all 0.72.0` / `@lmzhen/dsh-evolution 0.72.0` |
| `home-host` | exit 0, `web` profile initialized by DSH | resolved 9, reused 0, downloaded 9, added 9, done 5.9s | `@lmzhen/dsh-evolution-host 0.72.0` / `@lmzhen/dsh-evolution 0.72.0` |

pnpm printed the non-fatal peer-dependency advisory, then completed both installs with exit 0. The DSH profile manifest pins the requested 0.72.0 bundle and adds that bundle plus runtime to `minimumReleaseAgeExclude`. Both lockfiles resolve family integrity to the same SHA-512 values returned by public npm: runtime `sha512-VvxKqYiH6xfKYWpyifKm7eGwrRkMgDhq9KtPyVs6JPyr6uCm9C5mE//Dc50b9bHdcTZFOWC1Ir1ruBMTMrVbvw==`, all `sha512-rerGxvk65NdywiIKKM1xwptVYhyuNdYR+IyHN8+UXUXJIqMoap7F1g5LLgb8ESSHdkv/v52K2SHOEZQrMKua6g==`, host `sha512-OZyR/lHHKKbJpK8agtIl70Loh0rhbyx7wOcfF3DG29d0+FeZ+w/UU853W1aBKT36gB9sZBgsSSfBE6m70T4dfA==`. Installed runtime manifest also carries the release-rewritten test-only devDependencies (`@deepseek-ai/cordis ^4.2.0`, `typescript ^6.0.3`), confirming these are the published artifacts.

Raw logs: `logs\all-add.log`, `logs\host-add.log`.

## Composed profiles

`dsh --profile web --dump-config` was run with each isolated home; both exited 0. Parsing the final bundle section gave:

| Form | Rows | Row IDs | Bare roots | Loads client |
|---|---:|---|---:|---|
| all | 12 | runtime, memory, skills, skill-authoring, skill-search, skill-health, review, evolution-approval, curator, merge, maintenance, ui | 1 | yes |
| host | 8 | runtime, memory, skills, review, evolution-approval, curator, merge, maintenance | 0 | no |

Raw dumps: `logs\all-dump.log`, `logs\host-dump.log`.

## Real `dsh web` and read-only APIs

Both homes were booted as real web apps: `dsh --profile web --port 3258 --no-open` (all) and `--port 3259 --no-open` (host). Each boot log contains only its loopback URL (token redacted here); there were no warning/error lines. Authentication was verified by exchanging the one-time URL token for the instance's session cookie (303), after which `/` returned 200. The API was called through `POST /api/evolution/v1/query` with same-origin session credentials; an unauthenticated control was rejected.

For **each** of all and host, all eight zero-argument read-only operations returned HTTP 200, JSON `ok:true`, revision 0 on the fresh baseline:

| Op | Response top-level data keys |
|---|---|
| `overview` | skills, memoryEntries, pendingApprovals, mergePending, healthWarn, reviewFindings |
| `doctor.view` | generatedAt, view, home, services, diagnostics |
| `params.view` | params, groups |
| `review.view` | feedback, view |
| `curator.view` | status, suppressed |
| `maintenance.view` | status, report, facts, reachability |
| `merge.view` | counts, active, expired, readAt, notes |
| `skillHealth.rows` | rows, truncated, readAt, scan |

Raw evidence: `boot-api-evidence.json` (statuses, ok flags, revisions, data keys; no auth token).

## Browser/UI smoke

Headless Chrome `157.0.8103.81` at 1440×900 opened each server using a token login.

- **all**: document title `DeepSeek Harness`; sidebar includes “能力进化” alongside the standard DSH entries. Clicking it renders the Evolution workbench with navigation 总览/技能/记忆/复核/审批/合并/整理/维护/健康/诊断与参数. The overview settled from its loading state to live cards, including “现在没有需要你处理的事” and zeros for skills, memory entries, pending confirmations, merge pending, review findings and health warnings on the fresh home. Health and diagnostics pages rendered their actual scanned content. Every navigation entry was present and clickable. The clean rendered overview is [public-all-overview.png](public-all-overview.png). Diagnostic result: console errors 0, uncaught exceptions 0, failed requests 0. This is a read-only UI smoke, not a write-flow or model-session test.
- **host**: title `DeepSeek Harness`; standard DSH shell renders, but there is no “能力进化” entry and clicking it returns no element. [public-host-initial.png](public-host-initial.png) records this. Console errors 0, exceptions 0, failed requests 0.

Raw browser logs: `logs\browser-all-final.log`, `logs\browser-host.log`; structured summaries and body text: `browser-evidence\all-browser-result.json`, `browser-evidence\host-browser-result.json`. The browser was pointed only at the loopback test ports; its profiles are separate lab directories.

## Official G09 result

Command (working directory is the family repository):

```powershell
node packages/scripts/verify-published.mjs --root . --dist <lab>/r82-ci-evolution-dist --version 0.72.0 --registry-url https://registry.npmjs.org --fresh-evidence <lab>/r83-public-072/fresh-profile.json --json
```

`r82-ci-evolution-dist` is the extracted CI `evolution-dist` artifact, not the local Windows pack. Result: **exit 0**, `registry.mode=http`, `registry.source=https://registry.npmjs.org`, `fresh.found=true`, `fresh.rehearsal=false`, `violations=[]`, `cannotDecide=[]`. Per package:

| Package | Registry bytes | SHA-256 | Matches CI artifact | Metadata checks |
|---|---:|---|---|---|
| `@lmzhen/dsh-evolution` | 925321 | `5ce1a235f8130d71e25b2ef8798c6fcdb2057c4e50828f01e98def31462653aa` | true | integrity true, shasum true |
| `@lmzhen/dsh-evolution-all` | 4982 | `3c094fc0c7420ff4cf563a051eab8b5189539ae85e6472004d7e1c60043d54c9` | true | integrity true, shasum true |
| `@lmzhen/dsh-evolution-host` | 3928 | `503db89d9f5505ed9ac35df28ea627bf8d1dbc345081a77fa54674b145b1323e` | true | integrity true, shasum true |

Persisted report: `evidence/0.72.0-g09-public.json`. Persisted fresh evidence: `evidence/0.72.0-fresh-profile.json` (real homes, no `rehearsal` flag). This closes the public-registry fresh-profile installation/boot check for 0.72.0. It does not rewrite the historical 0.71.1 evidence and is not a new independent seven-axis review receipt.

## Teardown

After evidence capture the test-owned DSH Node processes and all Chrome processes using the `r83-public-072\browser-profile-*` directories were terminated. Ports 3258, 3259, 9263 and 9264 were verified closed and no processes with those commands/profiles remained. No acceptance install, config dump or web-server boot used the existing user DSH home/profile.
