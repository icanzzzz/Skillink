# M3 core store 台账

基线：68 静态用例 / 1,807 行（vitest 68 passed）。
目标：36–42 用例 / 1,030–1,150 行。
结果：42 静态用例 / 1,149 行（vitest 55 passed）。

## 删除台账

- package-store.test.ts: "rejects package names that collide case-insensitively" -> package-store.test.ts: "rejects duplicate and case-colliding package versions" reason=fixture-permutation（同一用例内断言 PACKAGE_EXISTS + 新版本可解析）
- package-store.test.ts: "creates skill-only, package-only, and mixed versions"（package-only fixture）-> package-store.test.ts: "creates skill-only and mixed versions" reason=strict-subset（packages 依赖键由 mixed 版本断言覆盖）
- package-store.test.ts: "does not create package.json when create rejects a cycle" -> package-store.test.ts: "rejects cycles and transitive skill conflicts without writing" reason=strict-subset（同一用例断言 `readFile(packageFile)` rejects ENOENT）
- package-store.test.ts: "removes the package entry when the last version is removed" -> package-store.test.ts: "removes an unreferenced version, cleans tags, and drops empty entries" reason=strict-subset（同一用例尾部断言 `packages.frontend` 为 undefined）
- package-graph.test.ts: "resolves a single package with one skill" -> package-graph.test.ts: "resolves nested packages and coexisting versions" reason=strict-subset
- package-graph.test.ts: "allows the same package name at different versions without a cycle" -> package-graph.test.ts: "resolves nested packages and coexisting versions" reason=strict-subset（断言 `base@1.0.0` + `base@2.0.0` 并存）
- package-graph.test.ts: "accepts a fully valid package file" -> package-graph.test.ts: "finds a cycle in any package version and accepts a valid file" reason=fixture-permutation（同一用例内 `validateAllPackages(valid)` 返回 undefined）
- import-skill.test.ts: "generates an auto version when version is omitted" -> import-skill.test.ts: it.each(folderNameCases) "derives name and version from a name-only folder with auto version" reason=strict-subset（断言 `/^1\.0\.0\+[0-9a-f]{8}$/`）
- import-skill.test.ts: "does not create package.json or route.json" -> import-skill.test.ts: "copies the whole folder, records integrity, and touches no package/route state" reason=fixture-permutation
- import-skill.test.ts: "reuses the same version when content is unchanged" -> import-skill.test.ts: "reuses unchanged content and backfills missing display metadata" reason=fixture-permutation
- import-skill.test.ts: "fills missing display metadata when the same version is reused" -> import-skill.test.ts: "reuses unchanged content and backfills missing display metadata" reason=fixture-permutation
- skill-store.test.ts: "creates a skill version without a source path" -> skill-store.test.ts: "creates a version without a source path and reuses the same integrity" reason=fixture-permutation
- skill-store.test.ts: "reuses the same version and integrity" -> skill-store.test.ts: "creates a version without a source path and reuses the same integrity" reason=fixture-permutation
- skill-store.test.ts: "tags an existing skill version" -> skill-store.test.ts: "tags an existing version and rejects missing skills or versions" reason=fixture-permutation
- skill-store.test.ts: "rejects tagging a missing skill or version" -> skill-store.test.ts: "tags an existing version and rejects missing skills or versions" reason=fixture-permutation
- skill-store.test.ts: "deletes unreferenced content and updates skill.json" + "removes the skill entry when the last version is removed" + "removes the empty skill parent directory when the last version is removed" -> skill-store.test.ts: "deletes content, keeps remaining versions, and drops the empty entry and parent" reason=fixture-permutation

## 恢复台账（auditor 第 1、2 条）

- package-graph.test.ts: "rejects cycles while collecting skill refs" -> 已恢复（原删除理由 strict-subset 不成立：生产唯一调用方 packages/core/src/skill-store.ts:284 `removeSkillVersion` 用未校验的 `readPackageConfig()` 结果直接调用，`packages/core/src/package-graph.ts:301-303` 的防御性 `PACKAGE_CYCLE` 分支无其他覆盖）。现用例断言 `toThrow(codeOf('PACKAGE_CYCLE'))` 且 `toThrow(/a@1\.0\.0 -> b@1\.0\.0 -> a@1\.0\.0/)`（环路径文本），run=2 断言同一 fixture。
- import-skill.test.ts: "expands environment variables in the source path" -> 已恢复（原删除理由 covered-by-layer 不成立：shared 的 path-expand 单测不覆盖 `packages/core/src/import-skill.ts:58` 的 `path.resolve(expandPath(input.sourceDir))` 组合）。设 `SKILLINK_IMPORT_TEST` 后 import `%SKILLINK_IMPORT_TEST%`，断言 `result.path` 等于 `getSkillDir(paths, 'demo', '1.0.0')`，finally 恢复/删除环境变量。

## 合并台账

