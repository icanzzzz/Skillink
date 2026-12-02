# 应用版本显示设计

> 日期：2026-12-02
> 状态：待实现
> 关联：需求基准 R1–R4；`ARCHITECTURE.md` §3.5、§7.1、§7.2、§7.3、§10、§11
> 定位：本文件是「显示当前版本」的实现基准。命令名、JSON 形状、类型签名、IPC channel、i18n 键与显示文案以本文件为准；实现若需偏离，先改本文件。

## 1. 意图

给 Skillink 增加一个只读的版本显示模块：

- CLI 先提供稳定的外部版本接口 `skillink version [--json]`；
- GUI 不自行读取 `package.json`、不复制版本常量，只通过现有 `Renderer -> preload -> IPC -> cli-adapter -> runCli` 链路取版本；
- 侧栏底部最下方显示 `v<version>`，失败或不可用时显示 `v—`；
- 版本来源唯一：仓库根 `package.json` 的 `version`。

这是单机桌面应用的只读信息展示，不引入自动更新、网络请求或新的发布流程。

## 2. 目标

1. 根 `package.json` 的 `version` 成为应用版本的唯一事实来源。
2. `apps/cli`、`apps/desktop` 的 manifest 版本与根版本保持一致，并由测试守护。
3. 新增 CLI 命令 `skillink version`，支持 `--json`；人类输出与现有 `-V` 完全一致。
4. 现有 `apps/cli/src/run.ts:35` 的硬编码 `1.0.0` 改为同一版本源，消除 `-V` 与真实版本不一致。
5. 新增共享纯类型 `AppVersionReport`，CLI 与桌面端共用。
6. GUI 通过 CLI 取版本，在侧栏 `.sidebar-bottom` 的控制面按钮之后显示；失败降级为 `v—`，不阻塞现有 `snapshot` / `env` 刷新。
7. 补齐 CLI、adapter、IPC、renderer、i18n、版本一致性测试，并更新架构文档的模块表、命令清单、侧栏说明、测试策略与验收条目。

## 3. 非目标

- 不做自动更新、版本检查、下载或通知；
- 不显示构建号、commit hash、构建时间、Electron/Node/Chromium 版本；
- 不为桌面端维护独立的应用版本号；
- 不允许 GUI 读取 `package.json` 或复制 `1.1.0` 之类的常量；
- 不做版本历史、发布说明、升级向导；
- 不修改 `package.json` 的版本号、发布脚本、`electron-builder` 配置或安装包命名；
- 不引入新依赖；
- 不增加 `version --short`、`version --name` 等额外格式；
- 不把版本显示做成可配置位置或可点击入口。

## 4. 约束与既有架构

既有链路（`ARCHITECTURE.md` §7.3）：

```text
Renderer -> preload -> main/ipc.ts -> main/cli-adapter.ts
  -> @skillink/cli/run -> @skillink/core
```

约束：

- CLI 是唯一业务命令层；桌面主进程不直接 import Core，只把 IPC 请求翻译成 CLI argv；
- `@skillink/shared` 只放类型、schema、纯函数，不读写文件系统；
- renderer 不依赖 Node 内置模块、Electron 或 Core；
- 现有 CLI 启动时解析一次控制面并固定；`version` 不读取解析结果，不调用 `runtime.paths()` / `ensureHome()`；
- `-V, --app-version` 已存在，不能破坏；新增的 `version` 子命令与它必须输出同一版本；
- 现有 `ipc.test.ts` 对注册 channel 集合做精确断言，新增 channel 必须同步 `CHANNELS`；
- 现有 `run.test.ts` 对 help 命令顺序做断言，新增命令必须同步顺序数组；
- `i18n.test.ts` 强制 zh-CN 与 `EN_MESSAGES` 的键集合、占位符集合完全一致。

未发现与需求冲突的架构约束。唯一的既有缺陷是 `run.ts:35` 硬编码 `1.0.0` 与根 `package.json` 的 `1.1.0` 不一致；本设计把它作为必须修复项，而不是绕过。

## 5. 版本唯一来源

### 5.1 采用方案

新增 `apps/cli/src/app-version.ts`：

