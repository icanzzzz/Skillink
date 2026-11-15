# M2 台账（先写台账，后改文件）

基线：87 静态用例 / 1,786 行（非空行，`Measure-Object -Line`）/ vitest 101。

## 删除台账（纯删除：删除后断言被合并用例完整承载）

- `packages/core/src/git.test.ts`: "detects git on PATH" -> `git.test.ts: "commits, reads history, and restores files"`（同一 `describe.skipIf(!(await isGitAvailable()))` 门控下真实执行 git init/add/commit/log/checkout）| reason=strict-subset
  - 注：被删断言 `expect(await isGitAvailable()).toBe(true)` 在门控内恒真、无法失败；git 可用的守卫职责由 `describe.skipIf` 门控承担，行为覆盖由保留的 git 实操用例承担。
- 其余被移除用例均为「合并」，断言逐条保留（见合并台账），不做纯删除。

## 合并台账

- `packages/core/src/json-store.test.ts`: "writes valid JSON and creates parent directories" + "writes keys in a stable order" -> "writes valid JSON atomically with stable key order and creates parent directories" (1 fixture，保留父目录创建 + 稳定键序整串断言)
- `packages/core/src/json-store.test.ts`: "returns the fallback when the file does not exist" + "reads an existing valid file" -> "reads an existing file and falls back when the file does not exist" (2 fixtures)
- `packages/core/src/paths.test.ts`: "prefers explicit paths over home" + "builds paths from an explicit home" -> "prefers explicit paths and falls back to an explicit home" (2 assertions)
- `packages/core/src/package-name.test.ts`: "finds a collision without flagging the exact same name" + "lists duplicate spellings" -> "detects collisions and lists duplicate spellings"
- `packages/core/src/package-name.test.ts`: "accepts semver" + "accepts auto versions with build metadata" + "returns undefined for an empty version" -> it.each 'normalizes %s' (4 fixtures，含空白串)
- `packages/core/src/skill-md.test.ts`: "returns undefined when there is no frontmatter" + "ignores malformed frontmatter instead of blocking import" -> it.each 'returns undefined for %s' (2 fixtures)
- `packages/core/src/skill-md.test.ts`: "does not end the frontmatter inside a YAML block scalar" + "does not keep non-scalar metadata values" -> "handles YAML block scalars and drops non-scalar metadata" (2 fixtures，断言原样)
- `packages/core/src/module-format.test.ts`: "declares every workspace as an ES module" + "points the desktop entry at an ESM .js file" -> "declares every workspace as an ESM package with a .js entry"
- `packages/core/src/module-format.test.ts`: "keeps CommonJS out of the source tree" + "routes the only CommonJS output through the preload entry" -> "keeps CommonJS confined to the preload entry"
- `packages/core/src/module-boundaries.test.ts`: "keeps desktop main and preload free of @skillink/core" + "prevents core from importing CLI, Electron, or React" + "keeps shared free of application packages" + "prevents CLI from importing Electron or React" + "prevents renderer from importing Node, Electron, or core" + "keeps desktop shared modules free of platform-only imports" -> it.each 'keeps $name within its allowed imports' (6 fixtures，规则集合逐条保留)
- `packages/core/src/folder-scan.test.ts`: "rejects a folder that exceeds the byte limit" + "rejects a folder that exceeds the depth limit" -> "rejects a folder that exceeds the byte or depth limit" (2 fixtures)
- `packages/core/src/skill-scan.test.ts`: "finds packages recursively and ignores folders without SKILL.md" + "falls back to SKILL.md frontmatter when the folder has no skill name" + "returns an empty package list when no SKILL.md exists" -> "finds packages recursively, falls back to frontmatter, and skips folders without SKILL.md" (4 包 + 空目录 fixture)
- `packages/core/src/skill-integrity.test.ts`: "accepts untouched library content" + "detects changed skill content" -> "accepts untouched content and reports changed content"
- `packages/core/src/git.test.ts`: "creates the control repo with ignore and attribute files" + "does not overwrite existing ignore entries" + "creates the skills repo with its own attributes file" + "rejects git commands outside a repository" -> "bootstraps both repos with ignore and attribute files and preserves existing entries"
- `packages/core/src/git.test.ts`: "keeps skills and settings out of the control repo" + "finds the last commit that touched a skill version" -> "keeps skills and settings out of the control repo and records skill path history"
- `packages/core/src/git-commit.test.ts`: "ignores stray untracked files in the home" + "commits only when the repository changed" + "rejects a commit without a message or buildMessage" -> "commits only tracked changes, ignores stray files, and rejects a missing message"
- `packages/core/src/git-lock.test.ts`: "clears a stale lock" + "times out when another writer holds the lock" + "releases the lock when the task fails" -> "clears stale locks, times out on a held lock, and releases after failures"
- `packages/core/src/language-store.test.ts`: "installs and lists a complete language pack" + "stores case-variant locales in one lowercase file" -> "installs and lists a complete pack under one lowercase locale file"
- `packages/core/src/language-store.test.ts`: "rejects installing a built-in locale" + "rejects invalid, oversized, and wrong-version packs" -> it.each 'rejects $label' (5 fixtures：invalid JSON / oversized / wrong schemaVersion / empty message -> LANGUAGE_PACK_INVALID；built-in en -> LANGUAGE_PACK_BUILTIN)
- `packages/core/src/language-store.test.ts`: "falls back to English for missing, damaged, or unreadable settings" + "resolves SKILLINK_LOCALE before settings before system locale" -> "falls back to English for damaged settings and resolves env before settings before system"
- `packages/core/src/language-store.test.ts`: "resets to English when the current pack is removed" + "removes a damaged pack file" + "rejects path traversal when removing a locale" + "keeps settings when removing a non-current pack" -> "removes packs safely and keeps the selected locale consistent"

