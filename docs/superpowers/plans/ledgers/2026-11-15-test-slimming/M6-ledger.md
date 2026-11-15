# M6 台账 — core apply / migrate 精简

基线：63 静态用例 / 1,959 行（`Get-Content | Measure-Object -Line` 计非空行；原始行 2,187）
结果：**38 静态用例 / 1,237 行**（执行用例 70/70 passed，`.tmp/M6-after.json`）

| 文件 | 用例 前→后 | 行数 前→后 |
| --- | --- | --- |
| `packages/core/src/apply.test.ts` | 27 → 15 | 773 → 396 |
| `packages/core/src/rollback.test.ts` | 9 → 7 | 304 → 211 |
| `packages/core/src/gc.test.ts` | 8 → 3 | 192 → 156 |
| `packages/core/src/gc-failure.test.ts` | 2 → 2 | 92 → 71 |
| `packages/core/src/migrate.test.ts` | 9 → 5 | 372 → 237 |
| `packages/core/src/migrate-failure.test.ts` | 1 → 1 | 105 → 74 |
| `packages/core/src/control-plane-store.test.ts` | 7 → 5 | 121 → 92 |

所有文件只做两类动作：把同一契约的多个用例收进 `it.each` 数据行（每行独立期望值，错误码逐行保留），以及把临时目录脚手架换成 `@test-support` 的 `tempDir` / `makeSkillSource` / `pathExists`（全局 `afterEach` 清理，删除本地 `tempDirs`/`tempDir()`/`afterEach rm`）。断言强度未降低：`rejects.toMatchObject({ code })`、`details` 形状、`--json`/report/operations 的输出形状、`removedTargets`/`restoredSkills`/`removedSkills` 精确数组均逐行保留。

## 合并台账

- `packages/core/src/apply.test.ts`: "projects every skill in a package composition" + "projects skills through nested packages" + "deduplicates the same skill version required by multiple packages" -> `projects ...`（`MATRIX` it.each，10 fixtures）
- `packages/core/src/apply.test.ts`: "does not change the target on dry-run" + "does not create copies on dry-run" -> `does not write the target on a dry run ($mode)`（2 fixtures，link/copy）
- `packages/core/src/apply.test.ts`: "skips copy entries that already match the skill" + "skips links that already point at the correct skill version" -> `skips entries that already match the skill ($mode)`（2 fixtures）
- `packages/core/src/apply.test.ts`: "replaces a same-name real directory with a managed link" + "replaces a same-name regular file with a managed link" + "replaces a link in a copy target with a real directory" -> `replaces ... already present at the destination`（3 fixtures；目录行保留 `not.toHaveProperty('previousKind')` / `previousSourcePath`）
- `packages/core/src/apply.test.ts`: "skips an external link whose content matches the skill" + "replaces an external link whose content differs from the skill" + "replaces a broken link" -> `reconciles ...`（3 fixtures）
- `packages/core/src/apply.test.ts`: "does not write copies when the source skill is invalid" + "rejects a route whose skill content has no SKILL.md" + "does not write copies when the source integrity is invalid" + "rejects a route whose skill content was modified after import" -> `rejects ... before writing to the target`（4 fixtures；link/copy 各自一行，`details: { name, version }` 保留）
- `packages/core/src/rollback.test.ts`: "removes current targets, restores config, and re-applies in one commit" + "supports --no-apply by restoring configuration only" -> `restores config and re-applies every target` / `restores config only when apply is false`（`REAPPLY_ROWS` 2 fixtures，同一重量级场景：删 route entry、删 target、加 target，再回滚）
- `packages/core/src/rollback.test.ts`: "restores missing skill content from the skills repository" + "removes skill versions added after the target commit" -> `restores missing skill content ...` / `removes skill versions added after ...`（`SKILL_ROWS` 2 fixtures）
- `packages/core/src/gc.test.ts`: "reports all unreferenced skill versions in a dry run" + "respects maxAgeDays for recent skill versions" -> `reports every unreferenced skill version in a dry run` + `respects maxAgeDays ...`（`PLAN_ROWS` 2 fixtures）
- `packages/core/src/gc.test.ts`: "keeps skills referenced by a route package" + "keeps skills referenced through nested packages" + "counts disabled targets and disabled package locks as references" + "keeps tagged skill versions when keepTagged is true" -> 6 fixtures（`REFERENCE_ROWS`：frontend、nested、disabled target、disabled lock、tagged keep、keepTagged:false）
- `packages/core/src/gc.test.ts`: "collects skills referenced only by unused packages and doctor reports the dangling package" + "deletes collected skills and updates skill.json" -> `deletes unreferenced skill versions and reports the now-dangling package`（一个场景内先删后 doctor，两个契约都断言）
- `packages/core/src/migrate.test.ts`: "migrates a package, a skill, and a route target" + "preserves multiple versions and multiple skills" -> `migrates ...` / `preserves ...`（`SUCCESS_ROWS` 2 fixtures，第一个保留完整 v2 形状：integrity/fileCount/size/no `source`/package skills 映射）
- `packages/core/src/migrate.test.ts`: "rejects a package with no versions without writing new files" + "rejects missing content and missing SKILL.md" + "rejects invalid tags and missing route references" + "leaves the old skills.json and route unchanged after a failed preflight" -> `rejects ... without touching the v1 files`（`PREFLIGHT_ROWS` 5 fixtures；每行独立 `code`/`message`，且每行都断言 skills.json 与 route.json 字节不变 + 无 v2 文件）
- `packages/core/src/control-plane-store.test.ts`: "returns an empty registry when the file is missing" + "returns null when there is no env override and no active path" -> `returns an empty registry and no active home when nothing is configured`
- `packages/core/src/control-plane-store.test.ts`: "creates the first added directory and activates it" + "adds later control planes without changing the active one" -> `ADD_ROWS` 2 fixtures（首行保留含空格路径 + `stat` 成功）

