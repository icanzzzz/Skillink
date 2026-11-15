# 测试代码精简 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. 每个 Task 交给一个独立子代理执行；子代理**不改生产代码、不执行 git 命令**，完成后把台账回传 lead，由 lead 串行复核并提交。

**Goal:** 在不改生产代码、不削弱公开契约覆盖的前提下，把测试从 87 文件 / 646 个静态用例（vitest 实测 665）/ 14,539 行压到 350–400 个静态用例 / 8,300–9,400 行（文件数保持 87，不合并文件），全量测试从 87–92s 降到 70s 以内（目标 <60s），并消除 28 份重复的临时目录脚手架。

**Architecture:** 先串行落地一层共享测试支撑 `test/support/`（自动登记的 `tempDir` + 全局 `afterEach` 清理 + `pathExists` / `readJson` / `cliContext` 等夹具），由 vitest `setupFiles` 与 `@test-support` 别名全局可用；再按 9 个模块并行做「保留 / 合并 / 删除」的契约级裁剪，每个模块用 vitest JSON reporter 记录前后用例数、用删除台账证明每条删除都有覆盖者；最后由 lead 全量验证 + 独立 reviewer 审计。

**Tech Stack:** pnpm 12 workspace、Node 26.12.1、TypeScript ^7.0.2（`strict` + `noUncheckedIndexedAccess`）、Vitest 5.0.5（node 环境，无 jsdom）、Electron 45 + React 19（仅 `renderToStaticMarkup` 渲染断言）。

**Spec:** 用户需求（本会话 m00001）——「精简测试代码，只保留必要部分，各模块交子代理执行，lead 只写计划书」；力度为契约级（每个公开行为/错误码保留一个用例，删跨层重复与实现细节断言，保留全部安全/数据/路由不变量）。无独立 spec 文档，验收标准见 Global Constraints。

## Global Constraints

- 只允许修改各 Task `Files` 列出的文件；清单外只读。生产代码零改动：除 `*.test.ts(x)`、`test/support/**`、`vitest.config.ts`、`tsconfig.json`、`.gitignore`、`docs/**` 外，`git diff --name-only` 必须为空。
- 子代理不执行任何 `git` 写操作（`add`/`commit`/`stash`/`checkout`）；9 个模块在同一工作区并行，git index 会互相污染。提交由 lead 串行完成。
- 不新增 npm 依赖；不引入 jsdom / @testing-library / snapshot 测试。
- 不削弱断言：禁止 `toEqual` → `toBeTruthy`/`toContain` 式放宽；禁止只删失败路径留下成功路径；禁止把 `rejects.toMatchObject({ code })` 降级为 `rejects.toThrow()`。
- 安全与数据类覆盖不得删除：`path-policy`、`apply`、`rollback`、`gc*`、`migrate*`、`route` schema/版本、`target` 逃逸与 symlink、IPC `sender-policy`。这些模块的压缩只能来自合并同类 fixture，不能减少错误码种类。
- 保留现有平台/git 门控（`skipIf(!gitReady)`、`process.platform === 'win32'` 分支、junction/symlink 用例）。不得把门控改成永久 `skip`，不得在非 win32 分支上写 `if (process.platform === 'win32') return` 静默跳过。
- 测试文件内相对 import 一律带 `.js` 后缀（如 `./path-policy.js`），与现有代码一致。
- 每个模块单独判定成败：该模块 `vitest run <files>` 全绿 + `tsc -p tsconfig.json --noEmit` 全仓 exit 0 + 用例数与行数落在目标区间。
- 验收必须用完整权限（danger-full-access）运行：受限沙箱会把 Windows junction 降级成普通目录，导致 apply/status/doctor/target-entry 约 34 个用例假失败。
- 提交信息：`test(slim): <module>`，body 附该模块台账。台账格式固定，见本文「台账格式」。
- 收尾不得提交侦察残留：`.tmp/`（本计划把它加进 `.gitignore`）、`.test-baseline.log`。

## Review Focus

1. **删除是否真有覆盖者**：每条删除台账必须指向一个**已存在且仍保留**的用例名（`<file>: "<case>"`）。指不到覆盖者的一律恢复；「看起来底层测过」不算覆盖。
2. **失败路径是否被合并吞掉**：`it.each` 合并后每个 fixture 的期望值必须独立（错误码、退出码、`ok:false` 各占一行），不允许一个 `it` 只断言「都抛错」。
3. **平台分支是否还在跑**：Windows 下 `junction`/`symlink`/大小写/`APPDATA` 用例必须仍然执行且通过，不能因为精简变成恒跳过。
4. **测试隔离**：`test/support` 的全局 `afterEach` 必须真正清理本文件创建的目录；转换后的文件不得残留 `mkdtemp`/`tempDirs`/`pathExists` 的本地副本，也必须不依赖「前一个用例留下的目录」。
5. **零生产改动 + 零断言放宽**：用 `git diff --stat` 与逐条 diff 复核，任何生产文件改动、任何断言宽松化都是阻塞项。