```ts
import type { AppVersionReport } from '@skillink/shared';
import rootManifest from '../../../package.json';

export const APP_VERSION = rootManifest.version;

export const APP_VERSION_REPORT: AppVersionReport = {
  name: rootManifest.name,
  version: APP_VERSION,
};
```

- `../../../package.json` 是仓库根 manifest；
- `tsup`、`electron-vite`、`vitest`、`tsx` 在构建或测试时把 JSON 内联，打包后的 CLI 与桌面主进程运行时不读文件；
- 只读取 `name` 与 `version` 两个字段；不把 manifest 路径暴露给 renderer；
- GUI 侧没有任何 `package.json` import 或版本常量。

### 5.2 为什么不用其他方案

| 方案 | 结论 | 原因 |
|---|---|---|
| CLI 直接 import 根 `package.json`（采用） | 采用 | 单一来源、无运行时文件读取、改动面最小；工具链均支持 JSON 模块 |
| 在 `tsup.config.ts` / `electron.vite.config.ts` / `vitest.config.ts` 写 `define` | 不采用 | 要改三个构建/测试配置并新增全局类型；配置间可能再次漂移 |
| CLI 运行时 `readFile(package.json)` | 不采用 | 打包后路径不存在；把只读常量变成 I/O 与失败分支 |
| 在 shared 写 `APP_VERSION` 常量 | 不采用 | 常量仍需人工同步，等于复制版本；shared 不应成为版本事实源 |
| 读取 `apps/desktop/package.json` 作为应用版本 | 不采用 | 与需求「根 `package.json` 为唯一来源」冲突；且会让 CLI 依赖桌面包 |

### 5.3 三个 manifest 的一致性

当前三者均为 `1.1.0`：

- 根 `package.json`：CLI 常量的来源；
- `apps/cli/package.json`：CLI workspace 的包身份；
- `apps/desktop/package.json`：`electron-builder` 生成安装包文件名与程序版本时默认读取的 manifest。

测试 `apps/cli/src/app-version.test.ts` 锁定：

```ts
import rootManifest from '../../../package.json';
import cliManifest from '../package.json';
import desktopManifest from '../../desktop/package.json';
import { APP_VERSION, APP_VERSION_REPORT } from './app-version.js';

expect(rootManifest.name).toBe('skillink');
expect(APP_VERSION).toBe(rootManifest.version);
expect(cliManifest.version).toBe(rootManifest.version);
expect(desktopManifest.version).toBe(rootManifest.version);
expect(APP_VERSION_REPORT).toEqual({
  name: rootManifest.name,
  version: rootManifest.version,
});
```

`packages/shared` 与 `packages/core` 的 `package.json` 版本不纳入应用版本锁：它们不影响 CLI 输出或安装包命名，纳入只会制造无关的发布约束。发布时若只改根版本而忘记改 CLI/桌面 manifest，测试会在打包前失败。

### 5.4 禁止事项

- renderer、preload、main 不得 import 根或应用 `package.json` 来取版本；
- 不得在 `App.tsx`、`AppVersion.tsx`、`shared.ts` 中写死 `1.1.0`；
- 不得让 `IPC` handler 直接返回 Electron `app.getVersion()`，否则 GUI 版本会绕过 CLI，违反 R4。

## 6. CLI 外部接口

### 6.1 命令契约

```text
skillink version [--json]
```

| 项目 | 契约 |
|---|---|
| 命令名 | `version`（顶级子命令） |
| 人类输出 | 裸 semver 一行，例如 `1.1.0`；与 `skillink -V` 完全一致 |
| JSON 输出 | `{"name":"skillink","version":"1.1.0"}`，由 `printJson` 以两空格缩进输出 |
| 退出码 | `0`；参数错误由 commander 返回 `1` |
| 控制面 | 不要求当前控制面；不调用 `runtime.paths()` / `ensureHome()` |
| Git | 不访问 Git |
| 副作用 | 不创建 home、不写配置、不加锁、不提交 |
| 参数 | 仅 `--json`；不接受位置参数 |

`-V, --app-version` 保留，描述从 `Show the CLI version` 改为 `Show the Skillink version`；其值改为 `APP_VERSION`。`-V` 与 `version` 的人类输出必须逐字节一致（都只有版本号与一个换行）。

