# 架构对齐报告（2026-11-28）

本轮任务由用户下达：「以抽象架构为唯一基准，进行修复」。基准文档是 `ARCHITECTURE.md`（v2.0 规范），方向是单向的——**代码向文档对齐**，不允许把文档改成迁就代码。审计遗留清单（`docs/audit-2026-11-21.md` §3）中的 B1-B6、M1-M30 共 36 条全部进入裁决，low 级别不在本轮范围。

## 1. 判定方法

36 条不是"缺陷清单"，而是"代码与架构预期不一致的线索"。为避免把设计约定当成 bug 修掉（上一轮已经踩过一次：`skill remove` 的引用口径其实是 §6.7 明文），本轮先做一次**独立仲裁**：

- 仲裁输入：`ARCHITECTURE.md` 全文（§4-§11）、每条发现的实现现状、以及历史设计文档（`docs/superpowers/specs/`）。
- 仲裁输出：每条给出「架构依据原文摘录 / 期望行为 / 代码现状 / 修复方向 / 文档动作 / 裁定」。
- 裁定三分：**确认缺陷**（改代码）/ **设计如此**（不改，必要时补测试固化为契约）/ **文档需澄清**（代码对，文档表述陈旧）。

结果：**确认缺陷 21 条、设计如此 11 条、文档需澄清 4 条**，另有 0 条"架构未覆盖"的附加偏差。

## 2. 确认缺陷与修复（21 条）