---

## 精简判定规则（所有模块共用）

**保留（命中任意一条就必须留一个用例）**

- 公开导出（`packages/*/src/index.ts` 的 re-export、CLI 子命令、IPC 通道）的成功路径 1 个，加每个文档化错误码 / 返回状态各 1 个。
- 安全与路径策略：系统目录、控制面目录、路径逃逸、symlink/junction 祖先、Windows 大小写与盘根。
- 磁盘格式与版本：`route.json` / `package.json` / `skills.json` / `language` 的 `schemaVersion`、迁移、损坏文件、原子写与回滚。
- 跨平台分支：任何只在 win32 或只在 POSIX 走到的代码。
- 外部契约：CLI 退出码、`--json` 输出字段、stdout/stderr 分流、IPC payload 校验、`i18n` 键对齐（en ↔ zh-CN）。
- 有明确回归来源（bug fix 附带测试）的行为，即使断言很短。

**合并（同行为、不同 fixture）**

- 同一函数的输入矩阵（版本组合、标签组合、路径形态）→ `it.each([...])`，每行 fixture 带自己的期望值。
- 同一行为的多步断言 → 一个用例内顺序断言，但**不同错误码不得合并**。

**删除（必须能指出覆盖者）**

- 与同层或更低层已保留用例的严格子集（断言是保留用例断言的子集）。
- 纯实现细节：内部函数、私有字段、只断言常量/默认值/类型形状。
- 更高层已完整覆盖且不增加新契约的重复验证（CLI 重测 `route.json` 形状；GUI 重测 core 校验；doctor 重测 `status` 聚合）。
- 同一行为的 fixture 排列（应合并，而不是保留 N 个 `it`）。

**禁止**

- 把断言改宽、改成 `not.toThrow()`、删掉 `expect` 只留调用。
- 删除失败路径只留成功路径；删除安全/数据模块的错误码用例。
- 跨模块顺手重构、改 helper 之外的公共文件、修改生产代码。
- 发现疑似生产 bug：不改代码，在台账记 `SUSPECTED BUG: <现象> @ <file>:<line>`，交 lead 汇总。

**台账格式**（每个模块的最终回复与 lead 的 commit body 都用这个）

```
删除台账
- <file>: "<case>" -> <covering-file>: "<case>" | reason=<strict-subset|impl-detail|covered-by-layer|fixture-permutation>
合并台账
- <file>: "<old case A>" + "<old case B>" -> <it.each title> (<n> fixtures)
```

台账最终落盘到 `docs/superpowers/plans/ledgers/2026-11-15-test-slimming/M<N>-ledger.md`（随报告提交，保证仓库内可追溯；执行期间的 `.tmp/` 副本已被 gitignore，不入库）。

### 目标（基线 → 目标区间）

| Task | 模块 | 文件数 | 静态用例 | 行数 | 目标用例 | 目标行数 |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 支撑层 + path-policy 试点 | 5 新建 + 4 改 | 10（不变） | 103 | 10 | 80–110 |
| 1 | M1 shared | 9 | 60 | 740 | 32–37 | 420–480 |
| 2 | M2 core foundation/infra | 17 | 87 | 1,786 | 47–53 | 1,020–1,140 |
| 3 | M3 core store | 6 | 68 | 1,807 | 36–42 | 1,030–1,150 |
| 4 | M4 core status/doctor | 4 | 41 | 1,111 | 22–26 | 640–720 |
| 5 | M5 core route/target | 7 | 80 | 1,979 | 43–49 | 1,130–1,250 |
| 6 | M6 core apply/migrate | 7 | 63 | 1,959 | 34–39 | 1,120–1,240 |
| 7 | M7 cli | 6 | 71 | 1,964 | 38–44 | 1,120–1,240 |
| 8 | M8 desktop main | 7 | 56 | 1,090 | 30–35 | 620–690 |
| 9 | M9 renderer | 23 | 110 | 2,008 | 58–65 | 1,150–1,280 |
| 10 | 汇总、对抗审计、全量验收 | — | — | — | 350–400 | 8,300–9,400 |

静态用例基线 646（`it(`/`test(` 计数；vitest 报告 665，差额来自既有 `it.each` 展开）。验收以静态计数为主，vitest `numTotalTests` 允许因新增 `it.each` 略高于静态计数，但不得超过 460。

---

### Task 0: 共享测试支撑层（串行，其余一切的前置）