JSON 输出不包 `ok` 包装，也不输出 `home` 等控制面字段；它就是共享类型 `AppVersionReport` 的序列化结果。

### 6.2 实现位置与签名

新增 `apps/cli/src/commands/version.ts`：

```ts
import type { Command } from 'commander';
import type { CommandRuntime } from '../command-runtime.js';
import { APP_VERSION_REPORT } from '../app-version.js';
import { printJson } from '../cli-context.js';

export function registerVersionCommand(
  program: Command,
  runtime: CommandRuntime,
): void {
  program
    .command('version')
    .description('Show the Skillink version')
    .option('--json', 'Output JSON')
    .action((options: { json?: boolean }) => {
      if (options.json) {
        printJson(runtime.context, APP_VERSION_REPORT);
        return;
      }
      runtime.context.stdout(APP_VERSION_REPORT.version);
    });
}
```

`run.ts` 修改：

- 顶部 `import { APP_VERSION } from './app-version.js';`
- 顶部 `import { registerVersionCommand } from './commands/version.js';`
- 第 35 行改为 `.version(APP_VERSION, '-V, --app-version', 'Show the Skillink version')`
- 在 `registerEnvironmentCommands(program, runtime);` 之后、`registerLocaleCommands(...)` 之前调用 `registerVersionCommand(program, runtime);`

注册顺序决定 help 顺序：`init, env, version, locale, migrate, snapshot, ...`。`apps/cli/src/run.test.ts:47-64` 的顺序数组要在 `'env'` 后插入 `'version'`。

### 6.3 控制面与启动顺序

`runCli` 仍在解析命令前执行现有的 `resolveControlPlaneHome()`，但结果只保存为 `home` / `resolutionError`，`version` action 不读取它们。因此：

- 没有当前控制面时，`skillink version` 仍返回 `0` 和版本号；
- 控制面清单损坏时，`resolutionError` 不会在 `version` 上抛出；
- 不初始化 home，不产生 `.skillink.lock`；
- 这是「不依赖控制面」，不是「跳过启动解析」。若未来把解析改为按命令惰性执行，属于独立优化，不在本设计范围。

### 6.4 输出示例

```text
$ skillink version
1.1.0

$ skillink -V
1.1.0

$ skillink version --json
{
  "name": "skillink",
  "version": "1.1.0"
}
```

### 6.5 共享类型

在 `packages/shared/src/reports.ts` 末尾增加纯 interface：

```ts
/** Application identity reported by `skillink version --json`. */
export interface AppVersionReport {
  name: string;
  version: string;
}
```

`packages/shared/src/index.ts:7` 已经 `export * from './reports.js';`，不需要额外导出，也不需要修改 `index.ts`。不增加 zod schema：数据由本进程 CLI 生成、只读、无可信边界问题；renderer 只取 `version` 字符串。

## 7. GUI 链路

### 7.1 链路

```text
App.tsx
  -> DesktopApi.getAppVersion()
  -> preload: ipcRenderer.invoke('skillink:app-version')
  -> main/ipc.ts: handle('skillink:app-version', () => cli.appVersion())
  -> main/cli-adapter.ts: appVersion() -> invoke<AppVersionReport>(['version'])
  -> invoke 自动追加 --json
  -> runCli(['version', '--json'])
  -> APP_VERSION_REPORT
```

### 7.2 main adapter

`apps/desktop/src/main/cli-adapter.ts`：

```ts
import type {
  AppVersionReport,
  CliErrorEnvelope,
  SnapshotReport,
} from '@skillink/shared';

export interface CliAdapter {
  invoke<T>(argv: string[]): Promise<T>;
  snapshot(): Promise<SnapshotReport>;
  runtimeStatus(): Promise<RuntimeStatus>;
  appVersion(): Promise<AppVersionReport>;
}

return {
  invoke: (argv) => enqueue(() => invoke(argv)),
  snapshot: () => enqueue(() => invoke<SnapshotReport>(['snapshot'])),
  runtimeStatus: () => enqueue(() => invoke<RuntimeStatus>(['env'])),
  appVersion: () => enqueue(() => invoke<AppVersionReport>(['version'])),
};
```

