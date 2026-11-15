# M5 core route / target 台账

基线：80 静态用例 / 1,979 行（vitest 80 passed）。
目标：43–49 用例 / 1,130–1,250 行。

## 删除台账

- route.test.ts: "resolves a semver range to the highest matching package version" -> 合并台账（range+tag it.each）
- route.test.ts: "resolves a package tag" -> 合并台账（range+tag it.each）
- route.test.ts: "records the integrity of the full package closure" -> route.test.ts: "records an exact lock with the closure integrity" reason=strict-subset
- route.test.ts: "cleans target skills that are no longer needed when removing a route" -> route.test.ts: "cleans dropped skills on removal and keeps skills shared by another lock" reason=fixture-permutation
- route.test.ts: "keeps skills shared by another package when removing a route" -> route.test.ts: "cleans dropped skills on removal and keeps skills shared by another lock" reason=fixture-permutation
- route.test.ts: "cleans removed skills even when the target is disabled" -> route.test.ts: "cleans dropped skills on removal and keeps skills shared by another lock" reason=fixture-permutation
- route.test.ts: "removes a route entry without touching the target directory" -> route.test.ts: "cleans dropped skills on removal and keeps skills shared by another lock" reason=strict-subset（同用例内断言 target 目录仍是目录 + 二次 remove 返回 false）
- route.test.ts: "cleans target skills when disabling a package" -> route.test.ts: "cleans dropped skills when disabling a package and keeps shared ones" reason=fixture-permutation
- route.test.ts: "keeps skills shared by another package when disabling a package" -> route.test.ts: "cleans dropped skills when disabling a package and keeps shared ones" reason=fixture-permutation
- route.test.ts: "cleans dropped skills when a routed package changes version" -> 合并台账（enabled/disabled it.each）
- route.test.ts: "cleans dropped skills on a disabled target when a package changes version" -> 合并台账（enabled/disabled it.each）

- target.test.ts: "adds a target with an empty package route" -> 合并台账（mode it.each）
- target.test.ts: "adds a copy target" -> 合并台账（mode it.each）
- target.test.ts: "rejects an unknown target mode" -> 合并台账（add/switch 两个入口 it.each）
- target.test.ts: "rejects switching an unknown target mode" -> 合并台账（add/switch 两个入口 it.each）
- target.test.ts: "expands a tilde in a target path" -> target.test.ts: "expands tildes and environment variables in a target path" reason=fixture-permutation
- target.test.ts: "expands environment variables in a target path" -> target.test.ts: "expands tildes and environment variables in a target path" reason=fixture-permutation
- target.test.ts: "rejects duplicate target ids" -> target.test.ts: "rejects target ids that collide case-insensitively" reason=strict-subset（同 id 是大小写冲突的子集；后者断言 TARGET_EXISTS 错误码）
- target.test.ts: "rejects duplicate target paths" -> target.test.ts: "rejects duplicate and nested target paths" reason=strict-subset（原用例只断言 /target/i 消息；保留用例断言 TARGET_EXISTS 且新增相同路径断言）
- target.test.ts: "deletes route-resolved entries when disabling a target" -> target.test.ts: "cleans resolved entries when disabling a target and rejects a missing target" reason=fixture-permutation
- target.test.ts: "enables and disables a target" -> 合并台账（disable GC + enable + missing target 一个用例）
- target.test.ts: "removes a target without deleting the target directory" -> 合并台账（removeTarget 清理矩阵 it.each）
- target.test.ts: "removes resolved skill directories even when they are not managed links" -> 合并台账（removeTarget 清理矩阵 it.each，"copied-dir" fixture 保留真实目录语义）
- target.test.ts: "includes disabled targets and disabled package locks in cleanup" -> 合并台账（removeTarget 清理矩阵 it.each，disabled-target / disabled-lock fixture）

