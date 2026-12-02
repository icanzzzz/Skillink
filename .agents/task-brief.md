# 需求基准：显示当前版本

- 任务：为 Skillink 增加显示当前版本的模块。
- 冻结时间：2026-12-02（Asia/Shanghai）
- 工作区：`C:\Users\TaiBai\VSCodeWorkSpace\Typescript\Skillink`
- 抽象设计基准：`ARCHITECTURE.md`（v2.0，仓库内唯一架构基准）

## 条款清单（逐条保留用户原话）

| 编号 | 用户原话 | 约束解读 |
| --- | --- | --- |
| R1 | 加一个软件显示当前版本的模块 | 必须新增「显示当前版本」能力，作为软件的一部分可被用户看到。 |
| R2 | 以抽象设计为唯一基准 | 先以 `ARCHITECTURE.md` 的抽象设计为唯一依据补全版本模块设计，再按该设计实现；实现不得偏离或反向修改架构基准来迁就代码。 |
| R3 | 先从cli实现一个获取版本的外部接口 | CLI 必须先提供可被外部调用的版本查询接口（命令 + 机器可读输出）。 |
| R4 | gui从cli调用获取版本信息显示 | GUI 不得自行读取 `package.json` 或复制版本常量；必须经既有 GUI → CLI 链路调用 R3 的接口，并把结果显示在界面上。 |

## 上下文（非新增条款，供执行者定位）

- 既有链路（`ARCHITECTURE.md` §7.3）：Renderer → preload → `main/ipc.ts` → `main/cli-adapter.ts` → `@skillink/cli/run` → `@skillink/core`；CLI 是唯一业务入口。
- 现有缺陷：`apps/cli/src/run.ts:35` 的 `-V, --app-version` 硬编码 `1.0.0`，与根 `package.json` 的 `1.1.0` 不一致；本任务必须让版本只有一个事实来源。
- 现有测试/门禁：`pnpm test`、`pnpm typecheck`、`pnpm build`；模块边界与 ESM 格式测试不可绕过。
- 设计文档落点：`ARCHITECTURE.md` 相关章节 + `docs/superpowers/specs/` 下的本任务设计稿。
- 验收以本文件 R1–R4 与设计稿中的可验证条目为准；完成时必须给出「条款 → 证据」表。