`invoke` 已有自动追加 `--json` 的逻辑（`cli-adapter.ts:48`），`appVersion()` 不重复追加。版本请求与现有命令共用同一个串行队列，避免与写操作交叉；它不参与 UI 的 busy 状态。

### 7.3 IPC

`apps/desktop/src/main/ipc.ts` 在 `skillink:runtime-status` 之后增加无参 handler：

```ts
handle('skillink:app-version', () => cli.appVersion());
```

- 沿用 `handle` 的 `assertTrustedSender` 与 `localize(error)`；
- 不需要 zod schema（无参数）；
- 不需要 `IpcHandlerOptions` 新字段。

`apps/desktop/src/main/ipc.test.ts`：

- `CHANNELS` 数组增加 `'skillink:app-version'`（`ipc.test.ts:20-48`）；
- `createStubCli` 的 adapter 增加 `appVersion: vi.fn(async () => ({ name: 'skillink', version: '1.1.0' }))`；
- 增加成功路径断言：调用 `listenerFor('skillink:app-version')(trustedEvent())` 返回上述对象；sender 校验由共享的 `handle` 统一执行，现有 sender gate 用例覆盖的是同一段逻辑，不需要为每个 channel 复制用例。

### 7.4 preload 与 DesktopApi

`apps/desktop/src/preload/index.ts` 在 `getRuntimeStatus` 附近增加：

```ts
getAppVersion: () => ipcRenderer.invoke('skillink:app-version'),
```

`apps/desktop/src/shared.ts`：

```ts
import type {
  AppVersionReport,
  // ...现有类型
} from '@skillink/shared';

export interface DesktopApi {
  // ...
  getRuntimeStatus(): Promise<RuntimeStatus>;
  getAppVersion(): Promise<AppVersionReport>;
  // ...
}
```

preload 没有独立单测，靠 `DesktopApi` 类型与 `pnpm typecheck` 守护；renderer 通过 `client.getAppVersion()` 获得类型。

### 7.5 renderer 状态与加载顺序

`apps/desktop/src/renderer/src/App.tsx`：

```ts
const [appVersion, setAppVersion] = useState<string | null>(null);

function loadAppVersion(): void {
  if (!client) {
    return;
  }
  void client
    .getAppVersion()
    .then((report) => setAppVersion(report.version))
    .catch(() => setAppVersion(null));
}

useEffect(() => {
  void refresh().then(() => loadAppVersion());
  reloadRuntimeStatus();
}, []);
```

关键点：

- **不阻塞现有刷新**：`version` 只在 `refresh()`（控制面清单 + `snapshot`）完成后再请求；`env` 仍由 `reloadRuntimeStatus()` 独立发起。版本命令不进入 `busy`，不等待 `refresh` 的 UI 状态；
- **失败静默降级**：`loadAppVersion` 自己 `catch` 并置 `null`，不写 `error` / `snapshotError`，不弹 toast，不清 snapshot；
- **不参与 generation**：版本是进程内静态信息，控制面切换不重新读取，也不会因 `generationRef` 变化而丢弃；
- **无 bridge 时**：`client` 为空，直接保持 `null`，显示 `v—`；
- **无当前控制面时**：`refresh()` 仍会正常结束（错误写入 snapshot 区域），随后版本仍能显示，因为 `version` 不依赖控制面；
- 不在每次手动刷新、apply、GC 后重复取版本；版本在一次应用生命周期内不变。

### 7.6 展示组件

新增 `apps/desktop/src/renderer/src/AppVersion.tsx`：

```tsx
import type { ReactNode } from 'react';
import { useI18n } from './i18n.js';

export interface AppVersionProps {
  version: string | null;
}

export function AppVersion({
  version,
}: AppVersionProps): ReactNode {
  const { t } = useI18n();
  const available = typeof version === 'string' && version.length > 0;
  const label = available
    ? t('app.version.title', { version })
    : t('app.version.unavailable');

  return (
    <p className="app-version" title={label} aria-label={label}>
      {available ? `v${version}` : 'v—'}
    </p>
  );
}
```

- 正常：`v1.1.0`；
- 不可用：`v—`（`U+2014`，不是连字符 `-`）；
- `title` 与 `aria-label` 使用同一句可访问文案；
- 组件不请求数据、不判断控制面，只做纯展示，便于单测；
- `App.tsx` 在 `.sidebar-bottom` 内、控制面按钮之后渲染：