- target-entry.test.ts: "accepts a link to the expected source directory" -> 合并台账（ok 矩阵 it.each）
- target-entry.test.ts: "accepts a link to another directory with identical content" -> 合并台账（ok 矩阵 it.each）
- target-entry.test.ts: "accepts a real directory with matching content in copy mode" -> 合并台账（ok 矩阵 it.each）
- target-entry.test.ts: "rejects a link whose content differs from the expected skill" -> 合并台账（wrong-version link/copy it.each）
- target-entry.test.ts: "reports wrong-version for a modified copy directory" -> 合并台账（wrong-version link/copy it.each）
- target-entry.test.ts: "rejects a real directory in link mode without hashing it" -> 合并台账（link 模式 wrong-mode directory/file it.each）
- target-entry.test.ts: "rejects a regular file in link mode" -> 合并台账（link 模式 wrong-mode directory/file it.each）
- target-entry.test.ts: "reports a self-referential link as broken" -> 合并台账（broken-link it.each）
- target-entry.test.ts: "reports a broken link" -> 合并台账（broken-link it.each）
- target-entry.test.ts: "reports wrong-mode for a link in copy mode" -> 合并台账（copy 模式 wrong-mode link/file it.each）
- target-entry.test.ts: "reports wrong-mode for a regular file in copy mode" -> 合并台账（copy 模式 wrong-mode link/file it.each）

- target-graph.test.ts: "returns valid and invalid checks together" -> target-graph.test.ts: "reports invalid locks, accepts valid locks and refuses to resolve them" reason=fixture-permutation
- target-graph.test.ts: "rejects a lock mismatch from resolveTarget" -> target-graph.test.ts: "reports invalid locks, accepts valid locks and refuses to resolve them" reason=strict-subset（同一用例内断言 resolveTarget 抛 PACKAGE_INTEGRITY_MISMATCH）

- target-gc.test.ts: "resolves skills from all package locks including disabled locks" -> 合并台账（all-lock/active 解析 it.each，见合并台账）
- target-gc.test.ts: "resolves only enabled package locks as active target skills" -> 合并台账（all-lock/active 解析合并）
- target-gc.test.ts: "deletes copied directories from a copy target" -> target-gc.test.ts: "deletes resolved links and directories but skips files" reason=strict-subset（gcTargetEntries 不读 target.mode，真实目录删除路径已覆盖）
- target-gc.test.ts: "returns an empty list when the target directory is missing" -> target-gc.test.ts: "deletes resolved links and directories but skips files" reason=fixture-permutation（用例尾部删除 target 目录后断言返回 []）
- target-gc.test.ts: "removes only skills that are no longer required" -> 合并台账（enabled/disabled it.each）
- target-gc.test.ts: "removes all previous skills for a disabled target" -> 合并台账（enabled/disabled it.each）

- target-gc-failure.test.ts: "keeps route unchanged when deleting a resolved skill fails" -> 合并台账（rm 失败矩阵 it.each 5 fixtures）
- target-gc-failure.test.ts: "keeps route unchanged when package-disable GC fails" -> 合并台账（rm 失败矩阵 it.each）
- target-gc-failure.test.ts: "keeps route unchanged when route-remove GC fails" -> 合并台账（rm 失败矩阵 it.each）
- target-gc-failure.test.ts: "keeps route unchanged when route-add replacement GC fails" -> 合并台账（rm 失败矩阵 it.each）
- target-gc-failure.test.ts: "keeps route unchanged when target-disable GC fails" -> 合并台账（rm 失败矩阵 it.each）
- target-gc-failure.test.ts: "keeps already-deleted entries deleted when a later skill fails" -> 保留
- target-gc-failure.test.ts: "keeps route unchanged when deleting a resolved link fails" -> 保留
- target-gc-failure.test.ts: "reports the target path when inspecting the target directory fails" -> 保留
- target-gc-failure.test.ts: "keeps route unchanged when writing route fails after cleanup" -> 保留

- target-resolution.test.ts: "resolves the skills for a target" -> 合并台账（enabled/disabled-lock it.each）
- target-resolution.test.ts: "excludes disabled package locks" -> 合并台账（enabled/disabled-lock it.each）

## 合并台账

