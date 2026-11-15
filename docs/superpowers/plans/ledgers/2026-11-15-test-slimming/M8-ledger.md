# M8 desktop main 精简台账（最终，含 auditor 补回）

基线：56 静态用例 / 1,090 行（非空行口径）
结果：34 静态用例 / 641 行
vitest：7 文件 107 个展开用例全绿；`tsc -p tsconfig.json --noEmit` exit 0
未改生产代码、未改 test/support/**、未执行 git 写操作、未新增依赖。

## 每文件 before → after（静态用例 / 非空行）

| 文件 | before | after |
| --- | --- | --- |
| apps/desktop/src/ipc-schemas.test.ts | 10 / 233 | 3 / 149 |
| apps/desktop/src/main/cli-adapter.test.ts | 10 / 290 | 12 / 201 |
| apps/desktop/src/main/cli-commands.test.ts | 7 / 155 | 1 / 84 |
| apps/desktop/src/main/devtools.test.ts | 5 / 52 | 2 / 28 |
| apps/desktop/src/main/error-localization.test.ts | 6 / 77 | 4 / 37 |
| apps/desktop/src/main/sender-policy.test.ts | 11 / 104 | 7 / 43 |
| apps/desktop/src/main/bundled-language.test.ts | 7 / 179 | 5 / 99 |
| 合计 | 56 / 1090 | 34 / 641 |

## 合并台账（同一手机矩阵 → it.each，每行独立期望）

- ipc-schemas：19 通道 → 两条 `it.each(channels)`（`accepts a valid $name request` / `rejects an invalid $name request`）。每个通道的 `valid`/`invalid` 为 fixture 数组：合法 fixture 各自独立 `expected`（`CreatePackage` 补 `packages:{}` 默认；`Gc` 补 `{}` 全可选；`LanguageInstall` 补省略 `use`/`force`），非法 fixture 逐个独立断言（失败消息带 `JSON.stringify(payload)`）。`it.each` 只加 fixture 行，不增加静态用例。
- sender-policy：5 个 URL 形态 → `it.each(rejectedUrls)('rejects %s')` + 3 个显式 URL it + 3 个 assert 侧 it。
- cli-commands：15 条 builder 断言 → 单条 `it.each(builderCases)('builds %s')`，每行独立 argv。
- devtools：5 + 5 输入 → `it.each(accepted)` / `it.each(rejected)`。
- error-localization：3 个回退（en / 无翻译 / 未知 code）→ `it.each(fallbackCases)`，每行独立 message。
- bundled-language：7 个 refresh → `it.each(refreshCases)`；2 个 reinstall → `it.each(reinstallCases)`；3 个 no-op → `it.each(noopCases)`。

## 删除台账

无纯删除。裁剪期的字段级删除已全部按 auditor 要求补回为 fixture（见下）。脚手架替换（`mkdtemp`/`os.tmpdir`/本地 `tempDirs`/`afterEach rm` → `@test-support` 的 `tempDir` 自动清理）不属于用例删除。

## auditor 补回清单（只加 fixture 行）

- `RouteAddRequestSchema`：`{ targetId: 'project-a', name: 'frontend', requested: '' }`（空串，独立于 `name:''`）。
- `CreatePackageRequestSchema`：`{ name: 'frontend', version: '1.0.0', skills: { pdf: '' } }`（空版本，独立于缺 `skills`）。
- `ScanSkillsRequestSchema`：`{ sourceDir: 'C:/skills', extra: true }`（`.strict()` 未知键）。
- `GcRequestSchema`：valid 增加 `{ input: {} }`，独立断言 `parse({})` 成功且默认为 `{}`。
- `LanguageInstallRequestSchema`：valid 增加 `{ input: { path: 'C:/packs/zh-CN.json' } }`，独立断言省略 `use`/`force` 解析成功。
- 额外补回（原覆盖者违反「不跨 channel 借用」原则）：`ImportSkillRequestSchema` 缺 `sourceDir`（`{ name: 'example' }`）、`ApplyRequestSchema` 多余的 `{ prune: true }`。

## 保留（不删）

- sender-policy 全部来源判定：top frame、不同 webContents、缺失 window、子框架、packaged renderer、其他 file URL、远程 https、dev origin、不同端口、packaged 忽略 dev、opaque dev、畸形 URL。
- error-localization：`LANGUAGE_PACK_INVALID` → `语言包格式无效。 (LANGUAGE_PACK_INVALID)`。
- bundled-language：dev/packaged 路径解析、缺失/损坏回退、install 失败不阻断启动。
- cli-adapter：`--json` 注入、exit 1 仍返回 JSON、结构化 stderr、`CLI_OUTPUT_INVALID`、纯文本 stderr 回退（`CLI_ERROR`）、串行化、失败隔离、env/snapshot 命令、2 个 `skipIf(!gitReady)` 真实 CLI e2e。
- ipc-schemas：locale 路径穿越（`../route`、`..\route`）独立 it。
- 所有 `skipIf` / 平台门控保留。

## 问题清单

- SUSPECTED BUG：无。
- OUT-OF-SCOPE：无。
- NEEDS HELPER：无。
- 说明：cli-adapter 原文件未覆盖文档化的 `CLI_OUTPUT_INVALID` 与纯文本 stderr 回退，补了 2 个契约用例（10 → 12），静态总数仍为 34。
