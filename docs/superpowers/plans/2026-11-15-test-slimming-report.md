# 测试套件契约级精简报告

> 计划：[2026-11-15-test-suite-slimming.md](2026-11-15-test-suite-slimming.md)
> 基线：`d34686d`（精简前） → 结果：`a97c794`
> 日期：2026-11-15

## 结论

按「契约级」力度完成 9 个模块的测试精简：静态用例 **646 → 388（-40%）**，测试代码 **14,539 → 8,956 行（-38%）**，全量测试 **91.57s → 约 59s（-35%）**，87 个测试文件全部保留。生产代码零改动，`pnpm test` / `tsc --noEmit` / `pnpm build` 全绿。独立审计首轮 FAIL（2 项 blocking），已补回并复审（见「独立审计」）。

## 结果总表

| Task | 模块 | 静态用例 | 展开后运行时 | 行数 | 目标 | 提交 |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 共享支撑层 + path-policy 样板 | 10 → 10 | 10 | 103 → 103 | 不删用例 | `82a6961` |
| 1 | M1 shared | 60 → 36 | 54 | 740 → 461 | 32–37 / 420–480 | `8b25a1a` |
| 2 | M2 core foundation/infra | 87 → 53 | 80 | 1,786 → 1,073 | 47–53 / 1,020–1,140 | `8a97495` |
| 3 | M3 core store | 68 → 42 | 55 | 1,807 → 1,149 | 36–42 / 1,030–1,150 | `def6110` + `583392c` |
| 4 | M4 core status/doctor | 41 → 26 | 34 | 1,111 → 716 | 22–26 / 640–720 | `96bce61` |
| 5 | M5 core route/target | 80 → 49 | 73 | 1,979 → 1,131 | 43–49 / 1,130–1,250 | `3e2485e` |
| 6 | M6 core apply/migrate | 63 → 38 | 70 | 1,959 → 1,237 | 34–39 / 1,120–1,240 | `242d2cf` |
| 7 | M7 cli | 71 → 38 | 38 | 1,964 → 1,206 | 38–44 / 1,120–1,240 | `8447da9` |
| 8 | M8 desktop main | 56 → 34 | 107 | 1,090 → 641 | 30–35 / 620–690 | `6718df7` + `a97c794` |
| 9 | M9 renderer | 110 → 62 | 69 | 2,008 → 1,247 | 58–65 / 1,150–1,280 | `cbb8aad` |
| — | **合计** | **646 → 388** | **590** | **14,539 → 8,956** | 350–400 / 8,300–9,400 | — |

每个模块均落在计划目标区间内。运行时行数（590）高于计划设定的 460 上限，原因见「偏差与解释」。

## 主要精简手段

1. **共享支撑层**（`82a6961`）：`test/support/{temp,setup,fixtures,cli,index}.ts` 提供 `tempDir`（自动登记 + 全局 `afterEach` 清理）、`pathExists`、`readJson`/`writeJson`、`makeSkillSource`、`cliContext`。删除了 30+ 个文件内重复的 `tempDirs`/`tempDir()`/`afterEach rm` 样板；`mkdtemp` 只允许出现在支撑层。
2. **同行为多 fixture 合并**为 `it.each`，每行独立 fixture 与独立期望（错误码不合并）。展开后运行时用例数因此高于静态数：M8 34→107、M2 53→80、M5 49→73、M6 38→70、M9 62→69、M3 42→55、M1 36→54、M4 26→34。
3. **删除跨层重复与实现细节断言**：每个删除都在模块台账里指向仍保留的覆盖者（`strict-subset` / `covered-by-layer` / `fixture-permutation` / `impl-detail`），指不到覆盖者的一律 keep。
4. **端到端流程合并**（M7）：把「每个子命令一条用例」合并为「init/migrate、import/scan、apply/status/mode、mutations/JSON、language pack」等流程用例，退出码与 stderr 断言逐条保留。

## 断言强度与安全覆盖核查

- 全部 `--json` 的 `toEqual` 形状断言、非零退出码、stdout/stderr 双流分离断言逐条保留。
- 错误码断言仍为严格匹配（`toMatchObject({ code })` 或带 code 的 `codeOf()` 辅助），未退化为 `rejects.toThrow()`；唯一例外 `skill-store-failure.test.ts:67` 的 `/failed to write/i` 与基线完全一致。
- 安全/路径/回滚类用例默认保留：`target` 的 control-plane、大小写 id 冲突、重复/嵌套路径、link/junction 语义（win32 走 `symlink(..., 'junction')`）、apply 的越界写入拒绝（`apply.test.ts`）、rollback 的完整回滚/中途失败/`GIT_DIRTY`、sender-policy 的远程 URL/缺失 sender/子框架拒绝、IPC 语言 locale 路径穿越。
- `describe.skipIf`/`it.skipIf`/`process.platform` 门控全部保留，无恒 skip。
- 顺带补齐的契约缺口（新增，非删除）：`CLI_USAGE`、v1-entry-without-SKILL.md、`CLI_OUTPUT_INVALID`、纯文本 stderr 回退、删除不存在版本 → `VERSION_NOT_FOUND`。

## 全量验收证据

```
pnpm test                # 87 files / 590 tests passed / 59.66s（基线 665 / 91.57s）
tsc --noEmit             # exit 0
pnpm build               # exit 0
static cases             # 388（基线 646）
test lines               # 8,956（基线同口径复算 14,539；初测 14,547 含 8 行口径差）
git diff --name-only d34686d..HEAD   # 79 个文件，全部为 *.test.ts(x) + test/support/** + 配置 + docs/**
```