```tsx
<div className="sidebar-bottom">
  <GitUnavailableNotice visible={gitAvailable === false} />
  <LanguageTrigger onClick={() => setLanguageOpen(true)} />
  <button className="control-plane-trigger" ...>
    ...
  </button>
  <AppVersion version={appVersion} />
</div>
```

### 7.7 样式

`apps/desktop/src/renderer/src/styles.css` 增加：

```css
.app-version {
  margin: 0;
  color: var(--ink-muted);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 1.4;
  text-align: right;
  letter-spacing: 0.02em;
}
```

`.sidebar-bottom` 已是 `display: flex; flex-direction: column; gap: 10px; margin-top: auto;`，无需改布局。版本标签位于最底部，右对齐，与侧栏控制面按钮的 mono 风格一致，但不做成按钮。

## 8. i18n

### 8.1 新增键

`packages/shared/src/i18n-en.ts`（英文权威）：

```ts
'app.version.title': 'Skillink version {version}',
'app.version.unavailable': 'Skillink version is unavailable',
```

`locales/zh-CN.json`（`messages` 内，建议紧随 `app.controlPlane`）：

```json
"app.version.title": "Skillink 版本 {version}",
"app.version.unavailable": "无法获取 Skillink 版本",
```

- key 集合与 `{version}` 占位符集合必须与英文完全一致，现有 `packages/shared/src/i18n.test.ts:85-104` 会强制这一点；
- `v` 前缀与 `—` 不进入翻译，避免不同语言把版本号格式改坏；
- 不新增语言包 schema 字段。

### 8.2 语言包版本

**不** bump `locales/zh-CN.json` 的 `version`（当前 `1.0.13`）。理由：

- `apps/desktop/src/main/bundled-language.ts:39-59` 的 `shouldRefreshBundledLanguagePack` 在已安装副本缺少任一内置 key 时就会返回 `true`；
- 新 key 必然缺失，未改动的内置包副本会在启动时自动刷新；
- bump 版本会让所有身份匹配的内置包副本（包括用户改过文案但保留 `name` / `nativeName` 的副本）按版本覆盖，扩大影响面；
- 没有测试硬编码 `1.0.13`，但保持版本不变更符合「最小改动、保护自定义包」的既有策略。

## 9. 测试策略

| 测试文件 | 新增/修改 | 覆盖点 |
|---|---|---|
| `apps/cli/src/app-version.test.ts` | 新增 | 根/CLI/桌面 manifest 版本一致；`name === "skillink"`；`APP_VERSION_REPORT` 形状 |
| `apps/cli/src/run.test.ts` | 修改 | help 顺序插入 `version`；`version` 人类输出；`version --json` 形状；`-V` 与 `version` 输出一致；不创建 home |
| `apps/desktop/src/main/cli-adapter.test.ts` | 修改 | `appVersion()` 调用 `['version','--json']`；返回 `AppVersionReport`；与现有串行队列一致 |
| `apps/desktop/src/main/ipc.test.ts` | 修改 | `CHANNELS` 含 `skillink:app-version`；handler 返回版本；sender 校验沿用 |
| `apps/desktop/src/renderer/src/AppVersion.test.tsx` | 新增 | `v1.1.0`；`v—`；`title` / `aria-label` 正常与失败文案；英文与 zh-CN 文案 |
| `packages/shared/src/i18n.test.ts` | 不改 | 现有键集合与占位符断言自动守住新增 key |
| `apps/desktop/src/renderer/src/App.refresh.test.ts` | 不改 | 版本不参与 `runRefresh` 竞态；不引入回归 |

### 9.1 CLI 测试细节

`apps/cli/src/run.test.ts` 新增：

