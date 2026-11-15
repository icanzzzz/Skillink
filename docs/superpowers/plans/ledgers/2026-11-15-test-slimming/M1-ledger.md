# Task 1 — M1 shared 台账（先写台账，后改文件）

基线：60 静态用例 / 740 行 / vitest 65 passed。目标 32–37 静态 / 420–480 行。
最终：**36 静态用例 / 461 行 / vitest 54 passed（0 failed）/ tsc --noEmit exit 0**。
本模块 9 个测试文件全部是纯函数测试，**没有**本地 `tempDir`/`pathExists`/`mkdtemp` 副本，故无需 `@test-support` 替换（已在回报中说明）。
本模块也**没有** `skipIf`/平台门控用例；control-plane 的 win32/darwin/linux 分支走显式 `platform` 选项，全部保留执行。

## 逐文件处置

### spec.test.ts（2 -> 1）
- keep+merge 全部断言：`"parses the last @ as the version separator"` + `"rejects missing name or version"` -> `parses the last @ and rejects a missing name or version`（7 断言，1 用例）

### paths.test.ts（5 -> 3）
- keep `"builds the three global config files and the skill library"` + merge `"builds a skill version directory"` + 吸收 i18n `"exposes settings and locales paths"` -> `builds every control plane file path and a skill version directory`
- keep `"expands a home-relative control plane path"` + merge `"requires an explicit home instead of falling back to a default"` -> `expands ~ as the home directory and rejects a missing home`
- keep `"rejects unsafe skill name and version segments"`（两个不安全 fixture 保留）

### target-id.test.ts（3 -> 2）
- keep `"slugifies display values"`
- keep `"reads folder names from Windows and POSIX paths"` + merge `"prefers an explicit id, then the label, then the path folder"` -> `reads the last path segment and prefers an explicit id, then the label, then the folder`

### skill-directory.test.ts（5 -> 4）
- merge `"parses a folder named name@version"` + `"uses the last path segment and accepts Windows and POSIX separators"` -> `it.each` `parses name@version from the last path segment: %s` (3 fixtures: 裸名 / Windows 反斜杠 / POSIX 尾斜杠)
- keep `"keeps @ characters in the name before the final separator"`
- keep `it.each` `"parses the usable part of an incomplete folder name"` (5 fixtures)
- keep `it.each` `"returns undefined when there is no usable folder name"` (2 fixtures)

### version-order.test.ts（7 -> 4）
- merge `"sorts valid versions descending and pushes invalid ones last"` + `"does not mutate the input"` -> `sorts valid versions descending, pushes invalid ones last, and does not mutate the input`
- keep `"compares descending"`
- merge `"returns null for an empty list"` + `"prefers the highest stable version as the default"` -> `returns the highest version and prefers the highest stable release`
- merge `"suggests the next patch of the highest version"` + `"strips build metadata before bumping"` -> `suggests the next patch of the highest version, stripping build metadata`