- route.test.ts: "resolves a semver range to the highest matching package version" + "resolves a package tag" -> "resolves $requested to $resolved" (2 fixtures)
- route.test.ts: "cleans dropped skills when a routed package changes version" + "cleans dropped skills on a disabled target when a package changes version" -> "cleans dropped skills when a package changes version on a $state target" (2 fixtures)
- target.test.ts: "adds a target with an empty package route" + "adds a copy target" -> "adds a $mode target with an empty package route" (2 fixtures)
- target.test.ts: "rejects an unknown target mode" + "rejects switching an unknown target mode" -> "rejects an unknown target mode via $entry" (2 fixtures)
- target.test.ts: "removes a target without deleting the target directory" + "removes resolved skill directories even when they are not managed links" + "includes disabled targets and disabled package locks in cleanup" -> "removes resolved skills but keeps unrelated entries for a $state target" (5 fixtures: link / copied-dir / copy-target / disabled-target / disabled-lock)
- target-entry.test.ts: 3 ok cases -> "accepts $description" (3 fixtures)
- target-entry.test.ts: wrong-version link + copy -> "reports wrong-version when a $mode entry differs" (4 fixtures: link / copy / link with an extra file / copy with an extra file)
- target-entry.test.ts: link 模式 directory + file -> "rejects a real $kind in link mode" (2 fixtures)
- target-entry.test.ts: self-referential + dangling link -> "reports a $variant link as broken" (2 fixtures)
- target-entry.test.ts: copy 模式 link + file -> "reports wrong-mode for a $kind in copy mode" (2 fixtures)
- target-gc.test.ts: "resolves skills from all package locks including disabled locks" + "resolves only enabled package locks as active target skills" -> "resolves all-lock skills separately from active target skills"
- target-gc.test.ts: "removes only skills that are no longer required" + "removes all previous skills for a disabled target" -> "removes only skills no longer required on $state" (2 fixtures)
- target-gc-failure.test.ts: 5 operation cases -> "keeps the route unchanged when $name fails to delete a resolved skill" (5 fixtures)
- target-resolution.test.ts: "resolves the skills for a target" + "excludes disabled package locks" -> "resolves target skills with disabled lock: $disabled" (2 fixtures)

## 最终用例清单（static / runtime）

| 文件 | static | runtime | 行数 |
|---|---|---|---|
| route.test.ts | 14 | 18 | 269 |
| target.test.ts | 12 | 18 | 200 |
| target-entry.test.ts | 6 | 14 | 134 |
| target-graph.test.ts | 3 | 3 | 94 |
| target-gc.test.ts | 6 | 7 | 165 |
| target-gc-failure.test.ts | 5 | 9 | 178 |
| target-resolution.test.ts | 3 | 4 | 87 |
| 合计 | **49** | **73** | **1,131** |

## 相对初版台账的偏差（均未放宽断言）

- route 拆出独立用例「removes a route entry without touching the target directory」（14 而非 13 静态），原 cleanup 用例的删除/共享保留断言并入 R11。
- target-entry ok 矩阵 3 行；wrong-version 增 link/copy with an extra file 共 4 行（原台账 2 行）。
- target.test.ts 自动 id 冲突：`deriveTargetIdDefault` 只 slugify 不去重，第二次 addTarget 抛 TARGET_EXISTS，故断言错误码而非自动去重。
- summarizeTargetSkills（packages/core/src/target-resolution.ts:30-58）不看 target.enabled，只按 lock 解析，故 resolution 的 disabled 维度只保留 disabled-lock（disabled-target 不产 []）。
- target-gc.removeObsolete 解析失败走 catch 后返回 []，用 `resolveTargetActiveSkillNames` rejects VERSION_NOT_FOUND 证明前置失败。

## 验证

- 7 文件 vitest：7 passed / 73 tests passed；verbose 抽查 target-entry/target.test 的 link 用例（win32= junction）实际执行 ✓。
- `tsc -p tsconfig.json --noEmit` exit 0。
- 静态计数 49、`Get-Content | Measure-Object -Line` 1,131（基线 1,979 同口径）。

## 备注

- 7 个文件当前均无 symlink/junction、路径逃逸、系统目录、大小写/盘根用例；`createDirectoryLink` 在 win32 下走 `symlink(...,'junction')`（packages/core/src/links.ts:44），相关 link/junction 语义用例全部保留（target.test.ts 的 removeTarget/disable 清理、route.test.ts 的 link 清理、target-gc 的真实目录/链接删除），未改为恒 skip。
- route 文件当前内容是 route entry 语义，不是 route.json schema；route.json 缺失/损坏 JSON 由 config-store.test.ts（M2）覆盖，本任务不重复保留。
- 无 SUSPECTED BUG；OUT-OF-SCOPE 两条（config-store 已覆盖 route.json 缺失/损坏；计划书所述 target-entry 独立 junction 用例在本仓库不存在，link 即 junction）；无 NEEDS HELPER。