| 编号 | 架构依据 | 缺陷机制 | 修复 |
| --- | --- | --- | --- |
| B1 | §6.4 `apply` 删除真实目录/文件不恢复 | `apply` 删掉真实目录与删掉旧投影，输出完全一样；调用方无法区分"可重建"与"不可恢复" | `ApplyOperation` 增加 `previousKind` / `destructive`；`destructive` 只对 directory/file/other 为 true，与 `target.mode` 无关；CLI 人类可读输出追加 `(deletes a real <kind>; cannot be restored)`，`--json` 不加文案但保留字段 |
| B3 | §6.10 锁覆盖命令与提交 | 锁只有 `{pid,startedAt}`，mtime 10 分钟即判过期；持有者被挂起/机器慢时锁可被误抢，且 `finally` 无条件删除会让两个进程同时在锁内 | `{pid,startedAt,token,heartbeatAt}`；60s 心跳；`stale` = 进程不存在或心跳超过 3 个周期；抢占先 `rename` 到 `.stale.<uuid>` 再复核；释放校验 token |
| B4 | §7.2 刷新 = 一次 snapshot | 连续两次刷新/切换控制面时，旧结果可能覆盖新结果 | 刷新带单调递增 generation，返回后比对再写状态；切换控制面先递增；`workspace-loader` 两次 IPC 之间检查是否过期 |
| B5 | §7.2 已分配 target 仍可改 package 版本 | 已分配的 package 在 picker 里被 `disabled`，无法改版本；`route remove` 无 `force` 通道 | 解除 `disabled`（保留"已分配"标记）；IPC schema 增加 `force`，`ROUTE_INVALID` 时二次确认后才透传 `--force` |
| B6 | §7.1 参数解析错误 = 退出码 1 | `gc --max-age-days ''` 被 `Number('')` 当 0，且在 mutate 之后才报错 | 空串/带符号/小数/非十进制整数一律 `CLI_USAGE`，任何 mutate 之前拒绝；`0` 合法 |
| M9 | §6.9 迁移可重入 | 迁移顺序写 v2 后删除 v1 清单，中途崩溃后再跑报"配置已存在"，控制面永久卡死 | 收尾可重入：v2 三件套齐备且可解释 → 只删 v1 清单并返回成功；部分写入 → 安全重跑；不可解释 → 冲突且提示 `skillink init` |
| M11 | §4.2 skill 内容必须是真实目录 | `stat` 跟随符号链接，导入/校验一个链接目录即可让库"通过" | 内容校验改 `lstat` 并拒绝链接/junction；`scanFolder` 新增 `allowRootLink`（默认 false，仅 link 投影校验传 true） |
| M12 | §4.3 metadata 以最新导入为准 | 合并顺序让旧值胜出，重导入改不动 metadata | 改为 `{...existing, ...input}` |
| M13 | §3.4 清单写入需串行 | `control-planes.json` 的 add/use 是读-改-写且无锁，两个进程可互相覆盖 | 清单独立锁 `<清单路径>.lock`，只覆盖该读改写，不复用 home 锁 |
| M14 | §4.4 损坏语言包不阻止启动 | settings 用 `.strict()`，多一个未知键即整体判损坏并回退 en；损坏包被静默跳过 | settings 改 `.passthrough()`；`listLanguagePacks`/`getLanguageState` 新增 `onInvalidPack` 上报（路径+原因），CLI `locale list` 写 stderr |
| M15 | §7.1 只读命令不产生副作用 | 只读命令会 `ensureHome()`，在缺失 home 上静默创建整套控制面 | `ensureHome(paths, {create:false})`；6 个只读调用点改 `runtime.readPaths()`；缺失 home 输出空结果、退出 0；v1 守卫保留 |
| M17 | §7.1 显式 spec 解析 | `name@version` 解析错误报 `ROUTE_INVALID`；同名不同版本被静默覆盖 | 解析错误与非 semver 报 `CLI_USAGE`；同名不同版本报错，同名同版本幂等 |
| M19 | §6.9 空 home 上 migrate 为 no-op | 空 home 的 migrate 会触发隐式初始化并产生提交 | 先检 v1 清单是否存在，缺失则不进入写入路径，返回 `{migrated:false}` |
| M21 | §7.3 IPC 错误 code 必填 | CLI 错误跨 IPC 后只剩本地化 message，renderer 拿不到 code；ZodError 的内部结构直达界面 | ZodError → `IPC_INVALID_ARGUMENT`（只暴露首个字段）；未知 → `UNKNOWN`；CLI 错误 → `IpcError` 携带原 code 与 details |
| M23 | §7.2 默认选中稳定版 | GUI 直接取 `sortVersionsDesc()[0]`，预发布版会被默认选中 | `tags.latest`（且该版本在库）否则 `preferredVersion`（最高稳定版） |
| M24 | §7.2 对话框状态 | package 列表变化会重建草稿，冲掉用户正在填的内容；切换 target 后残留旧选择 | 依赖收窄到 `[open, targetId]`，列表走 ref；切换 target 重建草稿；失效选中项兜底 |
| M26 | §4.4 语言包刷新不得阻塞启动 | 建窗前 `await` 刷新内置语言包，无超时 | 5s 超时 + 告警，失败不阻塞窗口 |
| M27 | §7.3 安装器 PATH 失败不得中止安装 | `skillink-path.ps1` 无 try/catch、无退出码；NSIS 调用后从不检查结果 | 脚本归一化路径（忽略大小写与尾分隔符）并返回 0/1/2；安装器判非 0 提示"PATH 未更新" |
| M28 | §7.3 IPC 必须先校验 sender 与 payload | 闸门无自动化测试，回归只能靠人工 | 新增 `apps/desktop/src/main/ipc.test.ts`：伪造 sender → `IPC_FORBIDDEN`、payload 不符 → `IPC_INVALID_ARGUMENT`、业务命令不得执行 |
| M29 | §6.10 控制面只 stage 受管路径 | skills 仓库的 `git add` 走 `-A`，会把用户在 `skills/` 里的手改与未跟踪文件一起提交 | 无 HEAD 的首次提交仍允许整仓 baseline；已有 HEAD 且有改动必须显式 pathspec，否则 `IO_ERROR`；干净则跳过 |
| M30 | §6.10 skills 先提交、控制面后提交 | 控制面提交失败时 skills 已前进，下次命令被 `GIT_DIRTY` 卡死且无恢复指引 | 捕获失败后 `git reset --soft` 回 preHead（内容保留），错误带 `skillsReset` 与恢复命令；reset 自身失败不吞错 |

## 3. 设计如此（11 条，不改代码）

B2（回滚只恢复本次创建的投影）、M1（限流只针对导入源）、M2（doctor/apply 重新哈希是有意选择）、M3（严格 schema 只点名 `route.json`）、M8（copy 模式的崩溃遗留临时目录需手工清理）、M10（扫描与导入的 name 来源不同）、M16（成功信封存在多种形态）、M18（`argv.includes('--json')` 必须支持解析失败）、M20（`route add` 会创建目录并规范化路径）、M22（逐项 refresh 不违反"一次 snapshot"）、M25（apply 不在 GUI 危险操作确认清单内）。

这些条目没有代码改动，但其中 M1/M3/M8/M10/M16/M18/M20/M22/M25 已由既有测试覆盖；本轮在文档里把口径写死，避免下一轮审计再次误判。

## 4. 文档需澄清（4 条，代码正确）

