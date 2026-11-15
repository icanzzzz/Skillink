# M9 desktop renderer 台账

基线：110 静态用例 / 2,008 行（非空行）→ 目标 58–65 / 1,150–1,280。
全部文件：`apps/desktop/src/renderer/src/**/*.test.ts(x)`。

## 删除台账

- apps/desktop/src/renderer/src/skills/SkillsView.test.tsx: "does not render the import modal while it is closed" -> apps/desktop/src/renderer/src/skills/SkillsView.test.tsx: "renders the empty state, import action, and GC panel" | reason=strict-subset（两次 render 参数完全相同，被删用例的断言是保留用例 render 的子集）
- apps/desktop/src/renderer/src/packages/CreatePackageDialog.test.tsx: "renders nothing when closed" -> apps/desktop/src/renderer/src/Modal.test.tsx: "renders nothing when closed and a labelled dialog with its dismiss control when open" | reason=covered-by-layer（Dialog 的 open=false 由 Modal 直接返回空串，薄包装不再重复）
- apps/desktop/src/renderer/src/targets/AssignPackageDialog.test.tsx: "renders nothing while closed" -> apps/desktop/src/renderer/src/Modal.test.tsx: "renders nothing when closed and a labelled dialog with its dismiss control when open" | reason=covered-by-layer
- apps/desktop/src/renderer/src/LanguageDialog.test.tsx: "renders nothing when closed" -> apps/desktop/src/renderer/src/Modal.test.tsx: "renders nothing when closed and a labelled dialog with its dismiss control when open" | reason=covered-by-layer
- apps/desktop/src/renderer/src/targets/TargetsView.test.tsx: "renders targets as cards in a responsive grid" -> apps/desktop/src/renderer/src/targets/TargetsView.test.tsx: "renders target paths, package and resolved skill counts with one assign action per target" | reason=impl-detail（只断言 target-grid / target-card class 与不存在的 table 结构）
- apps/desktop/src/renderer/src/targets/TargetsView.test.tsx: "lists each assigned package as one scrollable row" -> apps/desktop/src/renderer/src/targets/TargetsView.test.tsx: "renders target paths, package and resolved skill counts with one assign action per target" | reason=impl-detail（li/span/code 层级正则，保留用例已断言 frontend 与 1.0.0 可见文本）
- apps/desktop/src/renderer/src/targets/TargetsView.test.tsx: "no longer renders an inline package assignment form" -> apps/desktop/src/renderer/src/targets/AssignPackageDialog.test.tsx: "offers package candidates as buttons that show only names and tags" + apps/desktop/src/renderer/src/targets/TargetsView.test.tsx: "keeps the add-target form in a dialog instead of the page body" | reason=covered-by-layer（无 datalist/无内联表单已由分配对话框与 add-target 对话框用例覆盖）

## 合并台账