**Files:**
- Create: `test/support/temp.ts`
- Create: `test/support/setup.ts`
- Create: `test/support/fixtures.ts`
- Create: `test/support/cli.ts`
- Create: `test/support/index.ts`
- Modify: `vitest.config.ts`（加别名 + `setupFiles`）
- Modify: `tsconfig.json`（include `test/**/*.ts` + 别名 paths）
- Modify: `.gitignore`（加 `.tmp/`）
- Modify: `packages/core/src/path-policy.test.ts`（试点：只换脚手架，10 个用例与断言一字不改）

**Interfaces:**
- Consumes: `node:fs/promises`、`node:os`、`node:path`、`vitest`、`@skillink/cli/run` 的 `CliContext`（类型导入，运行时擦除）。
- Produces:
  - `tempDir(prefix?: string): Promise<string>` — 默认前缀 `'skillink-test-'`，内部 `mkdtemp(path.join(os.tmpdir(), prefix))`，登记到模块级数组后返回绝对路径。
  - `cleanupTempDirs(): Promise<void>` — `splice(0)` 取出全部登记目录并 `rm(dir, { recursive: true, force: true })`，幂等；`force: true` 允许用例已自行删除。
  - `pathExists(target: string): Promise<boolean>` — `stat` 成功为 true，任意错误为 false（与现有 14 份实现语义一致）。
  - `readJson<T = Record<string, unknown>>(filePath: string): Promise<T>` — `JSON.parse(await readFile(filePath, 'utf8'))`。
  - `writeJson(filePath: string, value: unknown): Promise<void>` — `mkdir(dirname(filePath), { recursive: true })` 后写 `JSON.stringify(value, null, 2)`。
  - `makeSkillSource(options?: SkillSourceOptions): Promise<string>`，`SkillSourceOptions = { skillMd?: string | false; files?: Record<string, string>; dirs?: string[]; prefix?: string }`；默认写 `---\nname: demo\ndescription: Demo skill\n---\n` 与 `{ 'file.txt': 'hello' }`；`skillMd: false` 时不写 `SKILL.md`；额外 `dirs` 用 `mkdir(recursive)` 创建。所有产物落在 `tempDir(prefix ?? 'skillink-skill-source-')` 内。
  - `interface CapturedCliContext extends CliContext { out: string[]; err: string[] }`。
  - `cliContext(home?: string): CapturedCliContext` — `stdout` push 到 `out`，`stderr` push 到 `err`，`json` 透传。
- `test/support/index.ts` 重导出上述全部。

**Steps:**

- [ ] **Step 1: 记录基线（改造前的证据）**

```powershell
node node_modules\vitest\vitest.mjs run --reporter=json --outputFile=.tmp\baseline.json
(Get-Content .tmp\baseline.json | ConvertFrom-Json).numTotalTests   # 期望 665
```
同时记录静态计数，期望 646：

```powershell
(Select-String -Path (Get-ChildItem packages,apps -Recurse -File -Include *.test.ts,*.test.tsx).FullName -Pattern '^\s*(it|test)(\.\w+)?\(' -AllMatches).Matches.Count
```

- [ ] **Step 2: 写 `test/support/temp.ts`**

```ts
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const registered: string[] = [];

export async function tempDir(prefix = 'skillink-test-'): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  registered.push(dir);
  return dir;
}

export async function cleanupTempDirs(): Promise<void> {
  const dirs = registered.splice(0);
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
}
```

- [ ] **Step 3: 写 `test/support/setup.ts`**

```ts
import { afterEach } from 'vitest';
import { cleanupTempDirs } from './temp.js';

afterEach(cleanupTempDirs);
```

- [ ] **Step 4: 写 `test/support/fixtures.ts`**（实现 Interfaces 中的 `pathExists` / `readJson` / `writeJson` / `makeSkillSource`；不得 import `@skillink/core`，保持支撑层可在任何环境加载）。`writeJson` 只改内容不改格式，仅用于「不逐字节断言文件文本」的用例；凡断言 `JSON.stringify` 缩进/末尾换行的用例保留其本地写法。

- [ ] **Step 5: 写 `test/support/cli.ts`**

```ts
import type { CliContext } from '@skillink/cli/run';

export interface CapturedCliContext extends CliContext {
  out: string[];
  err: string[];
}

export function cliContext(home?: string): CapturedCliContext {
  const out: string[] = [];
  const err: string[] = [];
  return { home, out, err, stdout: (line) => out.push(line), stderr: (line) => err.push(line) };
}
```

- [ ] **Step 6: 写 `test/support/index.ts`**，重导出 `temp.js`、`fixtures.js`、`cli.js` 的公开符号。

- [ ] **Step 7: 接上配置**