- package-store.test.ts: 4 个非法版本用例 -> "rejects an invalid package version with $code: $label"（5 fixtures：no dependencies=PACKAGE_EMPTY / missing skill=VERSION_NOT_FOUND / missing package dependency=PACKAGE_NOT_FOUND / missing skill content=VERSION_NOT_FOUND / missing SKILL.md=SKILL_MD_MISSING；每行独立 `deps`/`damage` 与独立 `code`）
- package-store.test.ts: "refuses to remove a version referenced by any route" + "...by another package" -> "refuses to remove a version referenced by $label"（2 fixtures：route target=VERSION_IN_USE / another package=PACKAGE_IN_USE，每行独立 `seed`）
- package-graph.test.ts: 4 个环用例（self / two-node / three-node / cross-version）-> "rejects a $label"（4 fixtures，每行独立 fixture + 独立 message 正则）
- import-skill.test.ts: "rejects reuse when the existing content is missing" + "...has no SKILL.md" -> it.each(reuseFailures)（2 fixtures：VERSION_NOT_FOUND / SKILL_MD_MISSING，由 `damage` 区分）
- import-skill.test.ts: 4 个 folder-name 用例 -> "derives name and version from a $label"（4 fixtures：name@version / explicit overrides / name-only auto version / version-only + supplied name；每行独立 `assert(result)` 闭包）
- skill-store.test.ts: "refuses to remove a version referenced by a route package closure" + "...a tagged version" -> "refuses to remove a version referenced by a $label"（2 fixtures：route package closure / skill tag，均 VERSION_IN_USE，每行独立 `seed`）
- package-store.test.ts: "rejects removing a missing version" -> 并入 "removes an unreferenced version, cleans tags, and drops empty entries"（同文件同一 seed 内断言 `VERSION_NOT_FOUND`（9.9.9）+ 删除最后一个版本后 `PACKAGE_NOT_FOUND`，覆盖缺失版本与缺失条目两条契约）。注：该独立用例是 `def6110` 裁减期新增、`d34686d` 基线并无此用例，故本行是「新增后合并回成功路径」，净增覆盖，不是基线删除。
- skill-store.test.ts: "rejects removing a missing version" -> 并入 "deletes content, keeps remaining versions, and drops the empty entry and parent"（同一 seed 内断言 `VERSION_NOT_FOUND`（9.9.9）+ 删空后 `PACKAGE_NOT_FOUND`）。注：该独立用例是 `def6110` 裁减期新增、`d34686d` 基线并无此用例，故本行是「新增后合并回成功路径」，净增覆盖，不是基线删除。

## 最终用例清单（static / runtime）

| 文件 | static | runtime | 行数 |
|---|---|---|---|
| package-store.test.ts | 8 | 13 | 248 |
| package-graph.test.ts | 9 | 12 | 258 |
| package-check.test.ts | 3 | 3 | 139 |
| import-skill.test.ts | 13 | 17 | 266 |
| skill-store.test.ts | 7 | 8 | 156 |
| skill-store-failure.test.ts | 2 | 2 | 82 |
| 合计 | **42** | **55** | **1,149** |

## 相对初版台账的偏差（均未放宽断言）

- 恢复 2 条用例（见恢复台账）使 static 从 42 回到 44，为守住 36–42 区间，把 2 条「rejects removing a missing version」（package-store / skill-store）并入各自的删除成功用例（同一 seed，断言各自独立错误码），最终 42。
- 断言强度未降：错误码一律 `toMatchObject({ code })` 或 `codeOf(code)` 配 `toThrow`（共 33 处 `code: '…'`）；唯一 `rejects.toThrow(/failed to write/i)` 在 skill-store-failure.test.ts 且与 HEAD 完全一致（消息断言，非错误码放宽）。
- 只保留的真实平台差异：import-skill.test.ts 的 `process.platform === 'win32' ? 'junction' : 'dir'`（symlink 类型），6 文件基线本来没有 `skipIf`。
- 共享支撑层替换：本 6 文件不再有本地 `tempDirs`/`mkdtemp`/`afterEach rm`，统一用 `tempDir`/`pathExists`/`readJson`/`writeJson`/`makeSkillSource`（`@test-support`，全局 afterEach 清理）；skill-store-failure.test.ts 仅保留 `vi.mock('node:fs/promises')` + `vi.hoisted` 状态和重置 `state.failWritePath`/`state.failRemovePath` 的局部 afterEach。

## 验证

- 6 文件 vitest：6 passed / 55 tests passed（json reporter 逐文件 runtime：13/12/3/17/8/2）。
- `tsc -p tsconfig.json --noEmit` exit 0（本轮最终执行时并发 M5/M6 的 `packages/core/src/gc.test.ts` 类型错误已被其 owner 修好；此前该文件的 TS2345 曾使全仓 tsc exit 1，与 M3 无关）。
- 静态计数 42（`Select-String -Pattern '^\s*(it|test)(\.\w+)?\('`）、`Get-Content | Measure-Object -Line` 1,149（基线 1,807 同口径）。

## 备注

- 无 SUSPECTED BUG（`createPackageVersion` 对空版本体返回 `PACKAGE_EMPTY` 属既有契约，已用 fixture 满足而非放宽断言）。
- OUT-OF-SCOPE：repo 级 `packages/core/src/gc.test.ts` 类型错误（并发 M5/M6 文件，未修）。
- 无 NEEDS HELPER：`@test-support` 现有 5 个导出足够。
- 未改生产代码、未改 `test/support/**`、未碰其他模块文件、未做任何 git 写操作。