M4（"解析失败跳过投影 GC"只适用于配置写入路径；`gc`/`plan-gc` 遇到损坏图整体中止，dry-run 同样）、M5（保留期按版本目录 mtime 计龄，取消引用不重置）、M6（`doctor` 覆盖全部 target 含 `disabled`；`status` 对 disabled 只输出 `disabled`）、M7（link 模式只校验 realpath，手改内容要 `doctor`/`apply` 才哈希；copy 模式才比 integrity）。

## 5. 写入架构文档的新规范（23 条）

这 23 条在修复前**没有明文规定**，属于"按既有原则推导出的期望行为"。已按语义位置写入 `ARCHITECTURE.md`（文档从 1191 行增至 1277 行），并在 `README.md` 同步两处用户可见口径：

| 落点 | 条目 |
| --- | --- |
| §3.4 控制面清单 | M13 独立锁与读改写语义 |
| §4.1 target 路径 | M3 `~`/环境变量展开与 `UNSAFE_PATH` |
| §4.3 skill/package 文件 | M3 严格性分级、M12 metadata 合并方向 |
| §4.4 语言包与 settings | M14 未知键忽略 / 损坏包回退并告警、M26 启动刷新超时 |
| §6.4 apply | B1 `previousKind`/`destructive` 语义（含"仅提示、不改回滚"） |
| §6.5 status | M7 link 不哈希、copy 比 integrity |
| §6.6 doctor | M6 覆盖 disabled target |
| §6.7 GC | M5 计龄起点、M4 整体中止语义 |
| §6.9 迁移 | M9 收尾可重入四分支、M19 空 home no-op |
| §6.10 提交与锁 | B3 锁协议（token/心跳/stale/抢占/释放）、M29 stage 规则、M30 补偿 |
| §7.1 CLI 契约 | B6 数值参数、M17 显式 spec、M15 只读命令 |
| §7.2 GUI | M23 默认版本、B5/M24 对话框状态 |
| §7.3 IPC/安装器 | M21 错误信封与 code、M27 PATH 脚本退出码 |
| §8.1 / §9 | M21 安全边界、B3/M13 本地状态 |
| README | M19 migrate no-op、M5 GC 计龄 |

## 6. 验证证据

| 检查 | 结果 |
| --- | --- |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | exit 0 |
| `vitest run`（全量） | **90 文件 / 729 用例全绿**（修复前 90/675，仅 1 红；本轮新增 54 例） |
| `pnpm build` | exit 0（仅既有 `node:path`/`node:os` externalized 警告） |
| `git diff --stat` | 60 个源文件 + 3 个新测试文件，+4558 / −517 |
| 真实 CLI 冒烟 | 只读命令在未初始化 home 上 exit 0 且不建目录；`init` 连跑两次各 exit 0；`skill add/remove`、`gc --apply`、`rollback` 的 skills 提交只 stage 本次涉及的版本目录 |

## 7. 未做与残留风险

1. **low 级别问题**未处理（用户裁定范围只到 M 级）；完整清单见 `docs/audit-2026-11-21.md` §3。
2. `apply --dry-run` / `gc`（默认 dry-run）仍在写命令运行时内 `ensureHome()`，在缺失 home 上会创建控制面。§6.10 只承诺"dry-run 不提交"，未承诺"不建目录"，故本轮不改，但已在规范里明确只读命令与 dry-run 的边界，若需要严格无副作用应单独开条目。
3. 锁协议仍有两个极窄竞态：持有者被挂起超过 3 个心跳周期后被抢占、恢复后刷新心跳可能覆盖继任者的锁内容；`restoreDisplacedLock` 在"移开后有人新建锁"时也可能覆盖新锁。两者都需要"挂起 + 恰好同时抢占"才可触发，已在代码注释与本节登记。
4. `skills` 仓库首次提交（无 HEAD）无法 `reset --soft`，此时控制面提交失败只能人工核对（错误里给了 `git log --oneline -5`）。
5. 控制面 `git add` 成功、`commit` 失败时 index 仍为 staged 状态（既有行为，M30 只补偿 skills），文档已注明。
6. 渲染层测试是 node 环境下的纯函数测试，仓库无 jsdom/@testing-library，DOM 事件路径没有自动化覆盖；本轮新增的交互（标签直切版本、force 二次确认、destructive 徽标）靠类型 + 纯函数测试 + 代码审查保证。
7. 桌面端未做真机视觉验收（RTL、Windows 长路径、OneDrive 等既有未验证项不变）。