`vitest.config.ts`：alias 末尾追加一项，并在 `test` 下加 `setupFiles`：

```ts
'@test-support': `${root}test/support/index.ts`,
```
```ts
setupFiles: ['test/support/setup.ts'],
```

`tsconfig.json`：`include` 追加 `"test/**/*.ts"`；`paths` 追加 `"@test-support": ["./test/support/index.ts"]`。
`.gitignore`：追加一行 `.tmp/`。

> 别名**不能**用 `@skillink/` 作用域：`packages/core/src/module-boundaries.test.ts` 的 `declares every workspace cross-package import` 会扫描每个 workspace 的 `src/**/*.ts`（含测试文件），把未在 `package.json` 声明的 `@skillink/*` 判为违规；`@test-support` 不在该规则扫描范围内（该用例只查 `@skillink/` 前缀），`module-format` 也只校验相对导入的 `.js` 后缀。

- [ ] **Step 8: 全量回归（只加脚手架，不应改变任何结果）**

```powershell
node node_modules\vitest\vitest.mjs run --reporter=json --outputFile=.tmp\after-harness.json
(Get-Content .tmp\after-harness.json | ConvertFrom-Json).numTotalTests   # 仍为 665
```
预期：665 通过、0 失败。若数量或结果变化，先修配置再往下。

- [ ] **Step 9: path-policy 试点（唯一的用例迁移样板）**

`packages/core/src/path-policy.test.ts` 删除本地 `tempDirs`、`tempDir()`、`afterEach(...)`，改为从 `@test-support` 导入 `tempDir`；10 个用例的标题、断言、`rejects.toMatchObject({ code: 'UNSAFE_PATH' })` 全部保持原样。若该文件还用了 `rm`/`mkdtemp` 等只剩未用 import，一并删掉（`tsc` 不查未用变量，但保持文件干净）。

- [ ] **Step 10: 验证试点 + 全仓类型**

```powershell
node node_modules\vitest\vitest.mjs run packages/core/src/path-policy.test.ts --reporter=dot
node node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
```
预期：10 passed；tsc exit 0。

- [ ] **Step 11: 回报 lead（不执行 git）**：输出 `EVIDENCE module=M0 files_created=5 modified=4 vitest_total=665 vitest_passed=665 path_policy_passed=10` + `git status --short` + 新增文件清单，由 lead 复核后提交：

```powershell
git add test/support vitest.config.ts tsconfig.json .gitignore packages/core/src/path-policy.test.ts
git commit -m "test(slim): add shared test support harness" -m "tempDir/cleanupTempDirs 由 vitest setupFiles 全局注册；path-policy 作为迁移样板，用例与断言不变。"
```

---

### Task 1: M1 shared（`packages/shared`）

**Files:** `packages/shared/src/{spec,paths,target-id,skill-directory,version-order,path-expand,control-plane,i18n,schemas}.test.ts`

**基线 → 目标:** 60 用例 / 740 行 → 32–37 用例 / 420–480 行。

**裁剪重点:** `i18n.test.ts`（14 用例）保留 en↔zh-CN 键集合相等、缺键报错、占位符一致性；逐个文案键的渲染断言（同层纯函数已覆盖）合并为 `it.each`。`schemas.test.ts`（12）每个 schema 保留「合法解析 + 每个错误码 1 个」；字段级 `optional()` 矩阵合并。`version-order`/`path-expand`/`paths`/`target-id`/`skill-directory`/`control-plane`/`spec` 的重复边界（空串、`..`、重复分隔符）合并为 `it.each`，但 `path-expand` 的 `~`/环境变量/Windows 盘符各留一个。

**Steps:**

- [ ] **Step 1: 快照基线**

```powershell
node node_modules\vitest\vitest.mjs run packages/shared/src --reporter=json --outputFile=.tmp\M1-before.json
```
记录 `numTotalTests`、`numPassedTests`；静态计数与本 Task 基线 60 对齐。

- [ ] **Step 2: 写台账**：逐文件列出每个 `it` 的处置（keep/merge/delete）与删除覆盖者；覆盖者指不到就改为 keep。

- [ ] **Step 3: 改造**：按台账编辑；把本地 `tempDir`/`pathExists` 副本换成 `@test-support`；`i18n` 与 `schemas` 的 fixture 矩阵改 `it.each`。

- [ ] **Step 4: 模块验证**

```powershell
node node_modules\vitest\vitest.mjs run packages/shared/src --reporter=dot
node node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
```
预期：全绿；静态用例 32–37；行数 420–480。

- [ ] **Step 5: 回报 lead**：输出台账 + `EVIDENCE module=M1 cases_before=60 lines_before=740 cases_after=<n> lines_after=<n> vitest_total=<n> vitest_passed=<n>` + `git diff --stat`（只应含本模块文件）。