## 保留理由（skipIf / 平台门控）

- `git.test.ts`、`git-commit.test.ts` 的 `describe.skipIf(!(await isGitAvailable()))` / `describe.skipIf(!gitReady)` 原样保留（git 门控）。
- `language-store.test.ts` "rejects path traversal when removing a locale" 的路径安全断言保留（合入 remove 用例后仍逐条断言）。
- 无 `process.platform` 门控用例被删除；`skill-scan` 目录链接用例的 `symlink(..., process.platform === 'win32' ? 'junction' : 'dir')` 原样保留。

## 每条删除/合并的覆盖者

合并台账中每组最后一个用例即覆盖者（其断言集合是各组断言集合的并集，未放宽、未降级为 toThrow/toBeTruthy）。

## 最终验证（改造后）

- 变更文件：17 个中 15 个（`fs-retry.test.ts`、`public-api.test.ts` 已是契约级最小集，无需改动；无本地 `mkdtemp`/`tempDirs`/`afterEach` 残留）。
- `node node_modules\vitest\vitest.mjs run <17 files> --reporter=dot` -> 17 files / 80 tests passed, exit 0。
- `node node_modules\typescript\bin\tsc -p tsconfig.json --noEmit` -> exit 0。
- 静态用例 `Select-String -Pattern '^\s*(it|test)(\.\w+)?\('` = 53；`Get-Content <17 files> | Measure-Object -Line` = 1,073（基线 87 / 1,786，目标 47–53 / 1,020–1,140）。
- `git.test.ts` 身份断言保持原样：`expect(stdout.trim()).toBe('Skillink <skillink@local>')`。

| 文件 | 用例 | 非空行 |
| --- | --- | --- |
| config-store | 2 | 21 |
| json-store | 4 | 48 |
| initialize | 2 | 19 |
| paths | 2 | 22 |
| package-name | 5 | 53 |
| skill-md | 3 | 55 |
| module-format | 3 | 123 |
| module-boundaries | 3 | 96 |
| folder-scan | 1 | 22 |
| fs-retry | 3 | 56 |
| public-api | 1 | 16 |
| skill-scan | 4 | 105 |
| skill-integrity | 2 | 74 |
| git | 4 | 81 |
| git-commit | 3 | 68 |
| git-lock | 3 | 83 |
| language-store | 8 | 131 |