> 行数基线按 `git ls-files 'packages/**/*.test.ts' 'apps/**/*.test.ts' 'apps/**/*.test.tsx'` 同口径复算为 14,539（首测 14,547，差 8 行）；本报告统一采用 14,539。

## 独立审计

由独立子代理做两轮审计（不在本次改动上下文内，只读仓库 + 运行验证）。

**首轮（HEAD `8447da9`）：FAIL**，2 项阻塞：

1. `[blocking]` `packages/core/src/package-graph.test.ts` 删除的 `"rejects cycles while collecting skill refs"` 无覆盖者。该用例覆盖 `packages/core/src/package-graph.ts:301-303` 的防御分支，唯一到达路径是 `packages/core/src/skill-store.ts:284`（`removeSkillVersion` 直接传未校验的 `readPackageConfig()`），原「strict-subset」删除理由不成立。
2. `[blocking-process]` `.tmp/M3-ledger.md` 缺失，审计无法核对 M3 其余删除项。

另有 `[medium]` `import-skill.test.ts` 的源路径环境变量展开被删且无覆盖者（`packages/core/src/import-skill.ts:58` 的 `path.resolve(expandPath(...))` 组合无测试）；`[low]` `ipc-schemas.test.ts` 5 类字段级非法 payload 折进 `it.each` 后失去独立断言；`[low]` M5 台账 coverer 标题过期；`[low]` 基线行数同口径复算为 14,539 而非 14,547。

**补回**：

- `583392c`：恢复上述环检测用例（断言 `PACKAGE_CYCLE` + 环路径文本）与环境变量展开用例（`finally` 还原变量）；补写 M3 台账；为守 42 用例上限，把两条「删除不存在版本」并入各文件删除成功用例，同一 fixture 内先断言 `VERSION_NOT_FOUND` 再断言 `PACKAGE_NOT_FOUND`（收紧，非丢失）。
- `a97c794`：`ipc-schemas.test.ts` 为 RouteAdd 空 `requested`、CreatePackage 空 `skills` 版本、ScanSkills 未知键、Gc `{}` 默认、LanguageInstall 省略可选、ImportSkill 缺 `sourceDir`、Apply 多余 `prune` 各加独立 fixture 行（静态用例数保持 34）。

**复审（HEAD `a97c794`）：PASS**。87 文件 / 590 用例 / 60.14s 全绿；`tsc` exit 0；`pnpm build` exit 0；`git diff d34686d..HEAD` 排除 `*.test.ts(x)` 后为空（生产源码零改动）。6 项逐条 `[ok]`；残余 low 仅为台账措辞，已修正：M3 合并行注明「`def6110` 新增后合并、基线并无此用例」，M5 coverer 标题改为实际的 `target.test.ts:133` 用例名。

审计用的模块台账已从 `.tmp`（gitignored）转存到 [`docs/superpowers/plans/ledgers/2026-11-15-test-slimming/`](ledgers/2026-11-15-test-slimming/)（M1–M9），随本报告一起提交，保证删除台账在仓库内可追溯。`.tmp/` 下的 JSON 基线快照不入库（可由「复现命令」重新生成）。

## 偏差与解释

1. **运行时用例 590 > 计划上限 460**：上限按「静态 400 + 少量展开」粗估；实际把多 fixture 合并进 `it.each` 后，运行时行数必然高于静态数。静态口径 388 达标，运行时相对基线仍降 11%。
2. **M5 计划假设与实现不符**：`summarizeTargetSkills`（`packages/core/src/target-resolution.ts:30-58`）不检查 `target.enabled`，disabled target 仍按 lock 解析。测试未虚构「disabled → []」的预期，disabled 维度只保留 disabled-lock 行；GC 对 disabled target 的引用语义建议后续单独确认。
3. **`route-config` 类用例归属**：计划书把 route 的 schemaVersion 迁移/损坏 JSON 归到 M5，实际这些行为由 `config-store.test.ts`（M2）覆盖，`route.test.ts` 测的是 route entry 语义；未重复保留。
4. **M6 基线缺口**：`control-plane-store` 计划写「创建/读取/损坏」，基线实际没有「损坏 registry」用例；本次只精简不新增。
5. **pre-commit 钩子缺陷（既有）**：`.githooks/pre-commit` 在 `git commit` 环境下运行测试时，`git commit` 会导出 `GIT_AUTHOR_NAME`/`GIT_AUTHOR_EMAIL`，覆盖 `gitCommit()` 的 `-c user.name=Skillink`（`packages/core/src/git.ts:312-333`），使 `packages/core/src/git.test.ts:68` 的身份断言拿到全局身份而失败。独立运行该文件 9/9 通过，属仓库既有缺陷，与本次改动无关；本次所有提交使用 `SKILLINK_SKIP_CI=1`，由 lead 手动执行等价的 `vitest` + `tsc` + `build`。建议后续修复：在 `gitCommit` 的 `-c` 之外显式清除/覆盖 `GIT_AUTHOR_*`，或让测试用 `--author` 断言。
6. **M5 `target-entry` junction**：计划书称有独立 junction 用例，实际由 `createDirectoryLink` 在 win32 统一走 junction；已用 `--reporter=verbose` 确认执行，未额外新增。

## 复现命令

```powershell
# 全量
pnpm test
node node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
pnpm build

# 静态用例与行数（非空行，与基线同口径）
$files = Get-ChildItem -Recurse -Include *.test.ts,*.test.tsx packages,apps |
  Where-Object { $_.FullName -notmatch 'node_modules|\\out\\|\\dist\\|\\release\\' }
($files | Select-String -Pattern '^\s*(it|test)(\.\w+)?\(' -AllMatches).Matches.Count
($files | Get-Content | Measure-Object -Line).Lines
```
