# M4 core status / doctor 台账（M4 最终）

## 结果
- 静态用例：41 -> 26（展开后 34 条，全部通过）
- 行数：1111 -> 716（status 274、doctor 277、doctor/packages 101、doctor/skills 64）
- 保留文件：packages/core/src/doctor/packages.test.ts 未改动（doctor.test.ts 被删用例的唯一覆盖者）

## 删除台账（旧 -> 仍保留的覆盖者）
- doctor.test.ts "does not report nested packages as unused" -> doctor/packages.test.ts "does not report a nested package version as unused"（UNUSED_PACKAGE_VERSION 过滤为空）
- doctor.test.ts "reports missing skill content" -> doctor/skills.test.ts "reports missing skill content"（MISSING_CONTENT）
- doctor.test.ts "reports orphan skill content" -> doctor/skills.test.ts "reports orphan content"（ORPHAN_CONTENT）
- doctor.test.ts "reports an unused package version" -> doctor/packages.test.ts "reports an unused package version"（code+name+version）
- doctor.test.ts "reports a route integrity mismatch" -> doctor.test.ts "reports every stale route lock"（严格超集：frontend+docs 两个 PACKAGE_INTEGRITY_MISMATCH）
- doctor.test.ts "does not report a copy target as unsupported" -> doctor.test.ts "reports a healthy $mode target without repository metadata issues" copy 行（issues === [] 强于 UNSUPPORTED_MODE 单项过滤）
- doctor.test.ts "ignores the skills repository metadata" -> 同上 link 行（存在 .git/.gitattributes 时 issues === []）

## 合并台账（旧 -> 新，fixture 各自独立断言）
- status "reports ok for correctly linked skills" + "reports ok for correctly copied skills" + "deduplicates the same skill version from multiple packages" -> "reports ok for correctly applied $mode skills and deduplicates versions"（link/copy 两行；各自 healthy、pdf/review ok、pdf 去重长度 1）
- status "reports missing when a skill link is absent" + "reports missing when a copy entry is absent" + "reports a missing package version with packageName" -> "reports missing for $label"（3 fixture：link 缺、copy 缺、package.json 无版本；各自断言 missing，第三行另含 packageName）
- status "reports wrong-mode for a same-name real folder" + "reports wrong-mode for a link in a copy target" -> "reports wrong-mode for a competing $mode entry"（2 行）
- status "reports wrong-version when the link points at an older skill version" + "reports wrong-version for a modified copy directory" -> "reports wrong-version for a $mode target"（2 行；link 行保留 1.1.0+sourcePath，copy 行保留 state/version）
- status "ignores links outside the route" + "ignores copy entries outside the route" -> "ignores $mode entries outside the route"（2 行）
- doctor "reports a healthy setup" + "does not report a copy target as unsupported" + "ignores the skills repository metadata" -> "reports a healthy $mode target without repository metadata issues"（2 行，均先建 .git/.gitattributes 再 apply，断言 issues === [] 且 ok === true）
- doctor "reports link issues from status" + "uses a provided status report instead of rescanning targets" -> "reports LINK_ISSUE from $label"（2 行：扫描 vs 传入 statusReport，期望各自独立）

## 保留（未合并）
- status：mode switch + doctor 结果嵌入（ok=false + LINK_ISSUE）、broken-link、conflict（SKILL_VERSION_CONFLICT detail）、disabled、stale route locks 聚合
- doctor：unsafe target path、missing SKILL.md、SKILL_INTEGRITY_MISMATCH、empty removed skill dir 非 orphan、大小写冲突 INVALID_CONFIG、SKILL_NOT_FOUND、ROUTE_MISSING_VERSION、PACKAGE_CYCLE、SKILL_VERSION_CONFLICT、stale 聚合、LINK_ISSUE 两种来源

## 共享支撑层
- 4 个文件全部改用 `tempDir` from `@test-support`；删除本地 tempDirs/mkdtemp/afterEach rm（status、doctor、doctor/skills）
- importSkillVersion 来源改用 `makeSkillSource`（同名同内容），fixture 语义不变

## 问题清单
- OUT-OF-SCOPE：PACKAGE_MISSING_VERSION 在基线中无任何用例（既有缺口，本任务不新增）
- OUT-OF-SCOPE：UNSUPPORTED_MODE 生产代码不发射（仅常量/i18n），负向覆盖由 healthy copy 行 issues === [] 保留
- 无 SUSPECTED BUG；无 NEEDS HELPER；无新增依赖；未改生产代码 / test/support
- Windows junction 用例真实执行（broken-link、wrong-mode copy、ignores link），未 skip；4 文件 vitest 34/34 通过，tsc --noEmit exit 0
