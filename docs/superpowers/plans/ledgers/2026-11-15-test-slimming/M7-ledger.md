# Task 7 (M7 CLI) 台账（最终）

基线：71 静态用例 / 1,964 行（`Get-Content | Measure-Object -Line`，不含空行）/ 71 vitest 全绿。
结果：38 静态用例 / 1,206 行 / 38 vitest 全绿 / `tsc -p tsconfig.json --noEmit` exit 0。

| 文件 | 基线用例 | 最终用例 | 基线下行 | 最终行 |
| --- | --- | --- | --- | --- |
| apps/cli/src/cli.test.ts | 32 | 14 | 1,028 | 538 |
| apps/cli/src/cli-git.test.ts | 19 | 10 | 491 | 311 |
| apps/cli/src/run.test.ts | 3 | 3 | 75 | 53 |
| apps/cli/src/mutation.test.ts | 4 | 4 | 149 | 136 |
| apps/cli/src/control-plane.test.ts | 7 | 4 | 145 | 100 |
| apps/cli/src/commit-message.test.ts | 6 | 3 | 76 | 68 |
| 合计 | 71 | 38 | 1,964 | 1,206 |

## 删除台账

| 文件 | 删除用例 | 覆盖者 | reason |
| --- | --- | --- | --- |
| apps/cli/src/cli.test.ts | "prints help and exits zero" | apps/cli/src/run.test.ts: "keeps the historical command order in help output" | covered-by-layer（help 退出码 0 与 Usage 文本由 run.test 断言，且此处还断言历史命令顺序，是严格超集） |
| apps/cli/src/cli.test.ts | "enables and disables targets and route packages" | apps/cli/src/cli-git.test.ts: "commits skill, package, target, and route mutations" | covered-by-layer（`target enable/disable`、`route enable/disable` 的参数解析、退出码、commit subject 均在该用例中逐条断言；route.json `enabled` 字段持久化属 core route 层职责） |
| apps/cli/src/cli.test.ts | "prints a human-readable language install report" | apps/cli/src/cli.test.ts: "installs, lists, selects, and removes the bundled language pack" | fixture-permutation（同一 install handler；文本输出断言 `Installed` / `Chinese (Simplified)` 原样保留在合并用例内） |
| apps/cli/src/cli.test.ts | "migrates v1 data and refuses entries without SKILL.md" 的成功半段 | apps/cli/src/cli-git.test.ts: "migrates a v1 home without git in one commit" | strict-subset（成功迁移 + 单提交由 cli-git 断言；`migrated/skillCount/packageCount/targetCount` JSON 形状仍由 cli.test "initializes the global config files and reports init/migrate JSON" 断言） |
| apps/cli/src/cli.test.ts | "initializes settings.json without overwriting existing settings" | apps/cli/src/cli.test.ts: "initializes the global config files and reports init/migrate JSON" | fixture-permutation（settings.json 存在 + 不被覆盖两条断言原样保留） |
| apps/cli/src/cli.test.ts | 旧 workflow 用例中的 `route.json.targets[0].packages.demo.resolved` 断言 | apps/cli/src/cli.test.ts: "prints import, package, target, and route mutation results as JSON" | covered-by-layer（`route add --json` 已断言 `{resolved:'1.0.0'}`；route.json 字段内容属 core route 层） |
| apps/cli/src/cli.test.ts | 旧 snapshot 用例中的 `snapshot.route.targets[0].id` 断言 | apps/cli/src/cli.test.ts: "applies, reports status, and switches target projection modes" | strict-subset（`target list --json` 断言 route.targets 内容、`route.json` 断言 mode，snapshot 仍断言 home/skills/packages/status/doctor/targetSkills） |

## 合并台账