- apps/desktop/src/renderer/src/ControlPlaneDialog.test.tsx: "lists every control plane and marks the current one" + "makes non-current rows clickable and leaves active or env rows inert" -> "lists every control plane, marks the current one and makes only non-current rows clickable" (2 renders: registry 双 plane / activeOnly)；env 分支并入下一条
- apps/desktop/src/renderer/src/ControlPlaneDialog.test.tsx: "explains the env override and disables switching" + env inert 断言 -> "explains the env override and keeps every row inert"
- apps/desktop/src/renderer/src/DoctorView.test.tsx: "renders issue codes" + "renders a healthy state" -> "renders issue codes and a healthy state" (2 renders: issues / ok)
- apps/desktop/src/renderer/src/format.test.ts: "formats bytes at each unit boundary" + "extracts an error message" -> "formats bytes at each unit boundary and extracts error messages"
- apps/desktop/src/renderer/src/i18n.test.tsx: "uses the provided language state messages" + "falls back to the default English catalog without a provider" + "falls back to English for keys missing from the current pack" -> "uses the provided language state messages and falls back to English otherwise" (3 renders: zh-CN override / 无 provider / fr 缺键)
- apps/desktop/src/renderer/src/i18n.test.tsx: "does not install when the picker is cancelled" -> 并入 "refreshes language state after install, use, and remove"（chooser 返回 null 的独立 fixture）
- apps/desktop/src/renderer/src/library.test.ts: "lists package options sorted by name" + "counts direct skills per package version" + "suggests a next version per package" -> "lists package options with skill counts and suggests the next patch version"
- apps/desktop/src/renderer/src/library.test.ts: "prefers the latest tag when it points at an existing version" + "ignores a latest tag pointing at a missing version" -> "prefers a valid latest tag and ignores a missing one" (2 fixtures)
- apps/desktop/src/renderer/src/Modal.test.tsx: "renders nothing when closed" + "renders a labelled dialog with a title, body, and footer" + "renders a dismiss control with the provided label" -> "renders nothing when closed and a labelled dialog with its dismiss control when open" (closed / open 两个 fixture)
- apps/desktop/src/renderer/src/SnapshotView.test.tsx: "renders a skill, a package, and a target" + "uses plural messages for skill counts" -> "renders library content with singular and plural counts" (2 renders: 1 skill / 3 skills)
- apps/desktop/src/renderer/src/packages/CreatePackageDialog.test.tsx: "renders pickers and the explicit name mode instead of dependency textareas" + "lists skill candidates as name plus tags, without descriptions" -> "renders pickers, the explicit name mode, and skill candidates as name plus tags"
- apps/desktop/src/renderer/src/packages/package-draft.test.ts: "starts in new-package mode with a suggested version and no dependencies" + "updates scalar fields immutably" -> "starts with defaults and updates scalar fields immutably"
- apps/desktop/src/renderer/src/packages/package-draft.test.ts: "copies description and dependencies and suggests the next patch version" + "falls back to empty values when the source version is unknown" -> "copies description and dependencies and falls back when the source version is unknown" (2 renders)
- apps/desktop/src/renderer/src/packages/package-draft.test.ts: "adds the default exact version and removes on a second toggle" + "changes the pinned skill version" + "toggles nested packages and changes their version" -> "toggles dependencies and pins their exact versions"
- apps/desktop/src/renderer/src/packages/package-draft.test.ts: "accepts a complete draft" + "reports a missing name" + "reports a missing version" + "reports a version that already exists for the package" + "reports an empty dependency set" -> "reports %s" (5 fixtures，每行独立期望 code 数组)
- apps/desktop/src/renderer/src/packages/package-draft.test.ts: "returns null when the name is missing" + "returns null when no dependency is selected" -> "returns null for %s" (2 fixtures)
- apps/desktop/src/renderer/src/packages/PackagesView.test.tsx: "renders the empty state and the create action" + "disables creation when no handler is provided" -> "renders the empty state, the create action, and disables creation without a handler"
- apps/desktop/src/renderer/src/skills/skill-batch.test.ts: "prefills the scanned name instead of leaving it empty" + "strips build metadata from the prefilled version" + "falls back to the folder name when scanning finds no name" -> "prefills the scanned name and version, stripping build metadata" (3 fixtures)
- apps/desktop/src/renderer/src/skills/SkillImportDialog.test.tsx: "renders the drop zone and the folder chooser" + "accepts a dropped-path resolver without crashing" -> "renders the drop zone, the folder chooser, and accepts a dropped-path resolver"
- apps/desktop/src/renderer/src/targets/AssignPackageDialog.test.tsx: "marks packages already assigned to the target" + "previews the direct skill count of the selected version" -> "marks assigned packages and previews the selected version"
- apps/desktop/src/renderer/src/targets/route-draft.test.ts: "starts with the first package that is not assigned yet" + "leaves the package empty when everything is assigned" -> "starts with the first unassigned package and leaves the draft empty when everything is assigned" (2 fixtures)
- apps/desktop/src/renderer/src/targets/route-draft.test.ts: "builds a trimmed route-add input only when a package is selected" + "never exposes the shared empty draft to mutation" -> "builds a trimmed route-add input and never exposes the shared empty draft"
- apps/desktop/src/renderer/src/targets/TargetsView.test.tsx: "renders package and resolved skill counts" + "renders packages inside their target and one assign action per target" + "renders target paths and package counts" + "pluralizes package and skill counts" -> "renders target paths, package and resolved skill counts with one assign action per target"
- apps/desktop/src/renderer/src/targets/TargetsView.test.tsx: "renders translated headings" -> 并入 "renders the empty state with translated headings"
- apps/desktop/src/renderer/src/targets/TargetsView.test.tsx: "uses required and optional placeholders in the add-target form" -> 并入 "keeps the add-target form in a dialog instead of the page body"
- apps/desktop/src/renderer/src/targets/TargetsView.test.tsx: "renders lifecycle controls and apply reports" + "renders copy apply operation labels" + "invokes apply and preview actions without options" -> "renders lifecycle controls and apply reports for every operation kind"
- apps/desktop/src/renderer/src/targets/TargetsView.test.tsx: "disables actions whose handlers are missing" + "keeps disabled packages manageable from the target row" -> "disables missing handlers and keeps disabled packages manageable" (2 renders)
- apps/desktop/src/renderer/src/ui/ChoiceList.test.tsx: "renders the empty message when there are no items" + "omits the search box when search is disabled" -> "renders the empty message and omits the search box when search is disabled" (2 renders)
- apps/desktop/src/renderer/src/ui/VersionSelect.test.tsx: "renders tag and exact version labels" + "adds an option for a value outside the list" -> "renders tag and exact version labels and adds an option for an unknown value" (2 renders)

## 结果

- 静态用例：110 → 62（`Select-String '^\s*(it|test)(\.\w+)?\('`），其中 `it.each` 展开 5 + 2 行 → vitest 69 passed。
- 非空行：2,008 → 1,247（`Get-Content | Measure-Object -Line` 同为 1,247）。
- 未改动文件（4）：Feedback.test.tsx、GitUnavailableNotice.test.tsx、workspace-loader.test.ts、ui/TagEditor.test.tsx。
- 改动文件（19）：见 `git diff --stat -- apps/desktop/src/renderer`。
- 无 `skipIf`/平台门控被删除、无 `.only`/`.skip` 残留。