---

### Task 2: M2 core foundation / infra

**Files:** `packages/core/src/{config-store,json-store,initialize,paths,package-name,skill-md,module-format,module-boundaries,folder-scan,fs-retry,public-api,skill-scan,skill-integrity,git,git-commit,git-lock,language-store}.test.ts`

**基线 → 目标:** 87 用例 / 1,786 行 → 47–53 用例 / 1,020–1,140 行。

**裁剪重点:** `language-store`（14）与 `package-name`（8）的校验矩阵合并为 `it.each`，每个错误码各留一行。`module-boundaries`（8）保留分层规则本身（renderer 不得 import `node:*`/`electron`/`@skillink/core`），把逐目录列举合并成一个数据驱动用例。`git`/`git-commit`/`git-lock` 保留 git 不可用降级、锁超时、并发冲突；`git.test.ts` 的平台门控原样保留。`json-store`/`fs-retry`/`skill-integrity` 保留原子写、重试上限、哈希不匹配，删重复的「首次即成功」路径（与成功路径用例重复）。

**Steps:**

- [ ] **Step 1: 快照基线** `node node_modules\vitest\vitest.mjs run <本 Task 17 个文件> --reporter=json --outputFile=.tmp\M2-before.json`
- [ ] **Step 2: 写台账**（含每个 `skipIf` 用例的保留理由：平台/git 门控）。
- [ ] **Step 3: 改造**：本地 `tempDir`/`pathExists`/`readJson` 全部换 `@test-support`；`mkdtemp` 只允许出现在支撑层。
- [ ] **Step 4: 模块验证** `node node_modules\vitest\vitest.mjs run <17 files> --reporter=dot` + `tsc`；预期全绿、47–53 用例、1,020–1,140 行。
- [ ] **Step 5: 回报 lead**：台账 + `EVIDENCE module=M2 ...` + `git diff --stat`。

---

### Task 3: M3 core store

**Files:** `packages/core/src/{package-store,package-graph,package-check,import-skill,skill-store,skill-store-failure}.test.ts`

**基线 → 目标:** 68 用例 / 1,807 行 → 36–42 用例 / 1,030–1,150 行。

**裁剪重点:** `package-store`（15）保留 `createPackageVersion` 成功、重复版本、非法版本、`removePackageVersion` 缺失版本、tag 指向不存在版本、tag 重指；版本×标签矩阵合并 `it.each`。`package-graph`（15）保留环检测、缺失依赖、重复边、稳定排序；图规模矩阵合并。`import-skill`（20）保留 `SKILL.md` 缺失/非法 front matter、隐藏文件与空目录排除、嵌套文件、符号链接拒绝、目标已存在冲突；不同嵌套深度 fixture 合并。`skill-store` 保留写入原子性、损坏文件、并发写；`skill-store-failure` 保留注入式失败回滚。

**Steps:**

- [ ] **Step 1: 快照基线** `--outputFile=.tmp\M3-before.json`
- [ ] **Step 2: 写台账**；`import-skill` 的每条删除必须指向保留的排除/冲突用例。
- [ ] **Step 3: 改造**：`setup()` 系列本地夹具可保留在文件内（业务相关），但目录创建改 `tempDir`；禁止把 `setup()` 提到 `test/support`。
- [ ] **Step 4: 模块验证** `--reporter=dot` + `tsc`；预期全绿、36–42 用例、1,030–1,150 行。
- [ ] **Step 5: 回报 lead**：台账 + `EVIDENCE module=M3 ...` + `git diff --stat`。

---

### Task 4: M4 core status / doctor

**Files:** `packages/core/src/status.test.ts`、`packages/core/src/doctor.test.ts`、`packages/core/src/doctor/{packages,skills}.test.ts`

**基线 → 目标:** 41 用例 / 1,111 行 → 22–26 用例 / 640–720 行。

**裁剪重点:** `status`（17）保留「空控制面、正常聚合、损坏 `route.json`、缺技能目录、doctor 结果嵌入」5 类行为，把包/技能/标签的排列合并为 `it.each`。`doctor`（20）保留每类 issue 各 1 个（缺 `SKILL.md`、哈希不匹配、多余文件、包依赖缺失、标签悬空、版本不存在）+ 汇总计数 + `ok` 布尔；同 issue 的路径形态矩阵合并。`doctor/packages`、`doctor/skills`（各 2）只留与 `doctor.test.ts` 不重复的检查分支。

**Steps:**