```ts
it('reports the same version from -V and version', async () => {
  const home = path.join(await tempDir('skillink-version-'), 'missing');
  const short = cliContext(home);
  const long = cliContext(home);
  expect(await runCli(['-V'], short)).toBe(0);
  expect(await runCli(['version'], long)).toBe(0);
  expect(short.out).toEqual([APP_VERSION]);
  expect(long.out).toEqual([APP_VERSION]);
});

it('prints the version report as JSON', async () => {
  const home = path.join(await tempDir('skillink-version-'), 'missing');
  const ctx = cliContext(home);
  expect(await runCli(['version', '--json'], ctx)).toBe(0);
  expect(JSON.parse(ctx.out.join('\n'))).toEqual(APP_VERSION_REPORT);
  expect(ctx.err.join('\n')).toBe('');
});

it('does not initialize a missing home', async () => {
  const home = path.join(await tempDir('skillink-version-'), 'missing');
  const ctx = cliContext(home);
  expect(await runCli(['version'], ctx)).toBe(0);
  await expect(stat(home)).rejects.toMatchObject({ code: 'ENOENT' });
});
```

`cliContext(home)` 只设置 `context.home`，不会创建目录；`version` 不调用 `ensureHome()`，因此目录保持不存在。该用例同时证明版本命令没有走需要控制面的路径。

### 9.2 adapter / IPC 测试细节

- `cli-adapter.test.ts` 用现有 `runnerReturning` 助手，断言记录 argv 为 `['version', '--json']`，返回 `{ name: 'skillink', version: '1.1.0' }`；
- 真实 CLI 集成用例（已有 `SKILLINK_HOME` 环境）增加 `adapter.appVersion()` 返回与 `APP_VERSION` 相同；
- `ipc.test.ts` 的 `CHANNELS` 精确数组加 `skillink:app-version`；stub 的 `appVersion` 返回固定对象；新增成功路径断言。

### 9.3 renderer 测试细节

使用现有静态渲染风格（`renderToStaticMarkup` + `i18n.test-utils.tsx`）：

```tsx
const html = renderWithMessages(<AppVersion version="1.1.0" />, {});
expect(html).toContain('v1.1.0');
expect(html).toContain('title="Skillink version 1.1.0"');
expect(html).toContain('aria-label="Skillink version 1.1.0"');

const unavailable = renderWithMessages(<AppVersion version={null} />, {});
expect(unavailable).toContain('v—');
expect(unavailable).toContain('title="Skillink version is unavailable"');
```

zh-CN 用例传入 `{'app.version.title': 'Skillink 版本 {version}', 'app.version.unavailable': '无法获取 Skillink 版本'}`，断言中文文案。

### 9.4 门禁

实现完成后必须运行：

```bash
pnpm test
pnpm typecheck
pnpm build
```

重点确认：

- `pnpm test` 中 `i18n.test.ts` 的键集合断言通过；
- `pnpm typecheck` 接受跨 workspace 根 `package.json` 的 JSON import；
- `pnpm build` 的 `tsup`（CLI）与 `electron-vite`（main）都能内联根 manifest，且打包产物不依赖仓库相对路径。

若任一构建工具拒绝跨包根 JSON import，先回到本设计增加「构建期 define」备选方案并评审，不得在实现中直接改为运行时读文件或复制常量。

## 10. ARCHITECTURE.md 更新

本设计已同步更新以下章节（目标状态；实现后按实测补 §11.1）：

| 章节 | 更新 |
|---|---|
| 文档头 | 状态追加 `app version display（2026-12-02）` |
| §3.5 | CLI 目录树增加 `app-version.ts`，`commands/` 列表增加 `version`；关键模块表增加 `apps/cli/src/app-version.ts`、`apps/cli/src/commands/version.ts`、`desktop/src/renderer/src/AppVersion.tsx`；`shared/src/reports.ts` 职责补「版本」 |
| §7.1 | 命令清单与 JSON 清单在 `env` 后增加 `version`；增加「版本查询」段落，写明根 `package.json`、`-V` 一致、无控制面、JSON 形状、退出码 |
| §7.2 | GUI 功能列表增加「版本」；侧栏底部控制面按钮之后显示 `v<version>`；补充失败降级、不随控制面刷新、不阻塞 `snapshot` / `env` |
| §7.3 | 双入口链路补充版本链路；说明 CLI 构建期内联根 manifest、安装包版本由 `apps/desktop/package.json` 提供、测试锁三者一致 |
| §10 | 测试表增加「版本测试」行；重点用例增加第 23 条 |
| §11 | 追加第 39 条验收（现 38 条） |
| §11.1 | 实现完成后按实测追加版本冒烟记录；本设计阶段不预先声称通过 |