## 删除台账

- `packages/core/src/apply.test.ts`: "rejects a route whose skill content is missing" -> `packages/core/src/apply.test.ts`: "does not project earlier targets when a later target fails validation" | reason=strict-subset（同一条 `VERSION_NOT_FOUND` 预检失败路径：省略的是"同一 VERSION_NOT_FOUND、仅 target 数不同"的重复布置；后者额外断言"失败前不写任何早前 target"，失败语义不弱化）
- `packages/core/src/control-plane-store.test.ts`: 无删除（7 → 5 全部为合并，见上）
- `packages/core/src/gc-failure.test.ts`: 无删除（2 → 2，仅脚手架替换）
- `packages/core/src/migrate-failure.test.ts`: 无删除（1 → 1，仅脚手架替换）
- `packages/core/src/rollback.test.ts`: 无删除（9 → 7 全部为合并）
- `packages/core/src/gc.test.ts`: 无删除（8 → 3 全部为合并）
- `packages/core/src/migrate.test.ts`: 无删除（9 → 5 全部为合并）

## 保留说明（高风险项）

- 回滚全部保留：完整回滚（删 target/恢复 config/重新 apply 一个 commit、`removedTargets`、rollback 提交 reason `skillink(rollback): restore <rev7>`）、幂等 `--no-apply`、回滚中途失败恢复 control plane 到起始 commit、`SKILL_CONTENT_NOT_IN_GIT`、`HISTORY_NOT_FOUND`、`GIT_DIRTY`、`LOCK_TIMEOUT`。
- 部分失败全部保留：apply 的 `SKILL_VERSION_CONFLICT`、`PACKAGE_NOT_FOUND`、`VERSION_NOT_FOUND` 不产生部分投影、4 行内容校验失败均断言目标条目不存在；gc 的"删除内容后写 skill.json 失败"与"删除内容失败保留 catalog 条目"；migrate 的"写 package.json 失败回滚已写文件"与 5 行 preflight 失败。
- win32 专有行为保留：`apply` 的 link/copy 分支（`isSymbolicLink`/`isDirectory`/`readlink` 解析到 `getSkillDir`）、`control-plane-store` 的 `APPDATA`/`XDG_CONFIG_HOME` 分歧、`gc-failure` 的 `rename`/`rm` 注入。
- `--json` / 结构化输出形状：`apply.test.ts` 保留 `report.ok` / `report.dryRun` 与 dry-run 下 `report.operations` 的 `toEqual` 深比较（operations 形状契约），以及 `SKILL_VERSION_CONFLICT` 的 `details` 形状（core 无 CLI `--json` 用例，CLI 输出属 M7，见下 OUT-OF-SCOPE）。

## 问题清单

- OUT-OF-SCOPE：计划书对 `control-plane-store` 写"保留创建/读取/损坏"，但基线 7 个用例中没有"损坏 registry"用例（只有文件缺失为空 registry）。本任务只做精简，未新增覆盖；如需损坏用例请在 M6 追加或归入后续任务。
- OUT-OF-SCOPE：`apply.test.ts` 基线不含 CLI `--json` 用例；`--json` 输出契约属 M7 CLI 测试，本次未新增。
- 无 SUSPECTED BUG：被合并/删除的用例与保留用例断言同一生产路径（`apply.ts` 全部 target 先 plan 后 execute；`migrate.ts` preflight 全部问题收集后统一 `IO_ERROR` 且写前失败；`gc.ts` 先删内容后写 catalog），未发现行为与断言不符。
- NEEDS HELPER：无（全部复用现有 `tempDir`/`makeSkillSource`/`pathExists`，未改 `test/support/**`）。
- 备注：`rollback` 的 `removeTarget()` 会同时删除该 target 在磁盘上的投影，因此 `apply:false` 场景下被删 target 的 skill 目录也不存在，已按实际行为断言（不是放宽，而是修正了原用例隐含的假设）。