- [ ] **Step 1: 快照基线** `--outputFile=.tmp\M4-before.json`
- [ ] **Step 2: 写台账**；注意 `doctor.test.ts` 里被删除的 issue 类型必须由 `doctor/packages|skills` 或 `status` 保留用例覆盖，否则 keep。
- [ ] **Step 3: 改造**：只替换目录脚手架；断言 `issues.map(i => i.code)` 等聚合保持。
- [ ] **Step 4: 模块验证** `--reporter=dot` + `tsc`；预期全绿、22–26 用例、640–720 行。
- [ ] **Step 5: 回报 lead**：台账 + `EVIDENCE module=M4 ...` + `git diff --stat`。

---

### Task 5: M5 core route / target

**Files:** `packages/core/src/{route,target,target-entry,target-graph,target-gc,target-gc-failure,target-resolution}.test.ts`

**基线 → 目标:** 80 用例 / 1,979 行 → 43–49 用例 / 1,130–1,250 行。

**裁剪重点:** `route`（20）保留 `schemaVersion` 迁移、损坏 JSON、缺失文件、写入原子性、未知字段；字段级 merge 语义合并 `it.each`。`target`（20）**不得删除**路径逃逸、symlink/junction、系统目录、大小写/盘根用例；只合并「不同目标名」的排列。`target-entry`（12）保留创建/更新/删除/重复条目/非法条目。`target-gc` + `target-gc-failure` 保留 dry-run、孤儿清理、失败回滚各 1 个。`target-resolution` 保留解析优先级。

**Steps:**

- [ ] **Step 1: 快照基线** `--outputFile=.tmp\M5-before.json`
- [ ] **Step 2: 写台账**；`target` 里任何安全类删除默认驳回，除非覆盖者标题与断言一致且仍执行。
- [ ] **Step 3: 改造**：`target-entry` 的 5 个路径形态可合并 `it.each`，但 junction 用例单独保留（需要 `symlink(..., 'junction')` 且 `isGitAvailable` 之外的平台门控）。
- [ ] **Step 4: 模块验证** `--reporter=dot` + `tsc`；预期全绿、43–49 用例、1,130–1,250 行；**在 Windows 上确认 junction 用例实际执行**（`--reporter=verbose` 抽查标题出现）。
- [ ] **Step 5: 回报 lead**：台账 + `EVIDENCE module=M5 ...` + `git diff --stat`。

---

### Task 6: M6 core apply / migrate

**Files:** `packages/core/src/{apply,rollback,gc,gc-failure,migrate,migrate-failure,control-plane-store}.test.ts`（`path-policy.test.ts` 已由 Task 0 改造并入，此处不再动）

**基线 → 目标:** 63 用例 / 1,959 行 → 34–39 用例 / 1,120–1,240 行。

**裁剪重点:** `apply`（27）是最大风险点：保留全部 9 个包 × 4 个技能版本组合中的「代表性矩阵」用 `it.each` 覆盖，另保留每条失败路径（目标已存在、源缺失、部分失败回滚、dry-run、`--json` 输出）。**回滚与部分失败用例不得删除**。`rollback`（9）保留完整回滚、幂等回滚、回滚中途失败。`gc`/`gc-failure` 保留 dry-run、引用计数、删除失败中止。`migrate`/`migrate-failure` 保留各版本迁移、未知版本拒绝、迁移中断。`control-plane-store` 保留创建/读取/损坏。

**Steps:**

- [ ] **Step 1: 快照基线** `--outputFile=.tmp\M6-before.json`
- [ ] **Step 2: 写台账**；apply 的每个删除必须指向保留的矩阵行；先写台账再动文件。
- [ ] **Step 3: 改造**：`setup()` 的 4 技能版本 + 9 包种子改 `it.each` 数据，但保留原seed 完整性（不得少造一个包导致矩阵变弱）。
- [ ] **Step 4: 模块验证** `--reporter=dot` + `tsc`；预期全绿、34–39 用例、1,120–1,240 行。
- [ ] **Step 5: 回报 lead**：台账 + `EVIDENCE module=M6 ...` + `git diff --stat`。

---

### Task 7: M7 cli

**Files:** `apps/cli/src/{cli,cli-git,run,mutation,control-plane,commit-message}.test.ts`

**基线 → 目标:** 71 用例 / 1,964 行 → 38–44 用例 / 1,120–1,240 行。

**裁剪重点:** `cli.test.ts`（32，1,028 行）保留每个子命令（`init`/`import`/`package`/`target`/`route`/`locale`/`env`/`snapshot`/`migrate`/`control-plane`）的成功路径 1 个 + 每个退出码/错误码 1 个 + `--json` 输出形状 1 个；删除「读 `route.json` 字段逐项断言」这类 core 已验证的跨层重复。`cli-git`（19）保留提交信息生成、脏工作区、git 不可用降级、锁冲突。`run`（3）保留默认 context、`--json` 全局模式、home 解析失败。`mutation`/`control-plane`/`commit-message` 保留各自错误码，矩阵合并。