验收条目第 39 条建议原文：

> 39. GUI 侧栏底部（控制面按钮之后）显示 `v<version>`；版本由 `skillink version --json` 经 preload/IPC/CLI 获取；CLI 不可用或读取失败时显示 `v—`，且不阻塞 snapshot/env 刷新。

## 11. 条款对照表

| 条款 | 原文 | 本设计如何满足 | 验证证据 |
|---|---|---|---|
| R1 | 加一个软件显示当前版本的模块 | 新增 `AppVersion` 纯展示组件；`App` 持有 `appVersion` 状态；侧栏底部控制面按钮之后显示 `v<version>`；失败显示 `v—` | `AppVersion.test.tsx`；§11 第 39 条；手工冒烟侧栏位置 |
| R2 | 以抽象设计为唯一基准 | 本文件固化命令、JSON、类型签名、IPC channel、i18n 键、显示文案与测试；`ARCHITECTURE.md` 同步到目标状态；实现偏离必须先改本文件 | 本文件 + §10 架构更新清单；代码评审对照本文件 |
| R3 | 先从cli实现一个获取版本的外部接口 | 先交付 `apps/cli/src/app-version.ts` 与 `skillink version [--json]`；人类输出与 `-V` 一致；不依赖控制面；CLI 单测先于 GUI | `app-version.test.ts`、`run.test.ts`；`pnpm build` 后 `skillink version --json` |
| R4 | gui从cli调用获取版本信息显示 | GUI 只走 `DesktopApi.getAppVersion()` → preload `skillink:app-version` → `cli.appVersion()` → `invoke(['version'])` → `runCli`；不读 `package.json`、不用 Electron `app.getVersion()` | `cli-adapter.test.ts`、`ipc.test.ts`、`AppVersion.test.tsx`；模块边界测试 |

## 12. 给实现者的精确契约

### 12.1 命令与输出

```text
skillink version
skillink version --json
skillink -V
```

- `version` 人类输出：`1.1.0` + 换行；
- `-V` 人类输出：`1.1.0` + 换行；
- `version --json` stdout：

```json
{
  "name": "skillink",
  "version": "1.1.0"
}
```

- 退出码：成功 `0`；未知选项/多余参数 `1`；
- 不创建 home、不写文件、不访问 Git、不要求控制面。

### 12.2 类型签名

```ts
// packages/shared/src/reports.ts
export interface AppVersionReport {
  name: string;
  version: string;
}

// apps/cli/src/app-version.ts
export const APP_VERSION: string;
export const APP_VERSION_REPORT: AppVersionReport;

// apps/cli/src/commands/version.ts
export function registerVersionCommand(
  program: Command,
  runtime: CommandRuntime,
): void;

// apps/desktop/src/main/cli-adapter.ts
export interface CliAdapter {
  appVersion(): Promise<AppVersionReport>;
}

// apps/desktop/src/shared.ts
export interface DesktopApi {
  getAppVersion(): Promise<AppVersionReport>;
}

// apps/desktop/src/renderer/src/AppVersion.tsx
export interface AppVersionProps {
  version: string | null;
}
```

### 12.3 IPC / preload

| 项 | 值 |
|---|---|
| channel | `skillink:app-version` |
| main handler | `() => cli.appVersion()` |
| preload | `getAppVersion: () => ipcRenderer.invoke('skillink:app-version')` |
| DesktopApi | `getAppVersion(): Promise<AppVersionReport>` |
| 参数 | 无 |
| 错误 | 由现有 `handle` 的 `localize` 包装；renderer 只捕获并降级，不展示错误 |

### 12.4 i18n 键

| key | en | zh-CN |
|---|---|---|
| `app.version.title` | `Skillink version {version}` | `Skillink 版本 {version}` |
| `app.version.unavailable` | `Skillink version is unavailable` | `无法获取 Skillink 版本` |

### 12.5 显示

- 位置：`App.tsx` 的 `.sidebar-bottom`，`control-plane-trigger` 之后；
- 正常：`v<version>`，例如 `v1.1.0`；
- 不可用：`v—`（`U+2014`）；
- `title` / `aria-label`：正常用 `app.version.title`，不可用用 `app.version.unavailable`；
- 样式类：`.app-version`；只读文本，不是按钮。