| 文件 | 原用例 | 合并后 | 保留断言 |
| --- | --- | --- | --- |
| apps/cli/src/cli.test.ts | "initializes the three global config files" + "prints init and migrate results as JSON" + "initializes settings.json without overwriting existing settings" | "initializes the global config files and reports init/migrate JSON" (1 case) | route.json `{schemaVersion:2,targets:[]}` toEqual、package/skill/settings 存在、init/migrate `--json` toMatchObject、settings.json 不被覆盖 |
| apps/cli/src/cli.test.ts | "rejects a skill folder without SKILL.md" + "prints one structured JSON error when a JSON command fails" | "reports a SKILL.md failure in text and JSON modes" | 文本 stderr `SKILL_MD_REQUIRED`、退出码 1、stdout 为空；JSON stderr `{ok:false,error:{code:'SKILL_MD_REQUIRED'}}`、stdout 为空 |
| apps/cli/src/cli.test.ts | "imports a skill and supports the top-level add alias" + "derives name and version from a name@version folder" + "auto-generates a version for a plain folder" + "scans a folder for multiple skill packages" | "imports skills from explicit, folder-derived, and generated specs and scans folders" | 4 个用例的全部断言（alias、`demo@1.2.0`、`/^1\.0\.0\+[0-9a-f]{8}$/`、scan report toEqual） |
| apps/cli/src/cli.test.ts | "runs the skill -> package -> route -> apply workflow" + "switches a target between link and copy projections and rejects unknown modes" + "keeps status JSON on stdout when the report is unhealthy" | "applies, reports status, and switches target projection modes" | 全链路 apply/symlink、`status --json` ok、link→copy→link、route.json mode、`target list --json` toEqual、ROUTE_INVALID JSON、健康状态 exit 1 + stdout JSON + stderr 为空 |
| apps/cli/src/cli.test.ts | "removes route-resolved skill directories on target remove" + "checks package skill references and cleans affected target projections" + "replaces a same-name real directory during apply" | "cleans target projections on target remove and package check" | 三用例全部断言（含 `not.toHaveProperty('conflicts')`、`unmanaged.txt` ENOENT、`Removed target project-a`） |
| apps/cli/src/cli.test.ts | "returns one read-only snapshot containing config, health, and target skills" + "does not create control-plane files when snapshotting a missing home" | "returns a read-only snapshot and does not create files for a missing home" | home、skills/packages defined、status entries、doctor.ok、targetSkills toEqual、missing home 不创建任何文件 |
| apps/cli/src/cli.test.ts | "prints import, target, and route mutation results as JSON" + "parses repeated skill/package options" | "prints import, package, target, and route mutation results as JSON" | 4 个 `--json` 形状 + 重复 `--skill`/`--package` + package.json toEqual |
| apps/cli/src/cli.test.ts | "installs, selects, lists, and removes a language pack" + "installs the repository Simplified Chinese pack end to end" + "rejects an invalid language pack" | "installs, lists, selects, and removes the bundled language pack" | 文本安装输出、真实 pack JSON 形状（locale/nativeName/coverage）、active、locales/zh-cn.json、settings.json toEqual、list current/messages、use en、remove、invalid pack `LANGUAGE_PACK_INVALID` |
| apps/cli/src/cli-git.test.ts | "initializes both repositories with baseline commits" + "baselines an existing home that has no git repository" | "initializes both repositories and baselines an existing home" | `.git`×2、.gitignore、.gitattributes、双 baseline subject、existing home 单提交 |
| apps/cli/src/cli-git.test.ts | "commits skill add to both repositories" + "commits skill tag only to the control plane" + "ignores stray untracked files in the home" + "commits package, target, and route mutations" + "commits the remaining target, route, and package lifecycle" | "commits skill, package, target, and route mutations" | 双仓库 add subject、tag 只进 control、notes.txt 未入库且仍 untracked、package/target/route 3 条 subject + 9 步 lifecycle subject |
| apps/cli/src/cli-git.test.ts | "does not commit read-only, apply, package check, or dry-run commands" + "does not create an empty commit when nothing changes" | "does not commit for read-only commands or unchanged state" | 4 条只读命令 log 长度不变、重复 tag 不产生空提交 |
| apps/cli/src/cli-git.test.ts | "rejects writes when the control plane is dirty" + "does not mutate a dirty control plane when init is rejected" | "rejects writes and leaves the control plane untouched when it is dirty" | 两次 exit 1 + `GIT_DIRTY` + route.json 字节不变 |
| apps/cli/src/cli-git.test.ts | "reports runtime capabilities" + "lists git history as text and JSON" + "registers a successfully initialized control plane" | "reports runtime capabilities and lists git history as text and JSON" | `env --json` toEqual `{gitAvailable:true}`、history 文本 + JSON + SHA 正则、APPDATA/XDG + SKILLINK_HOME 注册后 `control-plane list --json` toMatchObject |
| apps/cli/src/control-plane.test.ts | "starts empty without a default control plane" + "requires a control plane for commands that need one" | "starts empty and requires a control plane for commands that need one" | list toEqual `{active:null,activeSource:null,controlPlanes:[]}`、snapshot exit 1 + `CONTROL_PLANE_REQUIRED` |
| apps/cli/src/control-plane.test.ts | "adds, switches, and reloads the home used by snapshot" + "switches to a deleted path and reports it in snapshot" + "lets SKILLINK_HOME override the registry" | "adds, switches, and resolves the active home from the registry, deleted paths, and SKILLINK_HOME" | 每段各自的 active/activeSource/home 断言、`stat` 校验、env override `activeSource:'env'` |
| apps/cli/src/commit-message.test.ts | "prefers the command path for the scope" + "derives a scope from changed files when the command is unknown" | "infers scopes from the command path or the changed files" | 12 条 inferScope 断言 |
| apps/cli/src/commit-message.test.ts | "builds a control commit message with command and changed files" + "omits the command line when there are no arguments" + "forces the skills scope in the skills repository" | "builds control and skills commit messages" | subject、`Command:` 行、`Changed:` 列表、skills scope、omitted Command |

## 新增用例

- apps/cli/src/cli.test.ts: "rejects unknown commands and unknown options with a usage error"（基线 6 文件无未知命令/选项覆盖；补 CLI_USAGE 契约：文本模式 exit 1 + stderr `unknown command` + stdout 为空；JSON 模式 exit 1 + stderr JSON `{ok:false,error:{code:'CLI_USAGE'}}` + stdout 为空）。
- apps/cli/src/cli.test.ts: "refuses to migrate a v1 entry without SKILL.md"（从原 migrate 用例拆出的失败半段；成功半段由 cli-git 覆盖）。

## 未删除、仅换共享支撑

- apps/cli/src/run.test.ts：3 用例全部保留，仅 `tempDir()`/`cliContext()` 替换本地临时目录与 stdout/stderr 捕获。
- apps/cli/src/mutation.test.ts：4 用例全部保留，仅 `tempDir('skillink-mutation-')` 替换本地 mkdtemp；`describe.skipIf(!gitReady)` 保留。
- 所有 `skipIf`/平台门控保留：cli.test/cli-git/mutation 的 `describe.skipIf`（git 不可用）、control-plane 的 `it.skipIf(!gitReady)`、cli-git 注册用例的 `win32 → APPDATA` / 其他 → `XDG_CONFIG_HOME` 分支。