### path-expand.test.ts（7 -> 4）
- merge `"expands a bare tilde"` + `"expands tilde-prefixed paths"` -> `expands a bare tilde and tilde-prefixed paths`（`~` / `~/` / `~\` 三种形态）
- merge `"expands percent-style environment variables"` + `"matches environment names case-insensitively on Windows"` + `"expands dollar-style home variables"` -> `expands percent- and dollar-style environment variables, case-insensitively on Windows`（`%VAR%`、大小写不敏感、`$HOME`、`${HOME}` 各 1 断言）
- keep `"uses process.env by default"`（默认 env 分支）
- keep `"rejects unresolved environment variables"`（`%MISSING%` / `$MISSING` 各 1 断言）

### control-plane.test.ts（5 -> 4）
- merge `"uses the Windows roaming app data directory"` + `"uses Application Support on macOS and XDG config on Linux"` -> `it.each` `locates the registry in the %s config directory` (3 fixtures: win32 / darwin / linux，每行自带期望路径)
- keep `"normalizes paths and dedupes case-insensitively on Windows"`
- keep `"accepts an empty registry and keeps a null active value"`
- keep `"reads SKILLINK_HOME as an expanded override"`

### i18n.test.ts（14 -> 7）
- merge `"formats plural messages and falls back to English"` + `"treats empty translations as missing"` -> `formats plural messages and falls back for missing or empty keys`
- merge `"rejects invalid manifests"` + `"rejects empty message values"` -> `it.each` `rejects a language pack with %s` (4 fixtures: schemaVersion=2 / 空串 / 空白 / plural other 空)
- keep `"matches locale subtags and en fallback"`
- merge `"declares the language pack error codes"` + `"declares every doctor issue code"` + `"ships an English message for every error and doctor code"` -> `it.each` `declares every %s code with an English message` (2 fixtures: `errors.*` 39 码 / `doctorIssues.*` 15 码，每行自带完整 code 清单，**严格相等** `toEqual`；复核后按要求加强：原 HEAD 为 `arrayContaining`，现为 `expect([...codes]).toEqual([...documented])` + 逐码 `hasOwnProperty`)
- merge `"formats doctor issues with translations"` + `"formats errors only when the current pack translates them"` -> `formats doctor issues and error messages with translations`
- keep `"ships a complete Simplified Chinese language pack"`（强化为 en↔zh-CN 键集合双向相等 + 占位符一致性 + 文案键，吸收 `"ships copy projection labels in English and Simplified Chinese"`）-> `ships a complete Simplified Chinese language pack with matching placeholders`
- keep `"summarizes a language pack against the English catalog"`

### schemas.test.ts（12 -> 7）
- merge 三个 schema 的成功路径 `"parses a minimal skill catalog and defaults built to false"` + `"parses skill-only, package-only, and mixed package versions"` + `"parses a target with package locks"` -> `parses a valid skill, package, and route document with defaults applied`（每个 schema 1 行/1 段，`built` / `enabled` 默认值保留）
- keep `"rejects a skill version without integrity"`
- merge 不安全名称/版本 `"rejects unsafe skill names and versions"` + `"rejects unsafe package dependency names and versions"` -> `it.each` `rejects an unsafe %s` (4 fixtures: skill name / skill version / package dep name / package dep version，每行自带 schema)
- merge `"rejects a package version with no package or skill dependency"` + `"rejects a package entry with no versions"` -> `it.each` `rejects %s` (2 fixtures，每行自带期望 message 片段)
- merge `"rejects the old skills key without packages"` + `"rejects a route that carries both packages and a legacy skills key"` -> `it.each` `rejects a route target that carries %s` (2 fixtures)
- keep `"rejects an unknown target mode"`
- keep `"creates empty v2 configs"`

## 删除台账
- i18n.test.ts: "exposes settings and locales paths" -> paths.test.ts: "builds every control plane file path and a skill version directory" | reason=covered-by-layer（settingsFile / localesDir 断言迁到 paths 契约用例，断言本身未删）

## 合并台账
- spec.test.ts: "parses the last @ as the version separator" + "rejects missing name or version" -> `parses the last @ and rejects a missing name or version` (7 assertions)
- paths.test.ts: "builds the three global config files and the skill library" + "builds a skill version directory" -> `builds every control plane file path and a skill version directory` (8 assertions)
- paths.test.ts: "expands a home-relative control plane path" + "requires an explicit home instead of falling back to a default" -> `expands ~ as the home directory and rejects a missing home` (2 assertions)
- target-id.test.ts: "reads folder names from Windows and POSIX paths" + "prefers an explicit id, then the label, then the path folder" -> `reads the last path segment and prefers an explicit id, then the label, then the folder` (7 assertions)
- skill-directory.test.ts: "parses a folder named name@version" + "uses the last path segment and accepts Windows and POSIX separators" -> `parses name@version from the last path segment: %s` (3 fixtures)
- version-order.test.ts: "sorts valid versions descending and pushes invalid ones last" + "does not mutate the input" -> `sorts valid versions descending, pushes invalid ones last, and does not mutate the input`
- version-order.test.ts: "returns null for an empty list" + "prefers the highest stable version as the default" -> `returns the highest version and prefers the highest stable release` (6 assertions)
- version-order.test.ts: "suggests the next patch of the highest version" + "strips build metadata before bumping" -> `suggests the next patch of the highest version, stripping build metadata` (4 assertions)
- path-expand.test.ts: "expands a bare tilde" + "expands tilde-prefixed paths" -> `expands a bare tilde and tilde-prefixed paths` (3 assertions)
- path-expand.test.ts: "expands percent-style environment variables" + "matches environment names case-insensitively on Windows" + "expands dollar-style home variables" -> `expands percent- and dollar-style environment variables, case-insensitively on Windows` (4 assertions)
- control-plane.test.ts: "uses the Windows roaming app data directory" + "uses Application Support on macOS and XDG config on Linux" -> `locates the registry in the %s config directory` (3 fixtures)
- i18n.test.ts: "formats plural messages and falls back to English" + "treats empty translations as missing" -> `formats plural messages and falls back for missing or empty keys` (6 assertions)
- i18n.test.ts: "rejects invalid manifests" + "rejects empty message values" -> `rejects a language pack with %s` (4 fixtures)
- i18n.test.ts: "declares the language pack error codes" + "declares every doctor issue code" + "ships an English message for every error and doctor code" -> `declares every %s code with an English message` (2 fixtures，严格相等：39 个 error code / 15 个 doctor code；原先 HEAD 三例均为 `arrayContaining`，复核后加强为 `toEqual`)
- i18n.test.ts: "formats doctor issues with translations" + "formats errors only when the current pack translates them" -> `formats doctor issues and error messages with translations` (5 assertions)
- i18n.test.ts: "ships a complete Simplified Chinese language pack" + "ships copy projection labels in English and Simplified Chinese" -> `ships a complete Simplified Chinese language pack with matching placeholders`
- schemas.test.ts: 三个成功路径 -> `parses a valid skill, package, and route document with defaults applied` (3 schemas)
- schemas.test.ts: "rejects unsafe skill names and versions" + "rejects unsafe package dependency names and versions" -> `rejects an unsafe %s` (4 fixtures)
- schemas.test.ts: "rejects a package version with no package or skill dependency" + "rejects a package entry with no versions" -> `rejects %s` (2 fixtures)
- schemas.test.ts: "rejects the old skills key without packages" + "rejects a route that carries both packages and a legacy skills key" -> `rejects a route target that carries %s` (2 fixtures)