## 13. 实施顺序

1. `packages/shared/src/reports.ts` 增加 `AppVersionReport`；
2. `apps/cli/src/app-version.ts` + `app-version.test.ts`；
3. `apps/cli/src/commands/version.ts` + `run.ts` 接入 + `run.test.ts`；
4. `apps/desktop/src/shared.ts` → `cli-adapter.ts` → `ipc.ts` → `preload/index.ts` + adapter/IPC 测试；
5. `AppVersion.tsx` + `App.tsx` + `styles.css` + renderer 测试；
6. `i18n-en.ts` 与 `locales/zh-CN.json` 同步；
7. 跑 `pnpm test` / `pnpm typecheck` / `pnpm build`，按实测更新 `ARCHITECTURE.md` §11.1 与测试计数；
8. 手工冒烟：无控制面时侧栏仍显示版本；破坏 CLI 可执行文件或让 IPC 拒绝时显示 `v—`，snapshot/env 仍正常。

## 14. 风险与回退

| 风险 | 影响 | 处理 |
|---|---|---|
| 跨包根 `package.json` JSON import 不被某个构建工具接受 | `typecheck` / `build` 失败 | 先跑门禁；若失败，评审「构建期 define」备选方案，更新本设计后再实现；不得改为运行时读文件或复制常量 |
| 根/CLI/桌面 manifest 版本漂移 | `-V`、`version`、安装包版本不一致 | `app-version.test.ts` 三向锁定；发布前测试失败 |
| 已安装 zh-CN 语言包缺少新 key | 侧栏版本文案回退英文 | `bundled-language.ts` 的缺 key 刷新逻辑启动时更新内置副本；不 bump 语言包版本 |
| 版本请求排在 snapshot 前拖慢首屏 | 首屏 snapshot 延迟 | 版本在 `refresh()` 完成后才请求；`env` 独立；版本不设 busy |
| 版本失败被误当成页面错误 | 侧栏出现红色错误或 toast | `loadAppVersion` 独立 catch，只置 `null`；不写 `error` / `snapshotError` |
| GUI 绕过 CLI 取版本 | 违反 R4，版本来源分叉 | 代码评审 + 模块边界测试；`DesktopApi` 只暴露 `getAppVersion`，不暴露 `app.getVersion` |
| 安装包版本与 CLI 版本不一致 | 安装包文件名与 `skillink version` 不同 | 三 manifest 一致性测试；`electron-builder` 继续读 `apps/desktop/package.json`，不修改打包配置 |

## 15. 文件清单

本设计任务（已完成/待完成）：

- 修改 `ARCHITECTURE.md`（§3.5、§7.1、§7.2、§7.3、§10、§11，文档头状态）；
- 新增 `docs/superpowers/specs/2026-12-02-app-version-design.md`（本文件）。

后续实现（不在本设计任务内）：

- 修改 `packages/shared/src/reports.ts`；
- 新增 `apps/cli/src/app-version.ts`、`apps/cli/src/app-version.test.ts`；
- 新增 `apps/cli/src/commands/version.ts`；
- 修改 `apps/cli/src/run.ts`、`apps/cli/src/run.test.ts`；
- 修改 `apps/desktop/src/shared.ts`、`apps/desktop/src/main/cli-adapter.ts`、`apps/desktop/src/main/cli-adapter.test.ts`、`apps/desktop/src/main/ipc.ts`、`apps/desktop/src/main/ipc.test.ts`、`apps/desktop/src/preload/index.ts`；
- 修改 `apps/desktop/src/renderer/src/App.tsx`、`apps/desktop/src/renderer/src/styles.css`；
- 新增 `apps/desktop/src/renderer/src/AppVersion.tsx`、`apps/desktop/src/renderer/src/AppVersion.test.tsx`；
- 修改 `packages/shared/src/i18n-en.ts`、`locales/zh-CN.json`。

明确不修改：根/各 workspace `package.json`、`apps/desktop/electron-builder` 配置、发布脚本、`packages/shared/src/index.ts`（已 re-export）。