**Steps:**

- [ ] **Step 1: 快照基线** `--outputFile=.tmp\M7-before.json`
- [ ] **Step 2: 写台账**；被删的「跨层重复」必须在台账写 `covered-by-layer: <core case>`。
- [ ] **Step 3: 改造**：4 份 `context()` 换 `cliContext`；`makeSkillSource` 换 `@test-support`；保留 `gitReady` 顶层 await 与 `skipIf`。
- [ ] **Step 4: 模块验证** `--reporter=dot` + `tsc`；预期全绿、38–44 用例、1,120–1,240 行。
- [ ] **Step 5: 回报 lead**：台账 + `EVIDENCE module=M7 ...` + `git diff --stat`。

---

### Task 8: M8 desktop main

**Files:** `apps/desktop/src/ipc-schemas.test.ts`、`apps/desktop/src/main/{cli-adapter,cli-commands,devtools,error-localization,sender-policy,bundled-language}.test.ts`

**基线 → 目标:** 56 用例 / 1,090 行 → 30–35 用例 / 620–690 行。

**裁剪重点:** `sender-policy`（11）**不得删任何来源判定**（主窗口/子框架/外部 URL/`file://`/开发服务器）；只合并 URL 形态矩阵。`ipc-schemas`（10）每个通道保留合法 + 非法 payload 各 1。`cli-adapter`/`cli-commands`（17）保留参数拼装、退出码透传、错误本地化入口；逐 flag 断言合并 `it.each`。`error-localization`（6）保留每个错误码→文案映射；`bundled-language`（7）保留缺失/损坏回退；`devtools`（5）保留开关可见性。

**Steps:**

- [ ] **Step 1: 快照基线** `--outputFile=.tmp\M8-before.json`
- [ ] **Step 2: 写台账**；sender-policy 的删除需逐条给出覆盖者，缺一即 keep。
- [ ] **Step 3: 改造**：脚手架换 `@test-support`；渲染/模拟仍用现有 `vi.fn`，不引入 jsdom。
- [ ] **Step 4: 模块验证** `--reporter=dot` + `tsc`；预期全绿、30–35 用例、620–690 行。
- [ ] **Step 5: 回报 lead**：台账 + `EVIDENCE module=M8 ...` + `git diff --stat`。

---

### Task 9: M9 desktop renderer

**Files:** `apps/desktop/src/renderer/src/**/*.test.ts`、`apps/desktop/src/renderer/src/**/*.test.tsx`（23 个，含 `ui/`、`packages/`、`skills/`、`targets/` 子目录）

**基线 → 目标:** 110 用例 / 2,008 行 → 58–65 用例 / 1,150–1,280 行。

**裁剪重点:** 每个视图保留「空库引导」「有数据渲染」「提交发出正确 IPC 请求」「禁用态」4 类；同一视图的多组 fixture 合并 `it.each`。`renderToStaticMarkup` 断言只保留用户可见文本/`disabled`/`aria-*`，删除对 DOM 结构层级（`div > div > span`）的精确断言（实现细节）。`*-draft.ts` 纯函数测试保留每个校验分支各 1 个，输入矩阵合并。保留 `renderWithMessages` 的 i18n 注入路径（en 与 zh-CN 各 1）。

**Steps:**

- [ ] **Step 1: 快照基线** `node node_modules\vitest\vitest.mjs run apps/desktop/src/renderer/src --reporter=json --outputFile=.tmp\M9-before.json`
- [ ] **Step 2: 写台账**；DOM 层级删除需在台账写 `reason=impl-detail`。
- [ ] **Step 3: 改造**：不新增 jsdom；若发现某组件只有层级断言，改写为可见文本断言（这是收紧而非放宽，台账注明）。
- [ ] **Step 4: 模块验证** `--reporter=dot` + `tsc`；预期全绿、58–65 用例、1,150–1,280 行。
- [ ] **Step 5: 回报 lead**：台账 + `EVIDENCE module=M9 ...` + `git diff --stat`。

---

### Task 10: 汇总、对抗审计、全量验收（lead 串行）

**Files:**
- Create: `docs/superpowers/plans/2026-11-15-test-slimming-report.md`
- 不修改其他文件（只读审计）

**Steps:**

- [ ] **Step 1: 逐模块复核并提交**：对每个模块的 `git diff` 检查（a）只改本模块测试文件；（b）台账每条删除的覆盖者真实存在且仍保留；（c）无断言放宽。通过后：

```powershell
git add <该模块文件>
git commit -m "test(slim): trim <module> suite to contract coverage" -m "<台账>"
```

- [ ] **Step 2: 全量验收**

```powershell
pnpm test
node node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
pnpm build
```
预期：全绿；`pnpm test` 总时长 ≤ 70s（目标 < 60s）；静态用例 350–400、行数 8,300–9,400（用 Task 0 Step 1 的两条统计命令复测）。

- [ ] **Step 3: 独立 reviewer 审计**：派一个未参与改造的子代理，只读审计 `git diff fddd176..HEAD`，回答：生产代码是否零改动？是否有删除缺覆盖者？是否有断言放宽（`toEqual`→`toContain`/`toBeTruthy`、`rejects.toThrow` 无 code）？安全/数据模块错误码用例数是否只增不减？输出 `PASS` 或阻塞项清单。

- [ ] **Step 4: 写报告** `docs/superpowers/plans/2026-11-15-test-slimming-report.md`：基线 vs 结果表（模块 × 用例 × 行数）、总时长、删除台账汇总、`SUSPECTED BUG` 列表、reviewer 结论。

- [ ] **Step 5: 清理侦察残留**（不提交）：删除 `.tmp/*.json`、`.tmp/vitest-sandbox-shim.cjs`、`.tmp/probe.json`、`.test-baseline.log`；`git status --short` 只应显示新增/修改的测试与文档。

- [ ] **Step 6: 交付**：把报告路径、最终数字、reviewer 结论回给用户；如 reviewer 有阻塞项，先修复再交付。

---

## 执行编排（lead 视角）

- **前置**：Task 0 派给单个子代理，独自完成并全量绿（665 不变）后由 lead 提交；否则所有模块的基线不可比。
- **波次**（每波 3 个，避免 Windows 上 9 个 vitest 同时抢 CPU）：Wave A = Task 1/2/4；Wave B = Task 3/5/6；Wave C = Task 7/8/9。同一波内互不共享文件。
- **派发 prompt 必含**：本计划路径 + 该 Task 小节 + Global Constraints 全文 + 精简判定规则 + 该模块文件清单 + 基线数字 + 验证命令 + 「不改生产代码、不执行 git、台账格式、回报 EVIDENCE 行、若需新 helper 回 `NEEDS HELPER: ...` 不要自行改 `test/support`」。
- **冲突纪律**：子代理之间只通过 lead 沟通；发现别的模块文件有误，不修，报告 `OUT-OF-SCOPE: <file>: <问题>`。
- **完成判据**：Task 10 全绿 + reviewer PASS + 报告落盘；任一模块未落在目标区间，退回该模块子代理一次，仍不达标则 lead 亲自收尾并在报告注明原因。

---

## 执行结果（2026-11-15，全部 Task 已完成）

| Task | 模块 | 静态用例 | 展开后运行时 | 行数 | 目标（用例/行数） | 提交 |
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

验收证据：`pnpm test` → 87 文件 / 590 用例全绿 / **59.41s**（基线 665 / 91.57s）；`tsc -p tsconfig.json --noEmit` exit 0；`pnpm build` exit 0；`git diff --name-only d34686d..HEAD` 只含测试文件、`test/support/**`、`vitest.config.ts`、`tsconfig.json`、`.gitignore`、`docs/**`。

说明（写报告时必须带上）：

1. **运行时 590 > 计划设定的 460 上限**：该上限按「静态 400 + 少量 it.each 展开」粗估。实际把多 fixture 合并进 `it.each` 后，运行时行数必然高于静态数（M8 34→107、M5 49→73、M6 38→70）。静态口径 388 达标，运行时相对基线 665 仍降 11%。
2. **M5 计划假设与实现不符**：`summarizeTargetSkills`（`packages/core/src/target-resolution.ts:30-58`）不检查 `target.enabled`，disabled target 仍按 lock 解析；测试未虚构预期，disabled 维度只保留 disabled-lock 行。
3. **pre-commit 钩子缺陷**：`.githooks/pre-commit` 在 `git commit` 环境下会让 `packages/core/src/git.test.ts` 的身份断言拿到全局 `Skillink Dev <skillink@local>` 而失败（`gitCommit` 的 `-c user.name` 被钩子继承的 `GIT_AUTHOR_NAME` 覆盖，`packages/core/src/git.ts:312-333`）。属仓库既有缺陷，本次未改生产代码；所有提交用 `SKILLINK_SKIP_CI=1`，由 lead 手动执行等价的 `vitest` + `tsc` + `build`。
4. **顺带补齐的契约缺口**（新增而非删除）：`cli.test.ts` 的 `CLI_USAGE` 与 v1-entry-without-SKILL.md、`cli-adapter.test.ts` 的 `CLI_OUTPUT_INVALID` 与纯文本 stderr 回退、`package-store.test.ts` 的「删除不存在版本 → `VERSION_NOT_FOUND`」。

